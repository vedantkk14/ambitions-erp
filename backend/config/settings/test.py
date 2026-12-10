"""Tests use PostgreSQL from DATABASE_URL, including in CI."""

from .base import *  # noqa: F403

DEBUG = False
PRODUCTION_USE_INTEGRATION_FAKES = True
PASSWORD_HASHERS = [
    "django.contrib.auth.hashers.MD5PasswordHasher",
    "django.contrib.auth.hashers.Argon2PasswordHasher",
]
PWNED_CHECK_ENABLED = False
EMAIL_BACKEND = "django.core.mail.backends.locmem.EmailBackend"
JWT_SIGNING_KEY = "test-only-jwt-key-distinct-from-django-secret-at-least-32-bytes"
MFA_ENCRYPTION_KEY = "MDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDA="
SIMPLE_JWT = {**SIMPLE_JWT, "SIGNING_KEY": JWT_SIGNING_KEY}  # noqa: F405
