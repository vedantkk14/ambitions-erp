from cryptography.fernet import Fernet
from django.conf import settings
from django.core.checks import Error, register


@register()
def auth_settings_check(app_configs, **kwargs):
    errors = []
    if not settings.DEBUG and not settings.MFA_REQUIRED_FOR_SUPER_ADMIN:
        errors.append(Error("MFA may only be disabled in development.", id="accounts.E001"))
    if not settings.DEBUG and not settings.AUTH_COOKIE_SECURE:
        errors.append(Error("Refresh cookies must be Secure.", id="accounts.E002"))
    if len(settings.JWT_SIGNING_KEY) < 32 or settings.JWT_SIGNING_KEY == settings.SECRET_KEY:
        errors.append(Error("Set a separate JWT_SIGNING_KEY.", id="accounts.E003"))
    try:
        Fernet(settings.MFA_ENCRYPTION_KEY.encode())
    except (ValueError, TypeError):
        errors.append(Error("Set a valid Fernet MFA_ENCRYPTION_KEY.", id="accounts.E004"))
    return errors
