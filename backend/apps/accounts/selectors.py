from .models import Permission, UserRole, UserSession


def development_admin():
    from .models import User

    return User.objects.filter(email="admin@ambitions.local").first()


def permission_codes(user):
    if not user or not user.is_authenticated or not user.is_active:
        return set()
    return set(
        Permission.objects.filter(
            is_active=True, rolepermission__role__userrole__user=user
        ).values_list("code", flat=True)
    )


def role_codes(user):
    return list(UserRole.objects.filter(user=user).values_list("role__code", flat=True))


def requires_mfa(user):
    return UserRole.objects.filter(user=user, role__requires_mfa=True).exists()


def active_sessions(user):
    return UserSession.objects.filter(user=user, revoked_at__isnull=True).order_by(
        "-last_activity_at"
    )


def user_data(user):
    return {
        "id": user.pk,
        "email": user.email,
        "full_name": user.full_name,
        "roles": role_codes(user),
        "permissions": sorted(permission_codes(user)),
        "mfa_enabled": user.mfa_enabled,
        "must_change_password": user.must_change_password,
    }


def salespeople():
    """Active identities assigned quotation creation permission, independent of role names."""
    from .models import User

    return (
        User.objects.filter(
            is_active=True,
            userrole__role__rolepermission__permission__code="quotation.create",
            userrole__role__rolepermission__permission__is_active=True,
        )
        .distinct()
        .order_by("full_name", "email")
    )


def identity_name(user_id):
    from .models import User

    if not str(user_id).isdigit():
        return "Unknown"
    user = User.objects.filter(pk=user_id).only("full_name", "email").first()
    return (user.full_name or user.email) if user else "Unknown"
