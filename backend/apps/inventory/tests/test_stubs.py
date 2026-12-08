from decimal import Decimal

import pytest

from apps.catalog import services as catalog_services
from apps.catalog.models import Item, ItemType, UnitOfMeasure
from apps.core.exceptions import DomainError
from apps.core.models import Location
from apps.inventory import selectors, services

pytestmark = pytest.mark.django_db


@pytest.fixture
def item():
    catalog_services.seed_masters()
    uom = UnitOfMeasure.objects.first()
    item = Item.objects.create(
        ref="it_stub",
        code="STUB-1",
        name="Stub item",
        item_type=ItemType.objects.first(),
        base_uom=uom,
        sales_uom=uom,
    )
    services.post_movement(
        item=item,
        location=Location.objects.get(code="YARD"),
        qty=Decimal("1000"),
        movement_type="OPENING",
        source_type="TEST",
        source_id="T",
    )
    return item


def reserve(item, qty, **extra):
    return services.reserve(
        item_ref=item.ref,
        qty=qty,
        source_type="MR",
        source_ref="MR-1",
        source_line_ref="L1",
        **extra,
    )


def test_reserve_in_full(item):
    result = reserve(item, Decimal("4"))
    assert (result.reserved_qty, result.shortage_qty) == (Decimal("4"), 0)
    assert result.reservation_ref


def test_reserve_reports_shortage(item):
    result = reserve(item, Decimal("1500"))
    assert (result.reserved_qty, result.shortage_qty) == (Decimal("1000"), Decimal("500"))


def test_other_calls_return_the_contract(item):
    assert selectors.get_available(item.ref) == Decimal("1000")
    assert services.release(reservation_ref="r1", reason="cancelled").released_qty is None
    assert services.issue_material(reservation_ref="r1", qty=Decimal("2")).qty == 2
    received = services.receive_finished_goods(
        item_ref=item.ref, qty=Decimal("3"), production_ref="PRD-1"
    )
    assert received.qty == 3


@pytest.mark.parametrize("qty", [Decimal("0"), Decimal("-1"), 1.5])
def test_bad_quantity_is_rejected(item, qty):
    with pytest.raises(DomainError) as exc:
        reserve(item, qty)
    assert exc.value.error_code == "invalid_quantity"


def test_unknown_item_and_unit_are_rejected(item):
    with pytest.raises(DomainError) as exc:
        selectors.get_available("nope")
    assert exc.value.error_code == "unknown_item"
    with pytest.raises(DomainError) as exc:
        reserve(item, Decimal("1"), uom="NOPE")
    assert exc.value.error_code == "unknown_uom"


def test_release_needs_a_reason():
    with pytest.raises(DomainError):
        services.release(reservation_ref="r1", reason="  ")
