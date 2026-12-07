"""Who is acting. TODO(auth): derive from the logged-in user once login/RBAC exists."""

from django.conf import settings

from .rules import ROLE_PERMISSIONS, USERS, Actor


def get_actor(request) -> Actor:
    """Development only: the frontend's role switcher is sent as X-Dev-* headers."""
    if getattr(settings, "DEV_ACTOR_HEADERS", False):
        user = request.headers.get("X-Dev-User", "")
        role = request.headers.get("X-Dev-Role", "")
        if user in USERS and role in ROLE_PERMISSIONS:
            return Actor(user, role)
    return Actor("u-omar", "sales_executive")
