from django.apps import apps


def test_core_is_installed():
    assert apps.is_installed("apps.core")
