from django.apps import apps


def test_inventory_is_installed():
    assert apps.is_installed("apps.inventory")
