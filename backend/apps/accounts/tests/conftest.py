import factory
import pytest
from django.core.cache import cache
from django.core.management import call_command

from apps.accounts.models import User
from apps.accounts.services import sync_permissions


class UserFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = User

    email = factory.Sequence(lambda n: f"admin{n}@example.com")
    full_name = "Test Administrator"
    password = factory.PostGenerationMethodCall("set_password", "Private-correct-horse-773!")


@pytest.fixture(autouse=True)
def security_cache(db):
    call_command("createcachetable", verbosity=0)
    cache.clear()
    sync_permissions()
    yield
    cache.clear()


@pytest.fixture
def user():
    return UserFactory()
