"""Public write API of this module.

Other apps may ONLY call functions from here, never write to this app's tables directly.

`post_movement(s)` and `import_stock` are real. Other modules still call STUBS:
`reserve`, `release`, `issue_material` and `receive_finished_goods` save nothing
(`reserve` does read real availability). Their names, arguments and return types
are the contract. Callers check their own permissions before calling.

Quantities are `Decimal`. `uom` is a unit code and defaults to the item's base
unit; returned quantities are always in the base unit. Business-rule failures
raise `apps.core.exceptions.DomainError`.
"""

from dataclasses import dataclass
from decimal import Decimal

from django.db import transaction
from django.utils import timezone

from apps.catalog.models import Item
from apps.core.exceptions import DomainError
from apps.core.models import Location
from apps.core.services import seed_lookups

from .models import ItemStockSetting, StockBalance, StockImport, StockMovement
from .selectors import (
    THOUSANDTH,
    ZERO,
    get_available,
    get_item,
    stock_locations,
    to_base_qty,
    total_on_hand,
)


class InsufficientStock(DomainError):
    error_code = "insufficient_stock"
    default_detail = "Not enough stock."


@dataclass(frozen=True)
class MovementInput:
    item: Item
    location: object  # core.Location
    qty: Decimal  # signed, base unit
    movement_type: str
    source_type: str
    source_id: str
    source_line_id: str = ""
    batch: str = ""
    unit_cost: int | None = None  # fils; ignored when stock leaves (it leaves at average)
    created_at: object = None


def _invalid(message, code):
    return DomainError(message, code=code, status_code=400)


def _lock_items(item_ids):
    """One row lock per item, in a fixed order, so concurrent posts queue instead of
    both reading the same balance (also covers a lot that has no balance row yet)."""
    list(Item.objects.select_for_update(no_key=True).filter(pk__in=item_ids).order_by("pk"))


def _batch_tracked(item_ids) -> set[int]:
    qs = ItemStockSetting.objects.filter(item_id__in=item_ids, batch_tracked=True)
    return set(qs.values_list("item_id", flat=True))


@transaction.atomic
def post_movements(inputs: list[MovementInput], *, user=None) -> list[StockMovement]:
    """Write movements and their balances, all or nothing."""
    item_ids = sorted({i.item.pk for i in inputs})
    _lock_items(item_ids)
    tracked = _batch_tracked(item_ids)
    return [_post(i, i.item.pk in tracked, user) for i in inputs]


def _post(data: MovementInput, batch_tracked: bool, user) -> StockMovement:
    item, location = data.item, data.location
    qty = data.qty.quantize(THOUSANDTH)
    if qty == 0:
        raise _invalid(f"Quantity for {item.code} must not be zero.", "invalid_quantity")
    if data.movement_type not in StockMovement.Type.values:
        raise _invalid(f"Unknown movement type {data.movement_type}.", "invalid_type")
    batch = data.batch.strip() if batch_tracked else ""
    if batch_tracked and not batch:
        raise _invalid(
            f"{item.code} is batch-tracked: a batch number is required.", "batch_required"
        )

    rows = StockBalance.objects.select_for_update().filter(item=item)
    lot = rows.filter(location=location, batch__iexact=batch).first()
    before = lot.on_hand if lot else ZERO
    if before + qty < 0:
        raise InsufficientStock(
            f"Not enough {item.code} in {location.code}: {before} on hand, {-qty} requested."
        )

    existing = rows.first()
    avg = existing.avg_cost if existing else ZERO
    unit_cost = Decimal(data.unit_cost) if qty > 0 and data.unit_cost is not None else avg
    # The weighted average moves on inbound stock only; a transfer just relocates it.
    if qty > 0 and data.movement_type != StockMovement.Type.TRANSFER_IN:
        total = total_on_hand(item.pk)
        avg = ((total * avg + qty * unit_cost) / (total + qty)).quantize(Decimal("0.000001"))

    movement = StockMovement.objects.create(
        item=item,
        location=location,
        batch=lot.batch if lot else batch,
        qty=qty,
        unit_cost=int(unit_cost.quantize(Decimal("1"))),
        movement_type=data.movement_type,
        source_type=data.source_type,
        source_id=data.source_id,
        source_line_id=data.source_line_id,
        created_by=user,
        created_at=data.created_at or timezone.now(),
    )
    if lot is None:
        lot = StockBalance(item=item, location=location, batch=batch)
    lot.on_hand = before + qty
    lot.avg_cost = avg
    lot.save()
    rows.update(avg_cost=avg, updated_at=timezone.now())
    return movement


def post_movement(*, user=None, **fields) -> StockMovement:
    return post_movements([MovementInput(**fields)], user=user)[0]


@transaction.atomic
def import_stock(
    *, rows: list[dict], file_name: str, size: int, failed: int = 0, error_csv: str = "", user=None
) -> StockImport:
    """Each row is a counted quantity for one lot; the difference is posted as OPENING.

    Every row is validated first. One bad row means nothing is written.
    """
    items = {i.code.upper(): i for i in Item.objects.filter(item_type__is_stocked=True)}
    locations = {loc.code.upper(): loc for loc in stock_locations()}
    wanted = [items[r["sku"].upper()].pk for r in rows if r["sku"].upper() in items]
    _lock_items(wanted)
    tracked = _batch_tracked(wanted)

    errors, planned, seen = [], [], set()
    for number, row in enumerate(rows, start=1):
        item = items.get(row["sku"].upper())
        location = locations.get(row["location"].upper())
        problem = None
        batch = ""
        if item is None:
            problem = "Unknown item."
        elif location is None:
            problem = "Unknown location."
        elif row["qty"] < 0:
            problem = "Quantity cannot be negative."
        else:
            batch = row.get("batch", "").strip() if item.pk in tracked else ""
            key = (item.pk, location.pk, batch.lower())
            if item.pk in tracked and not batch:
                problem = "A batch number is required."
            elif key in seen:
                problem = "Same item, location and batch appears twice."
            seen.add(key)
        if problem:
            errors.append({"row": number, "sku": row["sku"], "error": problem})
        else:
            planned.append((number, item, location, batch, row))
    if errors:
        raise DomainError(
            f"{len(errors)} row(s) are invalid; nothing was imported.",
            code="import_invalid",
            details={"rows": errors},
            status_code=400,
        )

    record = StockImport.objects.create(
        file_name=file_name,
        size=size,
        ok_rows=len(rows),
        failed_rows=failed,
        error_csv=error_csv,
        skus=sorted({item.code for _, item, *_ in planned}),
        created_by=user,
    )
    inputs = []
    for number, item, location, batch, row in planned:
        lot = StockBalance.objects.filter(item=item, location=location, batch__iexact=batch).first()
        delta = row["qty"] - (lot.on_hand if lot else ZERO)
        if delta:
            inputs.append(
                MovementInput(
                    item=item,
                    location=location,
                    batch=batch,
                    qty=delta,
                    unit_cost=row.get("unit_cost"),
                    movement_type=StockMovement.Type.OPENING,
                    source_type="IMPORT",
                    source_id=str(record.pk),
                    source_line_id=str(number),
                )
            )
    post_movements(inputs, user=user)
    return record


# ---------- STUBS for other modules (Stage 2 replaces the bodies) ----------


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
class MovementReceipt:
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
    STUB: reads real availability but holds nothing, so two calls can claim the same stock.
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


def issue_material(*, reservation_ref: str, qty: Decimal, user=None) -> MovementReceipt:
    """Issue reserved material to the shop floor. `qty` is in the item's base unit."""
    return MovementReceipt(f"STUB-ISS-{reservation_ref}", to_base_qty(None, qty))


def receive_finished_goods(
    *,
    item_ref: str,
    qty: Decimal,
    production_ref: str,
    batch: str = "",
    uom: str | None = None,
    user=None,
) -> MovementReceipt:
    """Put finished goods from a production order into stock."""
    item = get_item(item_ref)
    return MovementReceipt(f"STUB-FG-{production_ref}", to_base_qty(item, qty, uom))


@transaction.atomic
def seed_opening_stock() -> int:
    """Create missing sample items and their opening stock. Items with movements are left alone."""
    from .seed import LOCATIONS, items

    seed_lookups(Location, LOCATIONS)
    locations = {loc.code: loc for loc in stock_locations()}
    inputs = []
    for item, cost, reorder, tracked, lots in items():
        ItemStockSetting.objects.get_or_create(
            item=item, defaults={"batch_tracked": tracked, "reorder_level": reorder}
        )
        if StockMovement.objects.filter(item=item).exists():
            continue
        inputs += [
            MovementInput(
                item=item,
                location=locations[code],
                batch=batch,
                qty=Decimal(qty),
                unit_cost=int(cost * 100),
                movement_type=StockMovement.Type.OPENING,
                source_type="OPENING",
                source_id="OPENING-STOCK",
            )
            for code, batch, qty in lots
        ]
    return len(post_movements(inputs))
