from django.apps import apps


def test_production_is_installed():
    assert apps.is_installed("apps.production")
