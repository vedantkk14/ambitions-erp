from django.conf import settings
from django.core.exceptions import ValidationError as DjangoValidationError
from django.http import JsonResponse
from django.middleware.csrf import get_token
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_protect, ensure_csrf_cookie
from drf_spectacular.utils import extend_schema
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core.auth import HasPermission
from apps.core.services import audit

from . import selectors, services
from . import serializers as s
from .throttles import AuthThrottle


def csrf_failure(request, reason=""):
    return JsonResponse(
        {
            "error": {
                "code": "csrf_failed",
                "message": "Request verification failed.",
                "details": None,
            }
        },
        status=403,
    )


def auth_response(result, status=200):
    data, refresh = result
    response = Response(data, status=status)
    response["Cache-Control"] = "no-store"
    if refresh:
        response.set_cookie(
            "refresh",
            refresh,
            max_age=7 * 86400,
            httponly=True,
            secure=settings.AUTH_COOKIE_SECURE,
            samesite="Strict",
            path="/api/v1/auth/",
        )
    return response


class AuthView(APIView):
    serializer_class = s.EmptySerializer
    scope = None

    def get_throttles(self):
        return [AuthThrottle(self.scope)] if self.scope else []

    def payload(self, request):
        serializer = self.serializer_class(data=request.data)
        serializer.is_valid(raise_exception=True)
        return serializer.validated_data

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        response["Cache-Control"] = "no-store"
        return response

    def handle_exception(self, exc):
        if isinstance(exc, DjangoValidationError):
            exc = ValidationError({"new_password": exc.messages})
        return super().handle_exception(exc)


class PublicAuthView(AuthView):
    permission_classes = [AllowAny]
    authentication_classes = []


@method_decorator(ensure_csrf_cookie, name="dispatch")
class CSRFView(PublicAuthView):
    @extend_schema(tags=["Auth"], responses={204: None}, summary="Initialize CSRF cookie")
    def get(self, request):
        get_token(request)
        return Response(status=204)


@method_decorator(csrf_protect, name="dispatch")
class LoginView(PublicAuthView):
    serializer_class = s.LoginSerializer
    scope = "login"

    @extend_schema(tags=["Auth"], responses=s.AuthResultSerializer, summary="Sign in with email")
    def post(self, request):
        return auth_response(services.login(**self.payload(request), request=request))


class MFAVerifyView(PublicAuthView):
    serializer_class = s.MFACodeSerializer
    scope = "mfa"

    @extend_schema(tags=["Auth"], responses=s.AuthResultSerializer, summary="Verify MFA challenge")
    def post(self, request):
        data = self.payload(request)
        return auth_response(
            services.verify_mfa(
                data.get("mfa_token", ""),
                data.get("code", ""),
                data.get("backup_code", ""),
                request,
            )
        )


class MFAView(AuthView):
    permission_classes = [AllowAny]
    scope = "mfa"

    def resolve_user(self, request, data):
        token = data.get("mfa_token")
        if token:
            return services.challenge_user(token), token
        if request.user.is_authenticated:
            return request.user, None
        raise services.AuthError("Unable to verify sign-in.", "invalid_mfa_token")


class MFAStartView(MFAView):
    serializer_class = s.MFATokenSerializer

    @extend_schema(
        tags=["Auth"], responses=s.MFASetupSerializer, summary="Start authenticator setup"
    )
    def post(self, request):
        user, _ = self.resolve_user(request, self.payload(request))
        return Response(services.start_mfa(user))


class MFAConfirmView(MFAView):
    serializer_class = s.MFAConfirmSerializer

    @extend_schema(
        tags=["Auth"], responses=s.AuthResultSerializer, summary="Confirm authenticator setup"
    )
    def post(self, request):
        data = self.payload(request)
        user, token = self.resolve_user(request, data)
        if user.mfa_enabled:
            raise services.AuthError("MFA is already configured.", "invalid_request", 400)
        return auth_response(services.confirm_mfa(user, data["code"], request, token))


class BackupCodesView(AuthView):
    serializer_class = s.RegenerateSerializer
    scope = "mfa"

    @extend_schema(tags=["Auth"], responses=s.AuthResultSerializer, summary="Replace backup codes")
    def post(self, request):
        data = self.payload(request)
        user = request.user
        services.check_lock(user.email)
        if not user.check_password(data["current_password"]) or not services.verify_otp(
            user, data["code"]
        ):
            services.failed_attempt(user.email, user, request, mfa=True)
            raise services.AuthError("Unable to verify this request.")
        codes = services.new_backup_codes(user)
        audit("backup_codes_regenerated", user, request)
        return Response({"backup_codes": codes})


@method_decorator(csrf_protect, name="dispatch")
class RefreshView(PublicAuthView):
    scope = "refresh"

    @extend_schema(tags=["Auth"], responses=s.AuthResultSerializer, summary="Rotate refresh cookie")
    def post(self, request):
        return auth_response(services.refresh_session(request.COOKIES.get("refresh", ""), request))


@method_decorator(csrf_protect, name="dispatch")
class LogoutView(PublicAuthView):
    @extend_schema(tags=["Auth"], responses={204: None}, summary="Revoke current device session")
    def post(self, request):
        services.logout(request.COOKIES.get("refresh", ""), request)
        response = Response(status=204)
        response.delete_cookie("refresh", path="/api/v1/auth/", samesite="Strict")
        return response


class LogoutAllView(AuthView):
    @extend_schema(tags=["Auth"], responses={204: None}, summary="Revoke all device sessions")
    def post(self, request):
        services.revoke_sessions(request.user, "logout_all", request)
        audit("logout_all", request.user, request)
        response = Response(status=204)
        response.delete_cookie("refresh", path="/api/v1/auth/", samesite="Strict")
        return response


class MeView(AuthView):
    @extend_schema(
        tags=["Auth"], responses=s.UserSerializer, summary="Current identity and permissions"
    )
    def get(self, request):
        return Response(selectors.user_data(request.user))


class PasswordChangeView(AuthView):
    serializer_class = s.ChangePasswordSerializer
    scope = "mfa"

    @extend_schema(
        tags=["Auth"], responses=s.AuthResultSerializer, summary="Change account password"
    )
    def post(self, request):
        data = self.payload(request)
        return auth_response(
            services.change_password(
                request.user,
                data["current_password"],
                data["new_password"],
                request.user.auth_session,
                request,
            )
        )


class ResetRequestView(PublicAuthView):
    serializer_class = s.ResetRequestSerializer
    scope = "password_reset"

    @extend_schema(
        tags=["Auth"], responses={202: s.AuthResultSerializer}, summary="Request password reset"
    )
    def post(self, request):
        services.request_reset(self.payload(request)["email"], request)
        return Response({"message": "If an account exists, we've sent a reset link."}, status=202)


class ResetConfirmView(PublicAuthView):
    serializer_class = s.ResetConfirmSerializer
    scope = "invite_accept"

    @extend_schema(
        tags=["Auth"], responses={204: None}, summary="Reset password using one-time link"
    )
    def post(self, request):
        data = self.payload(request)
        services.confirm_reset(data["token"], data["new_password"], request)
        return Response(status=204)


class SessionsView(AuthView):
    @extend_schema(
        tags=["Auth"], responses=s.SessionSerializer(many=True), summary="List own active sessions"
    )
    def get(self, request):
        data = [
            {
                "id": session.pk,
                "ip": session.ip,
                "user_agent": session.user_agent,
                "created_at": session.created_at,
                "last_activity_at": session.last_activity_at,
                "is_current": session.pk == request.user.auth_session.pk,
            }
            for session in selectors.active_sessions(request.user)
        ]
        return Response(s.SessionSerializer(data, many=True).data)


class SessionRevokeView(AuthView):
    @extend_schema(tags=["Auth"], responses={204: None}, summary="Revoke one own session")
    def delete(self, request, id):
        session = selectors.active_sessions(request.user).filter(pk=id).first()
        if session:
            session.revoked_at = services.timezone.now()
            session.revoke_reason = "user_revoked"
            session.save(update_fields=["revoked_at", "revoke_reason"])
            audit("session_revoked", request.user, request, session)
        return Response(status=204)


class InvitationView(AuthView):
    permission_classes = [HasPermission]
    required_permission = "users.invite"
    serializer_class = s.InvitationSerializer

    @extend_schema(tags=["Auth"], responses={202: s.AuthResultSerializer}, summary="Invite a user")
    def post(self, request):
        services.invite(**self.payload(request), actor=request.user, request=request)
        return Response({"message": "Invitation request received."}, status=202)


class AcceptInvitationView(PublicAuthView):
    serializer_class = s.AcceptInvitationSerializer
    scope = "invite_accept"

    @extend_schema(
        tags=["Auth"], responses=s.AuthResultSerializer, summary="Accept a one-time invitation"
    )
    def post(self, request):
        return auth_response(services.accept_invitation(**self.payload(request), request=request))
