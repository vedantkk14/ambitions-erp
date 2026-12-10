"""Public read helpers (querysets) other apps may use."""

from decimal import Decimal

from django.db.models import F, Sum

from apps.catalog.selectors import convert_quantity, find_uom, items_by_ref
from apps.core.exceptions import DomainError
from apps.core.models import Location

from .models import (
    ItemStockSetting,
    Reservation,
    ReservationLine,
    Shortage,
    StockBalance,
    StockMovement,
)
from .mr_data import MaterialRequestData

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


def usable(location) -> bool:
    return location.location_type not in (*UNAVAILABLE_TYPES, Location.Type.ORGANISATION)


def locked_by_lot(item_ids) -> dict[tuple, Decimal]:
    """Reserved and not yet issued or released, keyed by (item pk, location pk, batch)."""
    rows = (
        ReservationLine.objects.filter(
            reservation__item_id__in=item_ids, reservation__status__in=Reservation.OPEN
        )
        .values_list("reservation__item_id", "location_id", "batch")
        .annotate(n=Sum(F("qty") - F("qty_issued") - F("qty_released")))
        .order_by()
    )
    return {(item, location, batch): n for item, location, batch, n in rows}


def summarise(rows, avg_cost: Decimal, locks=None) -> dict:
    """Totals for one item's lots. `locks` is the result of `locked_by_lot`."""
    locks = locks or {}
    on_hand = sum((b.on_hand for b in rows), ZERO)
    inspection = sum(
        (b.on_hand for b in rows if b.location.location_type == Location.Type.QC_HOLD), ZERO
    )
    free_to_use = [b for b in rows if usable(b.location)]
    in_use = sum((b.on_hand for b in free_to_use), ZERO)
    locked = sum((locks.get((b.item_id, b.location_id, b.batch), ZERO) for b in rows), ZERO)
    return {
        "on_hand": on_hand,
        "locked": locked,
        "in_inspection": inspection,
        "available": in_use
        - sum((locks.get((b.item_id, b.location_id, b.batch), ZERO) for b in free_to_use), ZERO),
        # AED fils.
        "value": int((on_hand * avg_cost).quantize(Decimal("1"))),
    }


def on_order_by_item(item_ids) -> dict:
    """`{item pk: quantity}` still expected on approved purchase orders (base unit)."""
    from apps.purchase.selectors import on_order_by_item as purchase_on_order

    return purchase_on_order(item_ids)


def get_stock_summary(item_id: str, location_id=None) -> dict:
    """on_hand, locked, in_inspection, available, on_order, value. `item_id` is `Item.ref`."""
    item = get_item(item_id)
    rows = list(balances([item.pk], location_id))
    avg = average_costs([item.pk]).get(item.pk, ZERO)
    summary = summarise(rows, avg, locked_by_lot([item.pk]))
    return {**summary, "on_order": on_order_by_item([item.pk]).get(item.pk, ZERO)}


def find_shortage(source_id: str, source_line_id: str):
    """The open shortage raised by one line of a request, or `None`."""
    return (
        Shortage.objects.filter(source_id=source_id, source_line_id=source_line_id)
        .exclude(status__in=Shortage.CLOSED)
        .first()
    )


def still_needed(shortage) -> Decimal:
    """How much of a shortage its request line still lacks.

    Less than the shortage when the line has since been reduced, or covered from other stock.
    """
    request = get_material_request(shortage.source_id)
    lines = request.lines if request else ()
    line = next((x for x in lines if x.line_ref == shortage.source_line_id), None)
    if line is None:
        return shortage.qty
    _, required = line_qty(line)
    reserved, issued = line_covered(request, line.line_ref)
    return max(min(shortage.qty, required - reserved - issued), ZERO)


def plan_shortage_cover(shortage_ids, qty: Decimal, taken: dict | None = None) -> list[dict]:
    """What `cover_shortages_from_receipt` would lock, without doing it.

    Pass the same `taken` dict for several calls so they do not cover a shortage twice.
    """
    taken = {} if taken is None else taken
    left, plan = qty, []
    rows = (
        Shortage.objects.filter(pk__in=list(shortage_ids), demand_dropped=False)
        .exclude(status__in=Shortage.CLOSED)
        .order_by("required_by", "id")
    )
    for shortage in rows:
        wanted = still_needed(shortage)
        take = min(wanted - taken.get(shortage.pk, ZERO), left)
        if take <= 0:
            continue
        taken[shortage.pk] = taken.get(shortage.pk, ZERO) + take
        left -= take
        plan.append(
            {
                "shortage_id": shortage.pk,
                "source_id": shortage.source_id,
                "source_line_id": shortage.source_line_id,
                "qty": take,
                "remaining": wanted - taken[shortage.pk],
            }
        )
    return plan


def get_material_request(number: str):
    """The request as `MaterialRequestData`, or `None`.

    TEMP: reads the stand-in model; point this at Production's request at integration.
    """
    from .temp_mr.data import to_data
    from .temp_mr.models import TempMaterialRequest

    found = TempMaterialRequest.objects.filter(number=number).first()
    return to_data(found) if found else None


def get_available(item_ref: str) -> Decimal:
    """Free (usable, unreserved) stock in the item's base unit."""
    return get_stock_summary(item_ref)["available"]


# ---------- material requests ----------


def line_qty(line) -> tuple:
    """(item, required quantity in the base unit) for an `MRLine`."""
    item = get_item(line.item_ref)
    return item, to_base_qty(item, line.qty, line.uom).quantize(THOUSANDTH)


def line_reservations(mr: MaterialRequestData, line_ref: str | None = None):
    qs = Reservation.objects.filter(source_type=mr.source_type, source_id=mr.number)
    return qs if line_ref is None else qs.filter(source_line_id=line_ref)


def line_shortage(mr: MaterialRequestData, line_ref: str):
    return (
        Shortage.objects.filter(
            source_type=mr.source_type, source_id=mr.number, source_line_id=line_ref
        )
        .exclude(status__in=Shortage.CLOSED)
        .first()
    )


def line_covered(mr: MaterialRequestData, line_ref: str) -> tuple[Decimal, Decimal]:
    """(still reserved, already issued) for one line."""
    rows = list(line_reservations(mr, line_ref))
    reserved = sum((r.remaining for r in rows if r.status in Reservation.OPEN), ZERO)
    return reserved, sum((r.qty_issued for r in rows), ZERO)


def check_availability(mr: MaterialRequestData) -> list[dict]:
    """What processing the request would do, without doing it.

    Two lines for the same item share what is available, in line order.
    """
    left: dict[str, Decimal] = {}
    result = []
    for line in mr.lines:
        _, required = line_qty(line)
        reserved, issued = line_covered(mr, line.line_ref)
        need = max(required - reserved - issued, ZERO)
        ref = line.item_ref
        available = left[ref] if ref in left else max(get_available(ref), ZERO)
        to_reserve = min(need, available) if mr.status == "OPEN" else ZERO
        left[ref] = available - to_reserve
        result.append(
            {
                "line_ref": line.line_ref,
                "item_ref": ref,
                "required": required,
                "already_reserved": reserved,
                "available": available,
                "to_reserve": to_reserve,
                "shortage": need - to_reserve,
            }
        )
    return result


def get_mr_material_status(mr: MaterialRequestData) -> dict:
    """`status` is PENDING, PARTIALLY_READY or MATERIAL_READY, with per-line quantities."""
    lines = []
    for line in mr.lines:
        _, required = line_qty(line)
        reserved, issued = line_covered(mr, line.line_ref)
        shortage = line_shortage(mr, line.line_ref)
        lines.append(
            {
                "line_ref": line.line_ref,
                "item_ref": line.item_ref,
                "required": required,
                "reserved": reserved,
                "issued": issued,
                "shortage": shortage.qty if shortage else ZERO,
            }
        )
    if lines and all(x["reserved"] + x["issued"] >= x["required"] for x in lines):
        status = "MATERIAL_READY"
    elif any(x["reserved"] + x["issued"] > 0 for x in lines):
        status = "PARTIALLY_READY"
    else:
        status = "PENDING"
    return {"status": status, "lines": lines}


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


def shortages(shortage_ids):
    return Shortage.objects.filter(pk__in=list(shortage_ids)).select_related("item")


def stock_levels():
    """Stock settings that have a reorder level, for replenishment."""
    return ItemStockSetting.objects.filter(
        reorder_level__isnull=False, item__is_active=True
    ).select_related("item", "item__base_uom")
