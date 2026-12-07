"""Quotation identity comes only from the authenticated request."""

from rest_framework.exceptions import NotAuthenticated

from apps.core.auth import get_current_user, get_user_permissions

from .rules import Actor


def get_actor(request) -> Actor:
    user = get_current_user(request)
    if user is None:
        raise NotAuthenticated()
    return Actor(str(user.pk), user.full_name or user.email, frozenset(get_user_permissions(user)))
