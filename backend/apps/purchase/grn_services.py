"""Goods receipt notes and purchase returns: every write goes through here. See CONTRACT.md.

A GRN moves accepted goods out of QC hold into a store, closes the order line and locks the goods
for the material requests they were bought for.
"""

import logging
from decimal import ROUND_HALF_UP, Decimal

from django.db import transaction
from django.utils import timezone

from apps.core.exceptions import DomainError, VersionConflict
from apps.core.models import Location
from apps.core.services import next_number
from apps.inventory import selectors as stock
from apps.inventory import services as inventory

from . import po_services, receipt_services
from .models import (
    GoodsReceiptNote,
    GRNLine,
    Inspection,
    PRLineShortage,
    PurchaseOrder,
    PurchaseOrderLine,
    PurchaseReturn,
)

logger = logging.getLogger(__name__)
ZERO = Decimal(0)
Status = GoodsReceiptNote.Status
PO = PurchaseOrder.Status


def _error(message, code, status_code=400):
    return DomainError(message, code=code, status_code=status_code)


def lines_of(grn) -> list[GRNLine]:
    return list(
        grn.lines.filter(is_active=True)
        .select_related(
            "item",
            "item__base_uom",
            "inspection_line__receipt_line__po_line__pr_line__requisition",
        )
        .order_by("id")
    )


def po_line_of(line):
    return line.inspection_line.receipt_line.po_line


def shortage_ids(po_line) -> list[int]:
    """The shortages the order line was bought for, through its requisition line."""
    links = PRLineShortage.objects.filter(line_id=po_line.pr_line_id, is_active=True)
    return list(links.values_list("shortage_id", flat=True))


def store_locations() -> list[Location]:
    """Where accepted goods may go: places whose stock is usable."""
    return [x for x in stock.stock_locations() if stock.usable(x)]


def _store(code) -> Location:
    places = store_locations()
    if not code:
        if not places:
            raise _error("Set up a store location first.", "no_store", 409)
        return places[0]
    found = next((x for x in places if x.code == code), None)
    if found is None:
        raise _error("Choose a store; QC hold and scrap cannot take accepted goods.", "bad_store")
    return found


def _locked(number, version) -> GoodsReceiptNote:
    grn = GoodsReceiptNote.objects.select_for_update().filter(number=number).first()
    if grn is None:
        raise _error("Unknown GRN.", "not_found", 404)
    if grn.status == Status.POSTED:
        raise _error(
            f"{grn.number} is posted and cannot be changed. Use a return or an adjustment.",
            "already_posted",
            409,
        )
    if grn.version != version:
        raise VersionConflict(grn.version)
    return grn


@transaction.atomic
def create_grn(inspection_number, *, location="", user=None) -> GoodsReceiptNote:
    """The inspection's GRN, drafted on first call with its accepted quantities."""
    inspection = Inspection.objects.select_for_update().filter(number=inspection_number).first()
    if inspection is None:
        raise _error("Unknown inspection.", "not_found", 404)
    found = GoodsReceiptNote.objects.filter(inspection=inspection).first()
    if found:
        return found
    if inspection.status != Inspection.Status.COMPLETED:
        raise _error("Complete the inspection first.", "invalid_status", 409)
    lines = list(
        inspection.lines.filter(is_active=True).select_related(
            "receipt_line__item", "receipt_line__po_line__po"
        )
    )
    if any(x.qty_hold > 0 for x in lines):
        raise _error("Decide the held quantity before making the GRN.", "on_hold", 409)
    accepted = [x for x in lines if x.qty_accepted > 0]
    if not accepted:
        raise _error("Nothing was accepted on this inspection.", "nothing_accepted", 409)
    grn = GoodsReceiptNote(
        number=next_number("GRN"), inspection=inspection, location=_store(location)
    )
    grn.save(user=user)
    for x in accepted:
        received = x.receipt_line
        po_line = received.po_line
        GRNLine(
            grn=grn,
            inspection_line=x,
            item=received.item,
            qty=(x.qty_accepted * po_line.conversion).quantize(
                Decimal("0.001"), rounding=ROUND_HALF_UP
            ),
            batch=received.batch,
            unit_cost=receipt_services._unit_cost(po_line, po_line.po),
        ).save(user=user)
    return grn


@transaction.atomic
def set_location(number, location, *, version, user=None) -> GoodsReceiptNote:
    grn = _locked(number, version)
    grn.location = _store(location)
    grn.save(user=user)
    return grn


def _move_stock(grn, lines, user):
    """Out of QC hold, into the store. The inbound leg updates the average cost."""
    hold = grn.inspection.receipt.location
    movements = []
    for x in lines:
        common = {
            "item": x.item,
            "batch": x.batch,
            "movement_type": "GRN",
            "source_type": "GRN",
            "source_id": grn.number,
            "source_line_id": str(x.pk),
        }
        movements.append(inventory.MovementInput(location=hold, qty=-x.qty, **common))
        movements.append(
            inventory.MovementInput(
                location=grn.location, qty=x.qty, unit_cost=x.unit_cost, **common
            )
        )
    inventory.post_movements(movements, user=user)


def _accept_on_order(po, lines, user):
    for x in lines:
        po_line = PurchaseOrderLine.objects.select_for_update().get(pk=po_line_of(x).pk)
        po_line.qty_accepted += x.qty
        po_line.save(user=user)
    done = all(
        line.qty_balance <= 0 and line.qty_accepted >= line.qty_received - line.qty_rejected
        for line in po_services.lines_of(po)
    )
    if done and po.status in (*PurchaseOrder.ON_ORDER, PO.RECEIVED):
        po.status = PO.CLOSED
        po.save(user=user)
        po_services._event(po, "Closed: everything accepted", user)


def _auto_lock(lines, user) -> list[dict]:
    """Lock what arrived for the requests waiting on it; the rest stays free."""
    locks = []
    for x in lines:
        ids = shortage_ids(po_line_of(x))
        if not ids:
            continue
        for lock in inventory.cover_shortages_from_receipt(ids, x.qty, user=user):
            locks.append(
                {
                    "mr": lock["source_id"],
                    "line": lock["source_line_id"],
                    "sku": x.item.code,
                    "qty": float(lock["qty"]),
                    "uom": x.item.base_uom.symbol,
                    "reservation": lock["reservation_ref"],
                    "mr_status": "",
                }
            )
    return locks


def _check_requests(grn, locks):
    """Re-read each affected request and tell production when its material is ready."""
    statuses = {}
    for number in sorted({x["mr"] for x in locks}):
        request = stock.get_material_request(number)
        if request is None:
            continue
        statuses[number] = stock.get_mr_material_status(request)["status"]
        # No notification service yet, so production is told through the log.
        logger.info("Production notice: %s is %s after %s", number, statuses[number], grn.number)
    for lock in locks:
        lock["mr_status"] = statuses.get(lock["mr"], "")


@transaction.atomic
def post_grn(number, *, version, user=None) -> GoodsReceiptNote:
    """Stock, order and material requests change together, or not at all."""
    grn = _locked(number, version)
    po = PurchaseOrder.objects.select_for_update().get(pk=grn.inspection.receipt.po_id)
    lines = lines_of(grn)
    _move_stock(grn, lines, user)
    _accept_on_order(po, lines, user)
    locks = _auto_lock(lines, user)
    _check_requests(grn, locks)
    grn.status = Status.POSTED
    grn.locks = locks
    grn.posted_by, grn.posted_at = user, timezone.now()
    grn.save(user=user)
    po_services._event(po, f"Goods accepted on {grn.number}", user)
    return grn


@transaction.atomic
def post_return(number, *, version, user=None) -> PurchaseReturn:
    """The rejected goods leave QC hold for the supplier."""
    found = PurchaseReturn.objects.select_for_update().filter(number=number).first()
    if found is None:
        raise _error("Unknown return.", "not_found", 404)
    if found.status == PurchaseReturn.Status.POSTED:
        raise _error(f"{found.number} is already posted.", "already_posted", 409)
    if found.version != version:
        raise VersionConflict(found.version)
    received = found.inspection_line.receipt_line
    inventory.post_movements(
        [
            inventory.MovementInput(
                item=received.item,
                location=received.receipt.location,
                batch=received.batch,
                qty=-found.stock_qty,
                movement_type="RETURN",
                source_type="PURCHASE_RETURN",
                source_id=found.number,
            )
        ],
        user=user,
    )
    found.status = PurchaseReturn.Status.POSTED
    found.posted_by, found.posted_at = user, timezone.now()
    found.save(user=user)
    po_services._event(received.po_line.po, f"Returned on {found.number}", user)
    return found
