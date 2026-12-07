"""Compatibility exports for lookup callers; authorization lives in core.auth."""

from .auth import HasPermission, get_current_user, has_permission

__all__ = ["HasPermission", "get_current_user", "has_permission"]

PERMISSIONS = [
    (f"core.{model}.{action}", f"{action.title()} {model}")
    for model in ("country", "statecounty", "currency", "location")
    for action in ("view", "add", "change", "delete")
]
