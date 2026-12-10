"""Material receipts: every write goes through here. See CONTRACT.md.

Line quantities are entered in the order's purchase unit; stock, `qty_received` and movements are
in the item's base unit. Posted goods sit in a QC hold location until inspected.
"""

from decimal import ROUND_HALF_UP, Decimal

from django.db import transaction
from django.utils import timezone

from apps.core.auth import has_permission
from apps.core.exceptions import DomainError, VersionConflict
from apps.core.models import Location
from apps.core.services import next_number
from apps.inventory import services as inventory

from . import po_services
from .models import (
    MaterialReceipt,
    MaterialReceiptEvent,
    MaterialReceiptLine,
    PurchaseOrder,
    PurchaseOrderLine,
)

ZERO = Decimal(0)
TOLERANCE = Decimal("1.02")
OVER = "receiving.over_tolerance"
Status = MaterialReceipt.Status
PO = PurchaseOrder.Status


def _error(message, code, status_code=400, details=None):
    return DomainError(message, code=code, status_code=status_code, details=details)


def _event(receipt, action, user, note=""):
    MaterialReceiptEvent.objects.create(
        receipt=receipt, action=action[:160], note=note[:500], by=user
    )


def _locked(number, version) -> MaterialReceipt:
    receipt = MaterialReceipt.objects.select_for_update().filter(number=number).first()
    if receipt is None:
        raise _error("Unknown receipt.", "not_found", 404)
    if receipt.version != version:
        raise VersionConflict(receipt.version)
    return receipt


def _open_po(number) -> PurchaseOrder:
    """The order, locked, if goods may still arrive against it."""
    po = PurchaseOrder.objects.select_for_update().filter(number=number).first()
    if po is None:
        raise _error("Unknown purchase order.", "not_found", 404)
    if po.status not in PurchaseOrder.ON_ORDER:
        raise _error(
            f"{po.number} is {po.get_status_display().lower()}; goods cannot be received on it.",
            "po_not_open",
            409,
        )
    return po


def lines_of(receipt) -> list[MaterialReceiptLine]:
    return list(
        receipt.lines.filter(is_active=True)
        .select_related("item", "item__base_uom", "po_line")
        .order_by("id")
    )


def duplicate_dn_warnings(receipt) -> list[str]:
    if not receipt.supplier_dn_no:
        return []
    others = (
        MaterialReceipt.objects.filter(
            supplier=receipt.supplier, supplier_dn_no__iexact=receipt.supplier_dn_no
        )
        .exclude(pk=receipt.pk)
        .exclude(status=Status.CANCELLED)
        .values_list("number", flat=True)
    )
    if not others:
        return []
    return [f"Delivery note {receipt.supplier_dn_no} is already on {', '.join(sorted(others))}."]


def _apply(receipt, data, user):
    for key in ("supplier_dn_no", "vehicle_no", "driver", "over_reason"):
        if key in data:
            setattr(receipt, key, data[key].strip())
    if data.get("received_at"):
        receipt.received_at = data["received_at"]


def _write_lines(receipt, rows, user):
    """Replace the lines; earlier ones are retired, not deleted."""
    for old in receipt.lines.filter(is_active=True):
        old.is_active = False
        old.save(user=user)
    on_order = {x.pk: x for x in po_services.lines_of(receipt.po)}
    made = 0
    for row in rows:
        po_line = on_order.get(row["po_line"])
        if po_line is None:
            raise _error("That item is not on this purchase order.", "not_on_po")
        qty = Decimal(str(row.get("qty") or 0))
        if qty < 0:
            raise _error(f"{po_line.item.code}: quantity cannot be negative.", "invalid_quantity")
        if qty == 0:
            continue  # nothing of this line arrived
        stock_qty = (qty * po_line.conversion).quantize(Decimal("0.001"), rounding=ROUND_HALF_UP)
        MaterialReceiptLine(
            receipt=receipt,
            po_line=po_line,
            item=po_line.item,
            qty=qty,
            purchase_uom=po_line.purchase_uom,
            stock_qty=stock_qty,
            batch=(row.get("batch") or "").strip(),
            packages=row.get("packages"),
            net_weight=row.get("net_weight"),
            remarks=(row.get("remarks") or "").strip(),
        ).save(user=user)
        made += 1
    if not made:
        raise _error("Enter the quantity that arrived on at least one line.", "no_lines")


@transaction.atomic
def create_receipt(po_number, data, *, user=None) -> MaterialReceipt:
    po = _open_po(po_number)
    receipt = MaterialReceipt(
        number=next_number("RCV"),
        po=po,
        supplier=po.supplier,
        received_at=timezone.now(),
        received_by=user,
    )
    _apply(receipt, data, user)
    receipt.save(user=user)
    _write_lines(receipt, data.get("lines") or [], user)
    _event(receipt, "Created", user, po.number)
    return receipt


@transaction.atomic
def update_receipt(number, data, *, version, user=None) -> MaterialReceipt:
    receipt = _locked(number, version)
    if receipt.status != Status.DRAFT:
        raise _error("Only a draft can be edited.", "invalid_status", 409)
    _apply(receipt, data, user)
    if "lines" in data:
        _write_lines(receipt, data["lines"], user)
    receipt.save(user=user)
    _event(receipt, "Edited", user)
    return receipt


def _check_tolerance(lines, po_lines, receipt, user):
    arriving: dict = {}
    for line in lines:
        arriving[line.po_line_id] = arriving.get(line.po_line_id, ZERO) + line.stock_qty
    over = [
        po_lines[pk] for pk, qty in arriving.items() if qty > po_lines[pk].qty_balance * TOLERANCE
    ]
    if not over:
        return
    codes = ", ".join(x.item.code for x in over)
    if not has_permission(user, OVER):
        raise _error(
            f"{codes}: more than 2% above what is still due. You are not allowed to accept it.",
            "over_tolerance",
            403,
        )
    if len(receipt.over_reason) < 5:
        raise _error(
            f"{codes}: more than 2% above what is still due. Say why you are accepting it.",
            "over_reason_required",
        )


def _unit_cost(po_line, po) -> int:
    """AED fils per base unit: the PO price after discount, without VAT, at the order's rate."""
    price = po_line.unit_price * (1 - po_line.discount_pct / 100) * po.fx_rate_to_aed
    return int((price / po_line.conversion).quantize(Decimal(1), rounding=ROUND_HALF_UP))


def _set_po_status(po, user):
    lines = po_services.lines_of(po)
    if all(x.qty_balance <= 0 for x in lines):
        po.status = PO.RECEIVED
    elif any(x.qty_received > 0 for x in lines):
        po.status = PO.PARTIALLY_RECEIVED
    else:
        po.status = PO.SENT if po.sent_at else PO.APPROVED
    po.save(user=user)


@transaction.atomic
def post_receipt(number, *, version, user=None) -> tuple[MaterialReceipt, list[str]]:
    """Move the goods into QC hold and count them against the order."""
    receipt = _locked(number, version)
    if receipt.status != Status.DRAFT:
        raise _error(
            f"{receipt.number} is already {receipt.status.lower()}.", "invalid_status", 409
        )
    po = _open_po(receipt.po.number)
    lines = lines_of(receipt)
    po_lines = {x.pk: x for x in po_services.lines_of(po)}
    if not lines:
        raise _error("The receipt has no lines.", "no_lines")
    if any(x.po_line_id not in po_lines for x in lines):
        raise _error("That item is not on this purchase order.", "not_on_po")
    _check_tolerance(lines, po_lines, receipt, user)
    hold = (
        Location.objects.filter(location_type=Location.Type.QC_HOLD, is_active=True)
        .order_by("sort_order", "code")
        .first()
    )
    if hold is None:
        raise _error("Set up a QC hold location first.", "no_qc_location", 409)
    inventory.post_movements(
        [
            inventory.MovementInput(
                item=x.item,
                location=hold,
                qty=x.stock_qty,
                batch=x.batch,
                unit_cost=_unit_cost(po_lines[x.po_line_id], po),
                movement_type="RECEIPT",
                source_type="RECEIPT",
                source_id=receipt.number,
                source_line_id=str(x.pk),
            )
            for x in lines
        ],
        user=user,
    )
    for x in lines:
        po_line = po_lines[x.po_line_id]
        po_line.qty_received += x.stock_qty
        po_line.save(user=user)
    _set_po_status(po, user)
    receipt.status = Status.POSTED
    receipt.location = hold
    receipt.posted_at = timezone.now()
    receipt.received_by = receipt.received_by or user
    receipt.save(user=user)
    _event(receipt, "Posted to QC hold", user, receipt.over_reason)
    po_services._event(po, f"Received on {receipt.number}", user)
    return receipt, duplicate_dn_warnings(receipt)


@transaction.atomic
def cancel_receipt(number, reason, *, version, user=None) -> MaterialReceipt:
    """Undo a receipt. A posted one can be undone only before inspection starts."""
    receipt = _locked(number, version)
    if receipt.status == Status.CANCELLED:
        raise _error(f"{receipt.number} is already cancelled.", "invalid_status", 409)
    reason = (reason or "").strip()
    if len(reason) < 5:
        raise _error("Say why.", "reason_required")
    if receipt.status == Status.POSTED:
        _reverse(receipt, user)
    receipt.status = Status.CANCELLED
    receipt.cancel_reason = reason[:500]
    receipt.save(user=user)
    _event(receipt, "Cancelled", user, reason)
    return receipt


def _reverse(receipt, user):
    if receipt.inspection_status != MaterialReceipt.Inspection.PENDING:
        raise _error("Inspection has started; it cannot be cancelled.", "inspection_started", 409)
    po = PurchaseOrder.objects.select_for_update().get(pk=receipt.po_id)
    if po.status not in (PO.APPROVED, PO.SENT, PO.PARTIALLY_RECEIVED, PO.RECEIVED):
        raise _error(
            f"{po.number} is {po.get_status_display().lower()}; the receipt cannot be cancelled.",
            "po_not_open",
            409,
        )
    lines = lines_of(receipt)
    inventory.post_movements(
        [
            inventory.MovementInput(
                item=x.item,
                location=receipt.location,
                qty=-x.stock_qty,
                batch=x.batch,
                movement_type="RECEIPT",
                source_type="RECEIPT_CANCEL",
                source_id=receipt.number,
                source_line_id=str(x.pk),
            )
            for x in lines
        ],
        user=user,
    )
    for x in lines:
        po_line = PurchaseOrderLine.objects.get(pk=x.po_line_id)
        po_line.qty_received = max(po_line.qty_received - x.stock_qty, ZERO)
        po_line.save(user=user)
    _set_po_status(po, user)
    po_services._event(po, f"Receipt {receipt.number} cancelled", user)
