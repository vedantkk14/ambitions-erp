from datetime import timedelta

from django.core.exceptions import ValidationError
from django.utils import timezone
from drf_spectacular.extensions import OpenApiAuthenticationExtension
from rest_framework.exceptions import AuthenticationFailed
from rest_framework_simplejwt.authentication import JWTAuthentication

from .models import UserSession
from .services import AuthError, valid_session


class SessionJWTAuthentication(JWTAuthentication):
    def get_user(self, validated_token):
        try:
            session = valid_session(validated_token)
        except (AuthError, ValidationError, ValueError, TypeError):
            raise AuthenticationFailed("Your session has ended. Please sign in again.") from None
        now = timezone.now()
        UserSession.objects.filter(
            pk=session.pk, last_activity_at__lt=now - timedelta(seconds=60)
        ).update(last_activity_at=now)
        user = session.user
        user.auth_session = session
        return user


class SessionJWTScheme(OpenApiAuthenticationExtension):
    target_class = SessionJWTAuthentication
    name = "sessionJWT"

    def get_security_definition(self, auto_schema):
        return {"type": "http", "scheme": "bearer", "bearerFormat": "JWT"}
