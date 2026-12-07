"""Compatibility exports for lookup callers; authorization lives in core.auth."""

from .auth import HasPermission, get_current_user, has_permission

__all__ = ["HasPermission", "get_current_user", "has_permission"]
