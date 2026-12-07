from django.apps import apps


def test_catalog_is_installed():
    assert apps.is_installed("apps.catalog")
