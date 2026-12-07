from rest_framework.permissions import BasePermission

from apps.accounts.selectors import permission_codes


def get_current_user(request):
    return request.user if request.user.is_authenticated else None


def get_user_permissions(user):
    if not hasattr(user, "_erp_permissions"):
        user._erp_permissions = permission_codes(user)
    return user._erp_permissions


def has_permission(user, code):
    return bool(
        user and user.is_authenticated and user.is_active and code in get_user_permissions(user)
    )


class HasPermission(BasePermission):
    def has_permission(self, request, view):
        permission = getattr(view, "required_permission", None)
        mapping = getattr(view, "permission_map", {})
        permission = mapping.get(getattr(view, "action", request.method.lower()), permission)
        return bool(permission and has_permission(request.user, permission))
