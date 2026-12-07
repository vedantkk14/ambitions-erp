from datetime import timedelta
from unittest.mock import patch

import pyotp
import pytest
from django.core import mail
from django.core.cache import cache
from django.db import IntegrityError, transaction
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient, APIRequestFactory

from apps.accounts import services
from apps.accounts.models import (
    BackupCode,
    Invitation,
    PasswordResetToken,
    Permission,
    Role,
    TOTPDevice,
    User,
    UserRole,
    UserSession,
)
from apps.accounts.selectors import permission_codes
from apps.core.auth import HasPermission, has_permission
from apps.core.models import AuditLog

pytestmark = pytest.mark.django_db
PASSWORD = "Private-correct-horse-773!"


def post(client, path, data=None):
    return client.post(f"/api/v1/auth/{path}/", data or {}, format="json")


def sign_in(user, client=None):
    client = client or APIClient()
    response = post(client, "login", {"email": user.email, "password": PASSWORD})
    assert response.status_code == 200, response.data
    return client, response


def authorize(client, result):
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {result.data['access']}")


def assign_admin(user):
    UserRole.objects.create(user=user, role=Role.objects.get(code="super_admin"))


def test_email_normalization_and_case_insensitive_database_constraint(user):
    user.email = " Mixed@Example.COM "
    user.save()
    assert user.email == "mixed@example.com"
    with pytest.raises(IntegrityError), transaction.atomic():
        User.objects.bulk_create([User(email="MIXED@EXAMPLE.COM", full_name="Duplicate")])


@override_settings(DEBUG=True, MFA_REQUIRED_FOR_SUPER_ADMIN=False)
def test_login_success_cookie_me_and_superuser_flag_not_authorization(user):
    assign_admin(user)
    client, response = sign_in(user)
    cookie = response.cookies["refresh"]
    assert cookie["httponly"] and cookie["secure"]
    assert cookie["samesite"] == "Strict" and cookie["path"] == "/api/v1/auth/"
    assert "refresh" not in response.data
    authorize(client, response)
    me = client.get("/api/v1/auth/me/")
    assert me.data["roles"] == ["super_admin"]
    assert "users.invite" in me.data["permissions"]
    assert AuditLog.objects.filter(action="login_success").exists()
    assert has_permission(user, "users.invite")
    other = User.objects.create_user("other@example.com", PASSWORD, is_superuser=True)
    assert not has_permission(other, "users.invite")


def test_setup_required_and_challenge_cannot_access_protected_api(user):
    assign_admin(user)
    client, response = sign_in(user)
    assert response.data["status"] == "mfa_setup_required"
    assert "access" not in response.data and "refresh" not in response.cookies
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {response.data['mfa_token']}")
    assert client.get("/api/v1/auth/me/").status_code == 401


@pytest.mark.parametrize(
    "email,inactive", [("missing@example.com", False), (None, False), (None, True)]
)
def test_invalid_login_is_generic(user, email, inactive):
    if inactive:
        user.is_active = False
        user.save()
    response = post(
        APIClient(),
        "login",
        {"email": email or user.email, "password": PASSWORD if inactive else "wrong"},
    )
    assert response.status_code == 401
    assert response.data == {
        "error": {
            "code": "invalid_credentials",
            "message": "Invalid email or password.",
            "details": None,
        }
    }


@pytest.mark.parametrize("unknown", [False, True])
def test_lockout_and_expiry(user, unknown):
    email = "missing@example.com" if unknown else user.email
    for n in range(5):
        client = APIClient(REMOTE_ADDR=f"10.0.0.{n + 1}")
        assert post(client, "login", {"email": email, "password": "wrong"}).status_code == 401
    response = post(
        APIClient(REMOTE_ADDR="10.0.0.20"), "login", {"email": email, "password": PASSWORD}
    )
    assert response.status_code == 429
    assert response.data["error"]["code"] == "too_many_attempts"
    assert AuditLog.objects.filter(action="account_locked").count() == 1
    assert len(mail.outbox) == (0 if unknown else 1)
    cache.delete(f"locked:{services.digest(email)}")
    response = post(
        APIClient(REMOTE_ADDR="10.0.0.21"), "login", {"email": email, "password": PASSWORD}
    )
    assert response.status_code == (401 if unknown else 200)


def setup(user):
    assign_admin(user)
    client, response = sign_in(user)
    token = response.data["mfa_token"]
    start = post(client, "mfa/setup/start", {"mfa_token": token})
    assert start.status_code == 200
    secret = start.data["secret"]
    device = TOTPDevice.objects.get(user=user)
    assert secret not in device.secret_encrypted
    assert start.data["qr_svg_data_uri"].startswith("data:image/svg+xml;base64,")
    confirm = post(
        client, "mfa/setup/confirm", {"mfa_token": token, "code": pyotp.TOTP(secret).now()}
    )
    assert confirm.status_code == 200, confirm.data
    return client, secret, confirm, token


def test_mfa_setup_backup_codes_and_single_use_challenge(user):
    client, secret, confirm, token = setup(user)
    assert len(confirm.data["backup_codes"]) == 10
    assert all(code.code_hash.startswith("argon2") for code in BackupCode.objects.filter(user=user))
    assert (
        post(
            client, "mfa/verify", {"mfa_token": token, "code": pyotp.TOTP(secret).now()}
        ).status_code
        == 401
    )
    user.refresh_from_db()
    assert user.mfa_enabled
    authorize(client, confirm)
    assert client.get("/api/v1/auth/me/").status_code == 200


def test_mfa_required_otp_replay_and_backup_once(user):
    _, secret, confirm, _ = setup(user)
    client, response = sign_in(user)
    assert response.data["status"] == "mfa_required"
    token = response.data["mfa_token"]
    assert (
        post(
            client, "mfa/verify", {"mfa_token": token, "code": pyotp.TOTP(secret).now()}
        ).status_code
        == 401
    )
    code = confirm.data["backup_codes"][0]
    success = post(client, "mfa/verify", {"mfa_token": token, "backup_code": code})
    assert success.status_code == 200
    _, response = sign_in(user)
    assert (
        post(
            client, "mfa/verify", {"mfa_token": response.data["mfa_token"], "backup_code": code}
        ).status_code
        == 401
    )


def test_valid_otp_next_step_and_wrong_code(user):
    _, secret, _, _ = setup(user)
    client, response = sign_in(user)
    token = response.data["mfa_token"]
    step = int(services.time.time()) // 30 + 1
    assert (
        post(
            client, "mfa/verify", {"mfa_token": token, "code": pyotp.TOTP(secret).at(step * 30)}
        ).status_code
        == 200
    )
    assert not services.verify_otp(user, "not-an-otp")


def test_expired_mfa_token(user):
    token = services.challenge(user)
    with patch("django.core.signing.time.time", return_value=services.time.time() + 301):
        with pytest.raises(services.AuthError):
            services.challenge_user(token)


def test_password_change_invalidates_pending_mfa_challenge(user):
    token = services.challenge(user)
    user.set_password("different-password-8393")
    user.save()
    with pytest.raises(services.AuthError):
        services.challenge_user(token)


def test_refresh_rotation_and_reuse_revoke_family(user):
    client, login = sign_in(user)
    original = login.cookies["refresh"].value
    rotated = post(client, "refresh")
    assert rotated.status_code == 200
    assert rotated.cookies["refresh"].value != original
    client.cookies["refresh"] = original
    assert post(client, "refresh").status_code == 401
    assert UserSession.objects.get(user=user).revoked_at
    authorize(client, rotated)
    assert client.get("/api/v1/auth/me/").status_code == 401
    assert AuditLog.objects.filter(action="token_reuse_detected").exists()


def test_refresh_logout_and_login_require_csrf(user):
    client = APIClient(enforce_csrf_checks=True)
    assert post(client, "refresh").status_code == 403
    assert post(client, "logout").status_code == 403
    assert post(client, "login", {"email": user.email, "password": PASSWORD}).status_code == 403
    assert client.get("/api/v1/auth/csrf/").status_code == 204
    csrf = client.cookies["csrftoken"].value
    client.credentials(HTTP_X_CSRFTOKEN=csrf, HTTP_ORIGIN="http://localhost:5173")
    assert post(client, "login", {"email": user.email, "password": PASSWORD}).status_code == 200
    assert post(client, "refresh").status_code == 200
    client.credentials(HTTP_X_CSRFTOKEN=csrf, HTTP_ORIGIN="https://evil.example")
    assert post(client, "refresh").status_code == 403


def test_logout_invalidates_access(user):
    client, response = sign_in(user)
    authorize(client, response)
    assert post(client, "logout").status_code == 204
    assert client.get("/api/v1/auth/me/").status_code == 401


def test_idle_timeout_invalidates_access_and_refresh(user):
    client, response = sign_in(user)
    UserSession.objects.filter(user=user).update(
        last_activity_at=timezone.now() - timedelta(minutes=31)
    )
    authorize(client, response)
    assert client.get("/api/v1/auth/me/").status_code == 401
    assert post(client, "refresh").status_code == 401


def test_access_activity_is_written_at_most_once_per_minute(user):
    client, response = sign_in(user)
    authorize(client, response)
    session = UserSession.objects.get(user=user)
    before = session.last_activity_at
    assert client.get("/api/v1/auth/me/").status_code == 200
    session.refresh_from_db()
    assert session.last_activity_at == before
    UserSession.objects.filter(pk=session.pk).update(last_activity_at=before - timedelta(minutes=2))
    assert client.get("/api/v1/auth/me/").status_code == 200
    session.refresh_from_db()
    assert session.last_activity_at > before


def test_password_change_revokes_other_sessions(user):
    client, response = sign_in(user)
    other, old = sign_in(user)
    authorize(client, response)
    authorize(other, old)
    changed = post(
        client,
        "password/change",
        {"current_password": PASSWORD, "new_password": "Different-correct-horse-836!"},
    )
    assert changed.status_code == 200, changed.data
    assert other.get("/api/v1/auth/me/").status_code == 401
    authorize(client, changed)
    assert client.get("/api/v1/auth/me/").status_code == 200


def test_reset_response_generic_and_reset_single_use(user):
    client, response = sign_in(user)
    known = post(client, "password/reset/request", {"email": user.email})
    unknown = post(client, "password/reset/request", {"email": "unknown@example.com"})
    assert known.status_code == unknown.status_code == 202
    assert known.data == unknown.data
    assert PasswordResetToken.objects.count() == 1
    import re

    token = re.search(r"token=([\w-]+)", mail.outbox[0].body)[1]
    data = {"token": token, "new_password": "A-new-private-passphrase-939!"}
    assert post(client, "password/reset/confirm", data).status_code == 204
    assert post(client, "password/reset/confirm", data).status_code == 400
    authorize(client, response)
    assert client.get("/api/v1/auth/me/").status_code == 401


def test_expired_reset_and_invalid_refresh_are_generic(user):
    PasswordResetToken.objects.create(
        user=user,
        token_hash=services.digest("expired"),
        expires_at=timezone.now() - timedelta(seconds=1),
    )
    assert (
        post(
            APIClient(), "password/reset/confirm", {"token": "expired", "new_password": PASSWORD}
        ).status_code
        == 400
    )
    client = APIClient()
    client.cookies["refresh"] = "bad-token"
    assert post(client, "refresh").status_code == 401
    assert post(client, "logout").status_code == 204


def test_rbac_sync_and_fail_closed(user):
    assign_admin(user)
    services.sync_permissions()
    assert permission_codes(user) == set(
        Permission.objects.filter(is_active=True).values_list("code", flat=True)
    )
    request = APIRequestFactory().get("/")
    request.user = user
    permission = HasPermission()
    assert not permission.has_permission(request, object())
    view = type("View", (), {"required_permission": "users.invite"})()
    assert permission.has_permission(request, view)
    request.user = User.objects.create_user("no-role@example.com", PASSWORD)
    assert not permission.has_permission(request, view)


def test_audit_is_append_only(user):
    entry = AuditLog.objects.create(actor=user, action="login_failed")
    for operation in [
        lambda: entry.save(),
        lambda: entry.delete(),
        lambda: AuditLog.objects.update(action="logout"),
        lambda: AuditLog.objects.all().delete(),
        lambda: AuditLog.objects.bulk_update([entry], ["action"]),
    ]:
        with pytest.raises(TypeError):
            operation()
    with pytest.raises(IntegrityError), transaction.atomic():
        AuditLog(id=entry.pk, actor=user, action="logout").save()
    entry.refresh_from_db()
    assert entry.action == "login_failed"


def test_sessions_revoke_only_own_and_logout_all(user):
    client, response = sign_in(user)
    authorize(client, response)
    other = User.objects.create_user("other@example.com", PASSWORD)
    session = UserSession.objects.create(user=other)
    assert client.delete(f"/api/v1/auth/sessions/{session.pk}/").status_code == 204
    session.refresh_from_db()
    assert not session.revoked_at
    sessions = client.get("/api/v1/auth/sessions/")
    assert len(sessions.data) == 1 and sessions.data[0]["is_current"]
    assert post(client, "logout-all").status_code == 204
    assert client.get("/api/v1/auth/me/").status_code == 401


def test_invitation_permission_and_acceptance(user):
    client, response = sign_in(user)
    authorize(client, response)
    payload = {
        "email": "invited@example.com",
        "full_name": "Invited User",
        "role_code": "super_admin",
    }
    assert post(client, "invitations", payload).status_code == 403
    assign_admin(user)
    assert post(client, "invitations", payload).status_code == 202
    assert Invitation.objects.count() == 1
    import re

    token = re.search(r"token=([\w-]+)", mail.outbox[0].body)[1]
    accepted = post(APIClient(), "invitations/accept", {"token": token, "password": PASSWORD})
    assert accepted.status_code == 200
    assert accepted.data["status"] == "mfa_setup_required"
    assert (
        post(APIClient(), "invitations/accept", {"token": token, "password": PASSWORD}).status_code
        == 400
    )


def test_prod_configuration_cannot_disable_mfa():
    from apps.accounts.checks import auth_settings_check

    with override_settings(DEBUG=False, MFA_REQUIRED_FOR_SUPER_ADMIN=False):
        assert "accounts.E001" in {error.id for error in auth_settings_check(None)}
