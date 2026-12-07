"""Auth stubs. TODO(RBAC): replace with real login and permission checks."""

from django.contrib.auth import get_user_model


def get_current_user(request=None):
    """Return the acting user. Until login exists this is a fixed development user."""
    user = getattr(request, "user", None)
    if user is not None and user.is_authenticated:
        return user
    model = get_user_model()
    dev_user, created = model.objects.get_or_create(
        username="dev", defaults={"first_name": "Dev", "last_name": "User"}
    )
    if created:
        dev_user.set_unusable_password()
        dev_user.save(update_fields=["password"])
    return dev_user


def has_permission(user, perm: str) -> bool:
    """TODO(RBAC): check `perm` (e.g. "catalog.itemtype.change") against the user's roles."""
    return True
