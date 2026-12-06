from django.apps import apps


def test_purchase_is_installed():
    assert apps.is_installed("apps.purchase")
