import pytest
from django.apps import apps
from django.contrib.auth import get_user_model


def test_accounts_is_installed():
    assert apps.is_installed("apps.accounts")


@pytest.mark.django_db
def test_custom_user_persists_phone_and_password():
    user = get_user_model().objects.create_user(
        email="test@example.com", password="test-only-password", phone="+971501234567"
    )
    user.refresh_from_db()
    assert user._meta.label == "accounts.User"
    assert user.phone == "+971501234567"
    assert user.check_password("test-only-password")
