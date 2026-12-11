"""Adapter over the real `apps.inventory` contract (see apps/inventory/CONTRACT.md).

Writes go through `apps.inventory.services`, reads through `apps.inventory.selectors`, per
AGENTS.md. Sales identifies items by `catalog.Item` primary key; inventory identifies items by
`ref` string, so every call translates through `item.ref`. A sales order line's quantities are
in its own (sales) unit; everything below works in the item's base unit.
"""

from decimal import Decimal

from apps.catalog.models import Item
from apps.inventory import selectors as stock
from apps.inventory import services as inventory

SOURCE_TYPE = "SO"


def get_available(item_id) -> Decimal:
    return stock.get_available(Item.objects.get(pk=item_id).ref)


def reserve(*, item_id, qty_base: Decimal, source_id, source_line_id, required_by=None, user=None):
    """Reserve up to `qty_base` of the item for this order line. Reserves only what is
    actually available and never raises, so the caller can send the rest to production.

    Returns `{"reservation_ref": str, "reserved": Decimal}`; `reservation_ref` is "" and
    `reserved` is 0 when nothing could be reserved.
    """
    item = Item.objects.get(pk=item_id)
    available = stock.get_available(item.ref)
    take = min(qty_base, max(available, Decimal(0)))
    if take <= 0:
        return {"reservation_ref": "", "reserved": Decimal(0)}
    result = inventory.reserve(
        item_ref=item.ref,
        qty=take,
        source_type=SOURCE_TYPE,
        source_ref=str(source_id),
        source_line_ref=str(source_line_id),
        required_by=required_by,
        user=user,
    )
    return {"reservation_ref": result.reservation_ref, "reserved": result.reserved_qty}


def release_reservation(reservation_ref, *, reason="Sales order change", user=None) -> None:
    if not reservation_ref:
        return
    inventory.release(reservation_ref=reservation_ref, reason=reason, user=user)


def dispatch_goods(*, reservation_ref, qty_base: Decimal, user=None):
    """Dispatch `qty_base` of what is held by this reservation. Returns
    `{"ref": str, "qty": Decimal}`."""
    result = inventory.dispatch_goods(reservation_ref=reservation_ref, qty=qty_base, user=user)
    return {"ref": result.movement_ref, "qty": result.qty}
