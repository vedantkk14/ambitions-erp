"""Seed the local development administrator and two unassigned test users."""

import secrets

from django.conf import settings

from apps.accounts.services import seed_development_users

from .services import seed_masters

ORDER = 0


def run(ctx):
    configured = settings.DEV_SEED_PASSWORD
    password = configured or secrets.token_urlsafe(24)
    ctx.user, counts = seed_development_users(password)
    if not configured and counts["created"]:
        # Explicit development bootstrap output; never put this password in an audit log.
        ctx.stdout.write(
            ctx.style.WARNING(f"New development users' password (shown once): {password}")
        )
    counts["created"] += sum(seed_masters().values())
    return counts
