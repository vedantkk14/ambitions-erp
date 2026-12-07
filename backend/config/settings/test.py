"""Tests use PostgreSQL from DATABASE_URL, including in CI."""

from .base import *  # noqa: F403

DEV_ACTOR_HEADERS = True
DEBUG = False
PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]
