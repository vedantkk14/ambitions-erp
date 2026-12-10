"""Public write API of this module.

Other apps may ONLY call functions from here, never write to this app's tables directly.

STUBS: names, arguments and return types are the contract; the bodies are fake.
Nothing is saved and no stock changes. Inputs are validated for real, so bad
calls fail now rather than when the real logic lands. Callers check their own
permissions before calling.

Quantities are `Decimal`. `uom` is a unit code and defaults to the item's base
unit; returned quantities are always in the base unit. Business-rule failures
raise `apps.core.exceptions.DomainError`.
"""

from dataclasses import dataclass
from decimal import Decimal

from apps.core.exceptions import DomainError

from .selectors import get_available, get_item, to_base_qty

# Consumers must not treat these placeholder functions as persistent stock writes.
IS_STUB = True


@dataclass(frozen=True)
class Reservation:
    reservation_ref: str | None  # None when nothing could be reserved
    reserved_qty: Decimal
    shortage_qty: Decimal


@dataclass(frozen=True)
class Release:
    reservation_ref: str
    released_qty: Decimal | None  # None means "all that was left" (stub cannot know it)


@dataclass(frozen=True)
class StockMovement:
    movement_ref: str
    qty: Decimal


def reserve(
    *,
    item_ref: str,
    qty: Decimal,
    source_type: str,
    source_ref: str,
    source_line_ref: str,
    uom: str | None = None,
    user=None,
) -> Reservation:
    """Hold stock for a document line, e.g. source_type "MR" (Production) or "SO" (Sales).

    Reserves what is free and reports the rest as a shortage; a shortage is not an error.
    STUB: 1000 base units are always free, so ask for more to get a shortage.
    """
    item = get_item(item_ref)
    wanted = to_base_qty(item, qty, uom)
    reserved = min(wanted, get_available(item_ref))
    ref = f"STUB-RSV-{source_type}-{source_line_ref}" if reserved else None
    return Reservation(ref, reserved, wanted - reserved)


def release(*, reservation_ref: str, qty: Decimal | None = None, reason: str, user=None) -> Release:
    """Free reserved stock; `qty=None` releases everything left. A reason is required."""
    if not reason.strip():
        raise DomainError("A reason is required.", code="reason_required", status_code=400)
    if qty is not None:
        to_base_qty(None, qty)
    return Release(reservation_ref, qty)


def issue_material(*, reservation_ref: str, qty: Decimal, user=None) -> StockMovement:
    """Issue reserved material to the shop floor. `qty` is in the item's base unit."""
    return StockMovement(f"STUB-ISS-{reservation_ref}", to_base_qty(None, qty))


def receive_finished_goods(
    *,
    item_ref: str,
    qty: Decimal,
    production_ref: str,
    batch: str = "",
    uom: str | None = None,
    user=None,
) -> StockMovement:
    """Put finished goods from a production order into stock."""
    item = get_item(item_ref)
    return StockMovement(f"STUB-FG-{production_ref}", to_base_qty(item, qty, uom))
