from decimal import Decimal

import pytest

from apps.accounts.services import sync_permissions
from apps.accounts.tests.helpers import permission_user
from apps.catalog.models import Item, ItemType, UnitOfMeasure

from ..models import WorkCentre


@pytest.fixture
def user(db):
    sync_permissions()
    return permission_user(
        "production@example.test",
        codes=[
            "production.view",
            "production.masters.edit",
            "production.machines",
            "bom.edit",
            "bom.activate",
            "routing.edit",
            "routing.activate",
        ],
    )


@pytest.fixture
def engineering(user):
    kg = UnitOfMeasure.objects.create(
        code="KG", name="Kilogram", symbol="kg", category="weight", decimals=2
    )
    coil = UnitOfMeasure.objects.create(
        code="COIL", name="Coil", symbol="coil", category="count", decimals=0
    )
    produced = ItemType.objects.create(code="FG", name="Finished", can_produce=True)
    raw = ItemType.objects.create(code="RM", name="Raw", can_produce=False)

    def item(code, kind=produced):
        return Item.objects.create(
            ref=code,
            code=code,
            name=code,
            item_type=kind,
            base_uom=kg,
            sales_uom=kg,
            unit_price=Decimal(0),
        )

    return {
        "kg": kg,
        "coil": coil,
        "parent": item("PARENT"),
        "child": item("CHILD"),
        "raw": item("WIRE", raw),
        "centre": WorkCentre.objects.create(code="WD", name="Drawing"),
    }
