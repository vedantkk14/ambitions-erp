"""Public read helpers (querysets) other apps may use."""

from decimal import Decimal

from apps.catalog.selectors import convert_quantity, find_uom, items_by_ref
from apps.core.exceptions import DomainError

# STUB: every known item has this much free stock, in its base unit.
STUB_AVAILABLE = Decimal("1000")
IS_STUB = True


def get_item(item_ref: str):
    item = items_by_ref([item_ref]).get(item_ref)
    if item is None:
        raise DomainError(f"Unknown item '{item_ref}'.", code="unknown_item", status_code=400)
    return item


def to_base_qty(item, qty: Decimal, uom: str | None = None) -> Decimal:
    """Validate `qty` and convert it from `uom` (a unit code) to the item's base unit."""
    if not isinstance(qty, Decimal) or not qty.is_finite() or qty <= 0:
        raise DomainError(
            "Quantity must be a Decimal above zero.", code="invalid_quantity", status_code=400
        )
    if not uom:
        return qty
    unit = find_uom(uom)
    converted = convert_quantity(qty, unit, item.base_uom) if unit else None
    if converted is None:
        raise DomainError(
            f"Cannot convert '{uom}' to the unit of item '{item.ref}'.",
            code="unknown_uom",
            status_code=400,
        )
    return converted


def get_available(item_ref: str) -> Decimal:
    """Free (unreserved) stock in the item's base unit. STUB: a fixed amount."""
    get_item(item_ref)
    return STUB_AVAILABLE
