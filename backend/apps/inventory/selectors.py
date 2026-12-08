"""Public read helpers (querysets) other apps may use."""

from decimal import Decimal

from django.db.models import Sum

from apps.catalog.selectors import convert_quantity, find_uom, items_by_ref
from apps.core.exceptions import DomainError
from apps.core.models import Location

from .models import StockBalance, StockMovement

ZERO = Decimal("0")
THOUSANDTH = Decimal("0.001")
# Stock in these is on hand but cannot be used.
UNAVAILABLE_TYPES = (Location.Type.QC_HOLD, Location.Type.WIP, Location.Type.SCRAP)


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


def balances(item_ids=None, location_id=None):
    """Lots that currently hold stock."""
    qs = StockBalance.objects.exclude(on_hand=0).select_related("location")
    if item_ids is not None:
        qs = qs.filter(item_id__in=item_ids)
    if location_id is not None:
        qs = qs.filter(location_id=location_id)
    return qs.order_by("location__code", "batch")


def average_costs(item_ids) -> dict[int, Decimal]:
    """Weighted average cost per item, including items that are now at zero."""
    rows = StockBalance.objects.filter(item_id__in=item_ids).values_list("item_id", "avg_cost")
    return dict(rows)


def total_on_hand(item_id: int) -> Decimal:
    return StockBalance.objects.filter(item_id=item_id).aggregate(n=Sum("on_hand"))["n"] or ZERO


def summarise(rows, avg_cost: Decimal) -> dict:
    """Totals for one item's lots. TODO(stage 2): `locked` from reservations."""
    on_hand = sum((b.on_hand for b in rows), ZERO)
    inspection = sum(
        (b.on_hand for b in rows if b.location.location_type == Location.Type.QC_HOLD), ZERO
    )
    usable = sum(
        (b.on_hand for b in rows if b.location.location_type not in UNAVAILABLE_TYPES), ZERO
    )
    locked = ZERO
    return {
        "on_hand": on_hand,
        "locked": locked,
        "in_inspection": inspection,
        "available": usable - locked,
        # AED fils.
        "value": int((on_hand * avg_cost).quantize(Decimal("1"))),
    }


def get_stock_summary(item_id: str, location_id=None) -> dict:
    """on_hand, locked, in_inspection, available, value. `item_id` is `Item.ref`."""
    item = get_item(item_id)
    rows = list(balances([item.pk], location_id))
    return summarise(rows, average_costs([item.pk]).get(item.pk, ZERO))


def get_available(item_ref: str) -> Decimal:
    """Free (usable, unreserved) stock in the item's base unit."""
    return get_stock_summary(item_ref)["available"]


def check_availability(lines) -> list[dict]:
    """What `reserve` would do, line by line, without doing it.

    `lines`: dicts with `item_ref`, `qty` and optionally `uom`. Earlier lines claim stock first.
    """
    left: dict[str, Decimal] = {}
    result = []
    for line in lines:
        ref = line["item_ref"]
        required = to_base_qty(get_item(ref), line["qty"], line.get("uom"))
        available = left[ref] if ref in left else get_available(ref)
        to_reserve = min(required, available)
        left[ref] = available - to_reserve
        result.append(
            {
                "item_ref": ref,
                "required": required,
                "available": available,
                "to_reserve": to_reserve,
                "shortage": required - to_reserve,
            }
        )
    return result


def movements():
    return StockMovement.objects.select_related(
        "item", "item__base_uom", "location", "created_by"
    ).order_by("-created_at", "-id")


def stock_locations():
    """Active locations that can hold stock (an organisation record cannot)."""
    return (
        Location.objects.filter(is_active=True)
        .exclude(location_type=Location.Type.ORGANISATION)
        .order_by("sort_order", "code")
    )
