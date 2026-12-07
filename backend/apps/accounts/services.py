"""Security writes. Secrets never enter audit metadata or application logs."""

import base64
import hashlib
import importlib
import io
import secrets
import time

import pyotp
import qrcode
import qrcode.image.svg
from cryptography.fernet import Fernet
from django.apps import apps
from django.conf import settings
from django.contrib.auth.hashers import check_password, make_password
from django.contrib.auth.password_validation import validate_password
from django.core import signing
from django.core.cache import cache
from django.db import connection, transaction
from django.utils import timezone
from rest_framework.exceptions import APIException
from rest_framework_simplejwt.exceptions import TokenBackendError, TokenError
from rest_framework_simplejwt.state import token_backend
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken
from rest_framework_simplejwt.tokens import RefreshToken

from apps.core.services import audit, client_ip

from .conf import (
    BACKUP_CODE_COUNT,
    IDLE_TIMEOUT,
    INVITE_TTL,
    LOCKOUT_DURATION,
    LOCKOUT_THRESHOLD,
    MFA_TOKEN_TTL,
    RESET_TOKEN_TTL,
)
from .emails import send_notice
from .models import (
    BackupCode,
    Invitation,
    PasswordResetToken,
    Permission,
    Role,
    RolePermission,
    TOTPDevice,
    User,
    UserRole,
    UserSession,
)
from .selectors import requires_mfa, user_data


class AuthError(APIException):
    status_code = 401
    default_code = "invalid_credentials"
    default_detail = "Invalid email or password."

    def __init__(self, message=None, code=None, status=None):
        super().__init__(message, code)
        if status:
            self.status_code = status


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


@transaction.atomic
def seed_development_users(password):
    """Seed-only write boundary; preserve existing passwords, MFA and role assignments."""
    sync_permissions()
    counts = {"created": 0, "updated": 0}
    administrator = None
    for email, name in [
        ("admin@ambitions.local", "Development Admin"),
        ("planner@ambitions.local", "Development Planner"),
        ("store@ambitions.local", "Development Storekeeper"),
    ]:
        user, created = User.objects.get_or_create(email=email, defaults={"full_name": name})
        if created:
            validate_password(password, user)
            user.set_password(password)
            user.save(update_fields=["password"])
        elif user.full_name != name:
            user.full_name = name
            user.save(update_fields=["full_name"])
        counts["created" if created else "updated"] += 1
        if email == "admin@ambitions.local":
            administrator = user
    role = Role.objects.get(code="super_admin")
    assignment, created = UserRole.objects.get_or_create(user=administrator, role=role)
    if created:
        audit("role_assigned", administrator, target=assignment, metadata={"role": role.code})
    return administrator, counts


@transaction.atomic
def sync_permissions(sender=None, **kwargs):
    codes = set()
    for app in apps.get_app_configs():
        module_name = f"{app.name}.permissions"
        try:
            module = importlib.import_module(module_name)
        except ModuleNotFoundError as exc:
            if exc.name != module_name:
                raise
            continue
        for code, description in getattr(module, "PERMISSIONS", []):
            codes.add(code)
            Permission.objects.update_or_create(
                code=code,
                defaults={"module": app.label, "description": description, "is_active": True},
            )
    Permission.objects.exclude(code__in=codes).update(is_active=False)
    role, _ = Role.objects.update_or_create(
        code="super_admin",
        defaults={"name": "Super Admin", "is_system": True, "requires_mfa": True},
    )
    for permission in Permission.objects.filter(is_active=True):
        RolePermission.objects.get_or_create(role=role, permission=permission)


def check_lock(email):
    if cache.get(f"locked:{digest(email)}"):
        raise AuthError("Too many attempts. Try again in a few minutes.", "too_many_attempts", 429)


@transaction.atomic
def failed_attempt(email, user=None, request=None, mfa=False):
    # DatabaseCache.incr is read/modify/write. Serialize it across workers in PostgreSQL.
    lock_id = int.from_bytes(hashlib.sha256(email.encode()).digest()[:8], "big", signed=True)
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(%s)", [lock_id])
    key = f"failures:{digest(email)}"
    cache.add(key, 0, LOCKOUT_DURATION)
    try:
        count = cache.incr(key)
    except ValueError:
        cache.set(key, 1, LOCKOUT_DURATION)
        count = 1
    audit(
        "mfa_failed" if mfa else "login_failed",
        user,
        request,
        metadata={"email_hash": digest(email)},
    )
    if count >= LOCKOUT_THRESHOLD and cache.add(f"locked:{digest(email)}", True, LOCKOUT_DURATION):
        audit("account_locked", user, request)
        if user:
            send_notice(
                user.email, "Account temporarily locked", "Try signing in again in 15 minutes."
            )


def clear_failures(email):
    cache.delete(f"failures:{digest(email)}")
    cache.delete(f"locked:{digest(email)}")


def mfa_required(user):
    return user.mfa_enabled or (settings.MFA_REQUIRED_FOR_SUPER_ADMIN and requires_mfa(user))


def challenge(user):
    nonce = secrets.token_urlsafe(32)
    cache.set(f"mfa:{nonce}", {"uid": user.pk, "password": digest(user.password)}, MFA_TOKEN_TTL)
    return signing.dumps({"uid": user.pk, "nonce": nonce}, salt="accounts.mfa")


def challenge_user(token, consume=False):
    try:
        payload = signing.loads(token, salt="accounts.mfa", max_age=MFA_TOKEN_TTL)
        nonce = payload["nonce"]
        entry = cache.get(f"mfa:{nonce}")
        user = User.objects.get(pk=payload["uid"], is_active=True)
        if (
            not entry
            or entry["uid"] != user.pk
            or entry["password"] != digest(user.password)
            or cache.get(f"mfa-used:{nonce}")
        ):
            raise ValueError
        check_lock(user.email)
        if consume:
            if not cache.add(f"mfa-used:{nonce}", True, MFA_TOKEN_TTL):
                raise ValueError
            cache.delete(f"mfa:{nonce}")
        return user
    except (signing.BadSignature, KeyError, ValueError, User.DoesNotExist):
        raise AuthError(
            "Unable to verify sign-in. Please sign in again.", "invalid_mfa_token"
        ) from None


def issue_tokens(user, session):
    refresh = RefreshToken.for_user(user)
    refresh["sid"] = str(session.pk)
    refresh["family"] = str(session.refresh_family_id)
    refresh["pwd"] = user.password_changed_at.isoformat()
    return {"access": str(refresh.access_token), "user": user_data(user)}, str(refresh)


def complete_login(user, request):
    clear_failures(user.email)
    session = UserSession.objects.create(
        user=user, ip=client_ip(request), user_agent=request.META.get("HTTP_USER_AGENT", "")[:512]
    )
    audit("login_success", user, request, session)
    User.objects.filter(pk=user.pk).update(last_login=timezone.now())
    return issue_tokens(user, session)


def login(email, password, request):
    email = email.strip().lower()
    check_lock(email)
    user = User.objects.filter(email=email).first()
    if user:
        valid = user.check_password(password)
    else:
        # Run the configured production hasher even for an unknown email.
        make_password(password)
        valid = False
    if not valid or not user.is_active:
        failed_attempt(email, user, request)
        raise AuthError()
    if mfa_required(user):
        status = "mfa_required" if user.mfa_enabled else "mfa_setup_required"
        return {"status": status, "mfa_token": challenge(user)}, None
    return complete_login(user, request)


def cipher():
    return Fernet(settings.MFA_ENCRYPTION_KEY.encode())


def start_mfa(user):
    with transaction.atomic():
        User.objects.select_for_update().get(pk=user.pk)
        if TOTPDevice.objects.filter(user=user, confirmed_at__isnull=False).exists():
            raise AuthError("MFA is already configured.", "invalid_request", 400)
        secret = pyotp.random_base32()
        TOTPDevice.objects.update_or_create(
            user=user,
            defaults={
                "secret_encrypted": cipher().encrypt(secret.encode()).decode(),
                "last_used_step": -1,
            },
        )
    uri = pyotp.TOTP(secret).provisioning_uri(user.email, issuer_name="Ambitions ERP")
    buffer = io.BytesIO()
    qrcode.make(uri, image_factory=qrcode.image.svg.SvgPathImage).save(buffer)
    return {
        "secret": secret,
        "otpauth_uri": uri,
        "qr_svg_data_uri": "data:image/svg+xml;base64,"
        + base64.b64encode(buffer.getvalue()).decode(),
    }


@transaction.atomic
def verify_otp(user, code, *, unconfirmed=False):
    device = TOTPDevice.objects.select_for_update().filter(user=user).first()
    if not device or (not unconfirmed and not device.confirmed_at):
        return False
    otp = pyotp.TOTP(cipher().decrypt(device.secret_encrypted.encode()).decode())
    current = int(time.time()) // 30
    for step in (current, current - 1, current + 1):
        if step > device.last_used_step and secrets.compare_digest(otp.at(step * 30), code):
            device.last_used_step = step
            if unconfirmed:
                device.confirmed_at = timezone.now()
            device.save(update_fields=["last_used_step", "confirmed_at"])
            return True
    return False


@transaction.atomic
def verify_backup(user, code):
    # Lock the user as well to serialize backup-code replacement and use.
    User.objects.select_for_update().get(pk=user.pk)
    for backup in BackupCode.objects.select_for_update().filter(user=user, used_at__isnull=True):
        if check_password(code, backup.code_hash):
            backup.used_at = timezone.now()
            backup.save(update_fields=["used_at"])
            return True
    return False


@transaction.atomic
def new_backup_codes(user):
    User.objects.select_for_update().get(pk=user.pk)
    codes = [secrets.token_hex(8) for _ in range(BACKUP_CODE_COUNT)]
    BackupCode.objects.filter(user=user).delete()
    BackupCode.objects.bulk_create(
        [BackupCode(user=user, code_hash=make_password(code, hasher="argon2")) for code in codes]
    )
    return codes


def verify_mfa(token, code, backup_code, request):
    user = challenge_user(token)
    valid = verify_backup(user, backup_code) if backup_code else verify_otp(user, code)
    if not valid:
        failed_attempt(user.email, user, request, mfa=True)
        raise AuthError("Unable to verify sign-in.", "invalid_mfa")
    challenge_user(token, consume=True)
    return complete_login(user, request)


def confirm_mfa(user, code, request, token=None):
    check_lock(user.email)
    if not verify_otp(user, code, unconfirmed=True):
        failed_attempt(user.email, user, request, mfa=True)
        raise AuthError("Unable to verify sign-in.", "invalid_mfa")
    if token:
        challenge_user(token, consume=True)
    user.mfa_enabled = True
    user.save(update_fields=["mfa_enabled"])
    codes = new_backup_codes(user)
    audit("mfa_enabled", user, request)
    send_notice(user.email, "MFA enabled", "An authenticator was added to your account.")
    data, refresh = complete_login(user, request) if token else ({"user": user_data(user)}, None)
    return {**data, "backup_codes": codes}, refresh


def revoke_sessions(user, reason, request=None, except_id=None):
    sessions = UserSession.objects.filter(user=user, revoked_at__isnull=True)
    if except_id:
        sessions = sessions.exclude(pk=except_id)
    for session in sessions:
        session.revoked_at = timezone.now()
        session.revoke_reason = reason
        session.save(update_fields=["revoked_at", "revoke_reason"])
        audit("session_revoked", user, request, session, {"reason": reason})


def valid_session(payload):
    session = (
        UserSession.objects.select_related("user")
        .filter(pk=payload.get("sid"), user_id=payload.get("uid"), revoked_at__isnull=True)
        .first()
    )
    now = timezone.now()
    if (
        not session
        or not session.user.is_active
        or int(payload.get("iat", 0)) < int(session.user.password_changed_at.timestamp())
        or payload.get("pwd") != session.user.password_changed_at.isoformat()
    ):
        raise AuthError("Your session has ended. Please sign in again.", "invalid_session")
    if now - session.last_activity_at > IDLE_TIMEOUT:
        session.revoked_at = now
        session.revoke_reason = "idle_timeout"
        session.save(update_fields=["revoked_at", "revoke_reason"])
        audit("session_revoked", session.user, target=session, metadata={"reason": "idle_timeout"})
        raise AuthError("Your session has ended. Please sign in again.", "invalid_session")
    return session


def refresh_session(raw, request):
    try:
        # Signature/expiry verified before looking up a family or detecting reuse.
        payload = token_backend.decode(raw)
        if payload.get("token_type") != "refresh":
            raise TokenError()
        with transaction.atomic():
            session = valid_session(payload)
            session = UserSession.objects.select_for_update().get(pk=session.pk)
            if session.revoked_at:
                raise AuthError("Your session has ended.", "invalid_session")
            if BlacklistedToken.objects.filter(token__jti=payload["jti"]).exists():
                UserSession.objects.filter(refresh_family_id=session.refresh_family_id).update(
                    revoked_at=timezone.now(), revoke_reason="token_reuse"
                )
                audit("token_reuse_detected", session.user, request, session)
                reused = True
            else:
                reused = False
                refresh = RefreshToken(raw)
                refresh.blacklist()
                session.last_activity_at = timezone.now()
                session.save(update_fields=["last_activity_at"])
                result = issue_tokens(session.user, session)
        if reused:
            raise AuthError("Your session has ended. Please sign in again.", "invalid_session")
        return result
    except (TokenBackendError, TokenError, KeyError, ValueError, TypeError):
        raise AuthError(
            "Your session has ended. Please sign in again.", "invalid_session"
        ) from None


def logout(raw, request):
    try:
        payload = token_backend.decode(raw)
        if payload.get("token_type") != "refresh":
            return
        session = UserSession.objects.filter(
            pk=payload.get("sid"), user_id=payload.get("uid")
        ).first()
        if session and not session.revoked_at:
            session.revoked_at = timezone.now()
            session.revoke_reason = "logout"
            session.save(update_fields=["revoked_at", "revoke_reason"])
            audit("logout", session.user, request, session)
    except (TokenBackendError, TokenError, ValueError, TypeError):
        pass


def change_password(user, current, new, session, request):
    if not user.check_password(current):
        raise AuthError("Unable to change password.", "invalid_credentials", 400)
    validate_password(new, user)
    with transaction.atomic():
        user.set_password(new)
        user.password_changed_at = timezone.now()
        user.must_change_password = False
        user.save(update_fields=["password", "password_changed_at", "must_change_password"])
        revoke_sessions(user, "password_changed", request, except_id=session.pk)
        audit("password_changed", user, request)
        result = issue_tokens(user, session)
    send_notice(user.email, "Password changed", "Your account password was changed.")
    return result


def request_reset(email, request):
    user = User.objects.filter(email=email.strip().lower(), is_active=True).first()
    audit("password_reset_requested", user, request)
    if user:
        token = secrets.token_urlsafe(32)
        PasswordResetToken.objects.create(
            user=user, token_hash=digest(token), expires_at=timezone.now() + RESET_TOKEN_TTL
        )
        send_notice(
            user.email,
            "Reset your password",
            "This link expires in 30 minutes.",
            "reset-password",
            token,
        )


@transaction.atomic
def confirm_reset(token, password, request):
    reset = (
        PasswordResetToken.objects.select_for_update()
        .select_related("user")
        .filter(
            token_hash=digest(token),
            used_at__isnull=True,
            expires_at__gt=timezone.now(),
            user__is_active=True,
        )
        .first()
    )
    if not reset:
        raise AuthError(
            "Unable to complete this request. Request a new link.", "invalid_token", 400
        )
    user = User.objects.select_for_update().get(pk=reset.user_id)
    validate_password(password, user)
    user.set_password(password)
    user.password_changed_at = timezone.now()
    user.must_change_password = False
    user.save(update_fields=["password", "password_changed_at", "must_change_password"])
    PasswordResetToken.objects.filter(user=user, used_at__isnull=True).update(
        used_at=timezone.now()
    )
    revoke_sessions(user, "password_reset", request)
    audit("password_reset_completed", user, request)
    transaction.on_commit(
        lambda: send_notice(user.email, "Password changed", "Your password was reset.")
    )


def invite(email, full_name, role_code, actor, request):
    role = Role.objects.filter(code=role_code).first()
    email = email.strip().lower()
    if not role:
        raise AuthError("Unable to complete this request.", "invalid_request", 400)
    if User.objects.filter(email=email).exists():
        return
    token = secrets.token_urlsafe(32)
    invitation = Invitation.objects.create(
        email=email,
        full_name=full_name,
        role=role,
        invited_by=actor,
        token_hash=digest(token),
        expires_at=timezone.now() + INVITE_TTL,
    )
    audit("user_invited", actor, request, invitation)
    send_notice(
        email,
        "You're invited to Ambitions ERP",
        "This invitation expires in 72 hours.",
        "accept-invite",
        token,
    )


@transaction.atomic
def accept_invitation(token, password, request):
    invitation = (
        Invitation.objects.select_for_update()
        .filter(token_hash=digest(token), accepted_at__isnull=True, expires_at__gt=timezone.now())
        .first()
    )
    if not invitation or User.objects.filter(email=invitation.email).exists():
        raise AuthError(
            "Unable to complete this request. Request a new link.", "invalid_token", 400
        )
    user = User(email=invitation.email, full_name=invitation.full_name)
    validate_password(password, user)
    user.set_password(password)
    user.save()
    UserRole.objects.create(user=user, role=invitation.role, assigned_by=invitation.invited_by)
    invitation.accepted_at = timezone.now()
    invitation.save(update_fields=["accepted_at"])
    audit("invite_accepted", user, request, invitation)
    audit("role_assigned", invitation.invited_by, request, user, {"role": invitation.role.code})
    if mfa_required(user):
        return {"status": "mfa_setup_required", "mfa_token": challenge(user)}, None
    return complete_login(user, request)
