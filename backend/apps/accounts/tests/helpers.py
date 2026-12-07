"""Real RBAC fixtures shared by business API tests."""

from apps.accounts.models import Permission, Role, RolePermission, User, UserRole


def permission_user(email="master@example.test", codes=None):
    user, _ = User.objects.get_or_create(email=email, defaults={"full_name": email.split("@")[0]})
    if codes is None:
        role = Role.objects.get(code="super_admin")
    else:
        role, _ = Role.objects.get_or_create(code=f"test:{email}", defaults={"name": email})
        for permission in Permission.objects.filter(code__in=codes):
            RolePermission.objects.get_or_create(role=role, permission=permission)
    UserRole.objects.get_or_create(user=user, role=role)
    return user
