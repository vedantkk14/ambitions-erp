"""Public write API of this module.

Other apps may ONLY call functions from here, never write to this app's tables directly.
See CONTRACT.md. Callers check their own permissions before calling.

Quantities are `Decimal`. `uom` is a unit code and defaults to the item's base
unit; returned quantities are always in the base unit. Business-rule failures
raise `apps.core.exceptions.DomainError`.

Everything that changes stock or reservations first takes the item's row lock, so
concurrent callers queue and cannot both claim the same stock.
"""

from dataclasses import dataclass
from decimal import Decimal

from django.db import transaction
from django.db.models import Min, Q, Sum
from django.utils import timezone

from apps.catalog.models import Item
from apps.core.exceptions import DomainError
from apps.core.models import Location
from apps.core.services import audit, next_number, seed_lookups

from .models import (
    ItemStockSetting,
    Reservation,
    ReservationLine,
    Shortage,
    StockBalance,
    StockImport,
    StockMovement,
)
from .mr_data import MaterialRequestData
from .selectors import (
    THOUSANDTH,
    ZERO,
    balances,
    get_available,
    get_item,
    get_mr_material_status,
    line_covered,
    line_qty,
    line_reservations,
    line_shortage,
    locked_by_lot,
    still_needed,
    stock_locations,
    to_base_qty,
    total_on_hand,
    usable,
)


class InsufficientStock(DomainError):
    error_code = "insufficient_stock"
    default_detail = "Not enough stock."


class StockLocked(DomainError):
    error_code = "stock_locked"
    default_detail = "That stock is reserved."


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

    if qty < 0:
        locked = locked_by_lot([item.pk]).get((item.pk, location.pk, lot.batch), ZERO)
        if before + qty < locked:
            raise StockLocked(
                f"{locked} of {item.code} in {location.code} is reserved. Release it first."
            )

    existing = rows.first()
    avg = existing.avg_cost if existing else ZERO
    unit_cost = Decimal(data.unit_cost) if qty > 0 and data.unit_cost is not None else avg
    # The weighted average moves on inbound stock only; a transfer just relocates it, and a
    # receipt into QC hold counts when its GRN accepts it.
    held = (StockMovement.Type.TRANSFER_IN, StockMovement.Type.RECEIPT)
    if qty > 0 and data.movement_type not in held:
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

    locks = locked_by_lot(wanted)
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
            locked = sum(
                (
                    n
                    for (pk, place, lot_batch), n in locks.items()
                    if (pk, place, lot_batch.lower()) == key
                ),
                ZERO,
            )
            if not problem and row["qty"] < locked:
                problem = f"Cannot go below the {locked} reserved."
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


# ---------- reservations ----------


@dataclass(frozen=True)
class ReservationReceipt:
    reservation_ref: str
    reserved_qty: Decimal
    shortage_qty: Decimal  # always 0: `reserve` raises instead of reserving part


@dataclass(frozen=True)
class Release:
    reservation_ref: str
    released_qty: Decimal


@dataclass(frozen=True)
class MovementReceipt:
    movement_ref: str  # movement ids, comma-separated when several lots were used
    qty: Decimal


def _quantity(item, qty, uom=None) -> Decimal:
    value = to_base_qty(item, qty, uom).quantize(THOUSANDTH)
    if value <= 0:
        raise _invalid("Quantity is too small.", "invalid_quantity")
    return value


def _free_lots(item):
    """Usable lots with something unreserved, oldest receipt first."""
    received = {
        (r["location_id"], r["batch"]): r["first"]
        for r in StockMovement.objects.filter(item=item, qty__gt=0)
        .values("location_id", "batch")
        .annotate(first=Min("created_at"))
        .order_by()
    }
    locks = locked_by_lot([item.pk])
    lots = []
    for b in balances([item.pk]):
        free = b.on_hand - locks.get((item.pk, b.location_id, b.batch), ZERO)
        if usable(b.location) and free > 0:
            lots.append((received.get((b.location_id, b.batch), b.created_at), b.pk, b, free))
    return [(balance, free) for _, _, balance, free in sorted(lots, key=lambda x: x[:2])]


@transaction.atomic
def reserve(
    *,
    item_ref: str,
    qty: Decimal,
    source_type: str,
    source_ref: str,
    source_line_ref: str,
    uom: str | None = None,
    required_by=None,
    user=None,
) -> ReservationReceipt:
    """Hold stock for a document line, all of it or none.

    Raises `InsufficientStock` when `qty` is more than is available.
    """
    item = get_item(item_ref)
    wanted = _quantity(item, qty, uom)
    _lock_items([item.pk])
    available = get_available(item_ref)
    if wanted > available:
        raise InsufficientStock(
            f"Only {available} of {item.code} is available to reserve.",
            details={"available": str(available)},
        )
    reservation = Reservation.objects.create(
        number=next_number("LCK"),
        item=item,
        qty_reserved=wanted,
        source_type=source_type,
        source_id=source_ref,
        source_line_id=source_line_ref,
        required_by=required_by,
        created_by=user,
    )
    left = wanted
    for balance, free in _free_lots(item):
        take = min(free, left)
        ReservationLine.objects.create(
            reservation=reservation, location=balance.location, batch=balance.batch, qty=take
        )
        left -= take
        if not left:
            break
    return ReservationReceipt(reservation.number, wanted, ZERO)


def _open_reservation(reservation_ref: str) -> Reservation:
    """The reservation, re-read under its item's lock."""
    found = Reservation.objects.filter(number=reservation_ref).first()
    if found is None:
        raise DomainError(
            f"Unknown reservation '{reservation_ref}'.",
            code="unknown_reservation",
            status_code=404,
        )
    _lock_items([found.item_id])
    found.refresh_from_db()
    if found.status not in Reservation.OPEN:
        raise DomainError(
            f"{found.number} is {found.get_status_display().lower()} and cannot be changed.",
            code="reservation_closed",
        )
    return found


def _within(reservation, qty) -> Decimal:
    amount = reservation.remaining if qty is None else _quantity(reservation.item, qty)
    if amount > reservation.remaining:
        raise _invalid(
            f"Only {reservation.remaining} is left on {reservation.number}.", "invalid_quantity"
        )
    return amount


def _set_status(reservation):
    issued = reservation.qty_issued > 0
    if reservation.remaining > 0:
        status = Reservation.Status.PARTIALLY_ISSUED if issued else Reservation.Status.ACTIVE
    else:
        status = Reservation.Status.ISSUED if issued else Reservation.Status.RELEASED
    reservation.status = status


@transaction.atomic
def release(*, reservation_ref: str, qty: Decimal | None = None, reason: str, user=None) -> Release:
    """Free reserved stock; `qty=None` releases everything left. A reason is required."""
    if not reason.strip():
        raise _invalid("A reason is required.", "reason_required")
    reservation = _open_reservation(reservation_ref)
    amount = _within(reservation, qty)
    left = amount
    # Newest allocation first, so the oldest stock stays reserved.
    for line in reservation.lines.order_by("-id"):
        take = min(line.remaining, left)
        if take:
            line.qty_released += take
            line.save(update_fields=["qty_released"])
            left -= take
    reservation.qty_released += amount
    reservation.released_reason = reason.strip()[:255]
    reservation.released_at = timezone.now()
    reservation.released_by = user
    _set_status(reservation)
    reservation.save()
    return Release(reservation.number, amount)


def _take_from_reservation(
    reservation_ref: str, qty: Decimal, movement_type: str, user
) -> MovementReceipt:
    """Shared by `issue_material` and `dispatch_goods`: take `qty` off a reservation's
    lots, oldest allocation first, posting `movement_type` movements for it."""
    reservation = _open_reservation(reservation_ref)
    amount = _within(reservation, qty)
    left, movements = amount, []
    for line in reservation.lines.select_related("location").order_by("id"):
        take = min(line.remaining, left)
        if not take:
            continue
        # Mark it used before posting, so the reserved-stock guard lets exactly this much out.
        line.qty_issued += take
        line.save(update_fields=["qty_issued"])
        reservation.qty_issued += take
        _set_status(reservation)
        reservation.save()
        movements.append(
            post_movement(
                user=user,
                item=reservation.item,
                location=line.location,
                batch=line.batch,
                qty=-take,
                movement_type=movement_type,
                source_type=reservation.source_type,
                source_id=reservation.source_id,
                source_line_id=reservation.source_line_id,
            )
        )
        left -= take
    return MovementReceipt(",".join(str(m.pk) for m in movements), amount)


@transaction.atomic
def issue_material(*, reservation_ref: str, qty: Decimal, user=None) -> MovementReceipt:
    """Issue reserved material: ISSUE movements from its lots, oldest allocation first."""
    return _take_from_reservation(reservation_ref, qty, StockMovement.Type.ISSUE, user)


@transaction.atomic
def dispatch_goods(*, reservation_ref: str, qty: Decimal, user=None) -> MovementReceipt:
    """Dispatch reserved finished goods: DISPATCH movements from its lots, oldest first."""
    return _take_from_reservation(reservation_ref, qty, StockMovement.Type.DISPATCH, user)


@transaction.atomic
def return_material(
    *,
    item,
    location: Location,
    qty: Decimal,
    source_type: str,
    source_id: str,
    source_line_id: str = "",
    reservation_ref: str = "",
    reason: str,
    user=None,
) -> MovementReceipt:
    """Return previously issued material back to stock as RETURN_FROM_PRODUCTION.

    Never returns more than the net amount actually issued (ISSUE movements minus
    prior returns) for this exact (source_type, source_id, source_line_id) ref.
    """
    _lock_items([item.pk])
    amount = qty.quantize(THOUSANDTH)
    if amount <= 0:
        raise _invalid("Return quantity must be positive.", "invalid_quantity")
    ledger = StockMovement.objects.filter(
        item=item, source_type=source_type, source_id=source_id, source_line_id=source_line_id
    )
    issued = -(
        ledger.filter(movement_type=StockMovement.Type.ISSUE).aggregate(total=Sum("qty"))["total"]
        or ZERO
    )
    already_returned = (
        ledger.filter(movement_type=StockMovement.Type.RETURN_FROM_PRODUCTION).aggregate(
            total=Sum("qty")
        )["total"]
        or ZERO
    )
    available = issued - already_returned
    if amount > available:
        raise InsufficientStock(
            f"Only {available} of {item.code} was issued against {source_id} and not yet returned."
        )
    movement = post_movement(
        user=user,
        item=item,
        location=location,
        qty=amount,
        movement_type=StockMovement.Type.RETURN_FROM_PRODUCTION,
        source_type=source_type,
        source_id=source_id,
        source_line_id=source_line_id,
    )
    audit(
        "inventory.material_returned",
        actor=user,
        target=movement,
        metadata={
            "qty": str(amount),
            "reason": reason,
            "reservation_ref": reservation_ref,
        },
    )
    return MovementReceipt(str(movement.pk), amount)


@transaction.atomic
def receive_finished_goods(
    *,
    item_ref: str,
    qty: Decimal,
    production_ref: str,
    batch: str = "",
    uom: str | None = None,
    location: str | None = None,
    user=None,
) -> MovementReceipt:
    """FG_RECEIPT into a store or warehouse (`location` code; default WH-B)."""
    item = get_item(item_ref)
    places = [x for x in stock_locations() if usable(x)]
    code = (location or "WH-B").upper()
    place = next((x for x in places if x.code == code), None)
    if place is None and location is None and places:
        place = places[0]
    if place is None:
        raise _invalid(f"'{code}' is not a store or warehouse.", "unknown_location")
    amount = _quantity(item, qty, uom)
    has_cost = StockBalance.objects.filter(item=item).exists()
    movement = post_movement(
        user=user,
        item=item,
        location=place,
        batch=batch,
        qty=amount,
        movement_type=StockMovement.Type.FG_RECEIPT,
        source_type="PRODUCTION",
        source_id=production_ref,
        unit_cost=None if has_cost else int(item.unit_cost * 100),
    )
    return MovementReceipt(str(movement.pk), amount)


# ---------- material requests ----------


def _lock_request(mr: MaterialRequestData):
    ids = {get_item(line.item_ref).pk for line in mr.lines}
    ids.update(line_reservations(mr).values_list("item_id", flat=True))
    _lock_items(sorted(ids))


def _set_shortage(mr, line, item, qty: Decimal, warnings: list[str]):
    shortage = line_shortage(mr, line.line_ref)
    if shortage and shortage.status != Shortage.Status.PENDING_PURCHASE:
        if shortage.qty != qty:
            warnings.append(
                f"{item.code}: the shortage is already {shortage.get_status_display()}. "
                "Check the purchase."
            )
        return
    if qty <= 0:
        if shortage:
            shortage.status = Shortage.Status.CANCELLED
            shortage.save(update_fields=["status", "updated_at"])
        return
    shortage = shortage or Shortage(
        item=item,
        source_type=mr.source_type,
        source_id=mr.number,
        source_line_id=line.line_ref,
    )
    shortage.item = item
    shortage.qty = qty
    shortage.uom = item.base_uom.symbol
    shortage.required_by = mr.required_by
    shortage.priority = mr.priority
    shortage.demand_type = mr.demand_type
    shortage.demand_ref = mr.demand_ref
    shortage.save()


@transaction.atomic
def process_material_request(mr: MaterialRequestData, *, user=None) -> dict:
    """Reserve what can be reserved and record the rest as shortages. Safe to run again."""
    if mr.status != "OPEN":
        raise DomainError(f"{mr.number} is {mr.status.lower()}.", code="mr_not_open")
    # Convert every line first, so a bad unit fails before anything is reserved.
    wanted = {line.line_ref: line_qty(line) for line in mr.lines}
    _lock_request(mr)
    reservations, warnings = [], []
    for line in mr.lines:
        item, required = wanted[line.line_ref]
        reserved, issued = line_covered(mr, line.line_ref)
        need = max(required - reserved - issued, ZERO)
        take = max(min(need, get_available(line.item_ref)), ZERO)
        if take:
            result = reserve(
                item_ref=line.item_ref,
                qty=take,
                source_type=mr.source_type,
                source_ref=mr.number,
                source_line_ref=line.line_ref,
                required_by=mr.required_by,
                user=user,
            )
            reservations.append(result.reservation_ref)
        _set_shortage(mr, line, item, need - take, warnings)
    return {
        "reservations": reservations,
        "warnings": warnings,
        **get_mr_material_status(mr),
    }


@transaction.atomic
def handle_mr_change(mr: MaterialRequestData, *, user=None) -> list[str]:
    """Call after a request is edited, cancelled or closed. Returns warnings for the user."""
    _lock_request(mr)
    warnings: list[str] = []
    lines = {line.line_ref: line for line in mr.lines}
    is_open = mr.status == "OPEN"
    where = Q(source_type=mr.source_type, source_id=mr.number)
    shortages = list(Shortage.objects.filter(where).exclude(status__in=Shortage.CLOSED))
    processed = line_reservations(mr).exists() or bool(shortages)

    def dropped(line_ref, item_ref):
        return not is_open or line_ref not in lines or lines[line_ref].item_ref != item_ref

    for res in line_reservations(mr).filter(status__in=Reservation.OPEN).select_related("item"):
        if dropped(res.source_line_id, res.item.ref):
            reason = "Line removed or changed" if is_open else f"Request {mr.status.lower()}"
            release(reservation_ref=res.number, reason=reason, user=user)
    for shortage in shortages:
        if not dropped(shortage.source_line_id, shortage.item.ref):
            continue
        if shortage.status == Shortage.Status.PENDING_PURCHASE:
            shortage.status = Shortage.Status.CANCELLED
            shortage.save(update_fields=["status", "updated_at"])
        else:
            shortage.demand_dropped = True
            shortage.save(update_fields=["demand_dropped", "updated_at"])
            warnings.append(
                f"{shortage.item.code}: already {shortage.get_status_display()}. "
                "Cancel the purchase or keep it as stock."
            )
    if not is_open or not processed:
        return warnings

    for line in mr.lines:
        _, required = line_qty(line)
        reserved, issued = line_covered(mr, line.line_ref)
        excess = min(reserved + issued - required, reserved)
        newest = line_reservations(mr, line.line_ref).filter(status__in=Reservation.OPEN)
        for res in newest.order_by("-id"):
            if excess <= 0:
                break
            take = min(res.remaining, excess)
            release(
                reservation_ref=res.number,
                qty=take,
                reason="Requested quantity reduced",
                user=user,
            )
            excess -= take
    return warnings + process_material_request(mr, user=user)["warnings"]


# ---------- Purchasing hooks ----------


@transaction.atomic
def claim_shortages(shortage_ids) -> list[Shortage]:
    """Lock shortages that are free to be put on a requisition.

    Call inside your transaction, create your lines, then `mark_shortages_in_pr`.
    """
    ids = {int(i) for i in shortage_ids}
    rows = list(
        Shortage.objects.select_for_update(of=("self",))
        .select_related("item", "item__base_uom")
        .filter(pk__in=ids)
        .order_by("required_by", "id")
    )
    if not ids or len(rows) != len(ids):
        raise DomainError("Unknown shortage.", code="unknown_shortage", status_code=404)
    taken = [r for r in rows if r.status != Shortage.Status.PENDING_PURCHASE]
    if taken:
        raise DomainError(
            f"{taken[0].source_id} is already {taken[0].get_status_display()}.",
            code="shortage_not_pending",
            details={"shortage_ids": [r.pk for r in taken]},
        )
    return rows


@transaction.atomic
def mark_shortages_in_pr(refs: dict) -> None:
    """`{shortage id: requisition line ref}`. The shortages become IN_PR."""
    for shortage in claim_shortages(refs):
        shortage.status = Shortage.Status.IN_PR
        shortage.pr_line_ref = refs[shortage.pk]
        shortage.save(update_fields=["status", "pr_line_ref", "updated_at"])


@transaction.atomic
def return_shortages(shortage_ids) -> None:
    """Give IN_PR shortages back to Pending Purchase (cancelled or removed requisition line)."""
    rows = Shortage.objects.select_for_update().filter(
        pk__in=list(shortage_ids), status=Shortage.Status.IN_PR
    )
    for shortage in rows:
        shortage.status = (
            Shortage.Status.CANCELLED
            if shortage.demand_dropped
            else Shortage.Status.PENDING_PURCHASE
        )
        shortage.pr_line_ref = ""
        shortage.save(update_fields=["status", "pr_line_ref", "updated_at"])


@transaction.atomic
def mark_shortages_ordered(arrivals: dict) -> None:
    """`{shortage id: expected arrival date}`: open shortages become ORDERED.

    A shortage is flagged late when the goods are due after the day they are needed.
    """
    rows = Shortage.objects.select_for_update().filter(pk__in=list(arrivals))
    for shortage in rows.exclude(status__in=Shortage.CLOSED):
        arrival = arrivals[shortage.pk]
        shortage.status = Shortage.Status.ORDERED
        shortage.expected_arrival = arrival
        shortage.will_be_late = bool(shortage.required_by and arrival > shortage.required_by)
        shortage.save(update_fields=["status", "expected_arrival", "will_be_late", "updated_at"])


@transaction.atomic
def unmark_shortages_ordered(shortage_ids) -> None:
    """The order behind these shortages was cancelled or reduced: back to being in a requisition."""
    rows = Shortage.objects.select_for_update().filter(
        pk__in=list(shortage_ids), status=Shortage.Status.ORDERED
    )
    for shortage in rows:
        shortage.status = Shortage.Status.IN_PR
        shortage.expected_arrival = None
        shortage.will_be_late = None
        shortage.save(update_fields=["status", "expected_arrival", "will_be_late", "updated_at"])


@transaction.atomic
def cover_shortage(shortage_id, *, user=None) -> ReservationReceipt:
    """Stock has arrived: reserve for the shortage's own line and shrink the shortage."""
    found = Shortage.objects.select_related("item").filter(pk=shortage_id).first()
    open_states = (Shortage.Status.PENDING_PURCHASE, Shortage.Status.IN_PR)
    if found is None:
        raise DomainError("Unknown shortage.", code="unknown_shortage", status_code=404)
    _lock_items([found.item_id])
    shortage = Shortage.objects.select_for_update(of=("self",)).get(pk=shortage_id)
    if shortage.status not in open_states or shortage.demand_dropped:
        raise DomainError("This shortage is no longer needed.", code="shortage_closed")
    take = min(shortage.qty, get_available(found.item.ref))
    if take <= 0:
        raise InsufficientStock(f"No {found.item.code} is available.")
    receipt = reserve(
        item_ref=found.item.ref,
        qty=take,
        source_type=shortage.source_type,
        source_ref=shortage.source_id,
        source_line_ref=shortage.source_line_id,
        required_by=shortage.required_by,
        user=user,
    )
    if take == shortage.qty:
        shortage.status = Shortage.Status.CANCELLED
    else:
        shortage.qty -= take
    shortage.save(update_fields=["status", "qty", "updated_at"])
    return receipt


@transaction.atomic
def cover_shortages_from_receipt(shortage_ids, qty: Decimal, *, user=None) -> list[dict]:
    """Accepted goods have arrived: lock them for the shortages they were bought for.

    Earliest required first, up to `qty`. A fully covered shortage becomes RECEIVED; a partly
    covered one keeps the rest open. What is not locked stays free stock. Returns one entry per
    lock: `{shortage_id, source_id, source_line_id, item_ref, qty, reservation_ref, remaining}`.
    """
    ids = list(shortage_ids)
    first = Shortage.objects.filter(pk__in=ids).values_list("item_id", flat=True)
    _lock_items(sorted(set(first)))
    left, locked = qty, []
    rows = (
        Shortage.objects.select_for_update(of=("self",))
        .select_related("item")
        .filter(pk__in=ids)
        .exclude(status__in=Shortage.CLOSED)
        .order_by("required_by", "id")
    )
    for shortage in rows:
        wanted = still_needed(shortage)
        if shortage.demand_dropped or not wanted:  # nobody needs it now: it stays free stock
            shortage.status = Shortage.Status.CANCELLED
            shortage.save(update_fields=["status", "updated_at"])
            continue
        take = min(wanted, left, get_available(shortage.item.ref))
        if take <= 0:
            continue
        receipt = reserve(
            item_ref=shortage.item.ref,
            qty=take,
            source_type=shortage.source_type,
            source_ref=shortage.source_id,
            source_line_ref=shortage.source_line_id,
            required_by=shortage.required_by,
            user=user,
        )
        left -= take
        remaining = wanted - take
        if remaining:
            shortage.qty = remaining
        else:
            shortage.status = Shortage.Status.RECEIVED
        shortage.save(update_fields=["status", "qty", "updated_at"])
        locked.append(
            {
                "shortage_id": shortage.pk,
                "source_id": shortage.source_id,
                "source_line_id": shortage.source_line_id,
                "item_ref": shortage.item.ref,
                "qty": take,
                "reservation_ref": receipt.reservation_ref,
                "remaining": remaining,
            }
        )
    return locked


def set_max_level(*, item_ref: str, max_level: Decimal) -> None:
    setting, _ = ItemStockSetting.objects.get_or_create(item=get_item(item_ref))
    setting.max_level = max_level
    setting.save(update_fields=["max_level", "updated_at"])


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
