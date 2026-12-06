from django.apps import apps


def test_sales_is_installed():
    assert apps.is_installed("apps.sales")
