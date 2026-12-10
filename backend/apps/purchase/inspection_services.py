"""Material inspection: every write goes through here. See CONTRACT.md.

Quantities are in the receipt line's purchase unit. Nothing here moves stock; rejected goods
become a draft purchase return and are owed by the supplier again.
"""

from decimal import ROUND_HALF_UP, Decimal

from django.db import transaction
from django.utils import timezone

from apps.core.auth import has_permission
from apps.core.exceptions import DomainError, VersionConflict
from apps.core.services import next_number

from . import receipt_services
from .models import (
    Inspection,
    InspectionEvent,
    InspectionLine,
    InspectionParameter,
    MaterialReceipt,
    PurchaseOrder,
    PurchaseOrderLine,
    PurchaseReturn,
)

ZERO = Decimal(0)
INSPECT, INSPECT_OWN = "qc.inspect", "qc.inspect_own"
Status = Inspection.Status
Result = Inspection.Result
Progress = MaterialReceipt.Inspection


def _error(message, code, status_code=400, details=None):
    return DomainError(message, code=code, status_code=status_code, details=details)


def _event(inspection, action, user, note=""):
    InspectionEvent.objects.create(
        inspection=inspection, action=action[:160], note=note[:500], by=user
    )


def inspector_block(receipt, user) -> str:
    """Why `user` may not inspect this receipt, or an empty string."""
    if not has_permission(user, INSPECT):
        return "You cannot inspect material."
    if user.pk == receipt.received_by_id and not has_permission(user, INSPECT_OWN):
        return "You received these goods; someone else must inspect them."
    return ""


def _check_inspector(receipt, user):
    blocked = inspector_block(receipt, user)
    if blocked:
        raise _error(blocked, "inspection_not_allowed", 403)


def _locked(number, version) -> Inspection:
    inspection = Inspection.objects.select_for_update().filter(number=number).first()
    if inspection is None:
        raise _error("Unknown inspection.", "not_found", 404)
    if inspection.version != version:
        raise VersionConflict(inspection.version)
    return inspection


def lines_of(inspection) -> list[InspectionLine]:
    return list(
        inspection.lines.filter(is_active=True)
        .select_related("receipt_line", "receipt_line__item", "receipt_line__po_line")
        .order_by("id")
    )


def parameters_for(item):
    if not item.material_type_id:
        return InspectionParameter.objects.none()
    return InspectionParameter.objects.filter(
        material_type_id=item.material_type_id, is_active=True
    ).order_by("sort_order", "name")


@transaction.atomic
def start_inspection(receipt_number, *, user) -> Inspection:
    """The receipt's inspection, created on first call. The receipt can no longer be cancelled."""
    receipt = MaterialReceipt.objects.select_for_update().filter(number=receipt_number).first()
    if receipt is None:
        raise _error("Unknown receipt.", "not_found", 404)
    found = Inspection.objects.filter(receipt=receipt).first()
    if found:
        return found
    if receipt.status != MaterialReceipt.Status.POSTED:
        raise _error("Only a posted receipt can be inspected.", "invalid_status", 409)
    _check_inspector(receipt, user)
    inspection = Inspection(number=next_number("QI"), receipt=receipt, inspector=user)
    inspection.save(user=user)
    for line in receipt_services.lines_of(receipt):
        InspectionLine(inspection=inspection, receipt_line=line).save(user=user)
    receipt.inspection_status = Progress.IN_PROGRESS
    receipt.save(user=user)
    _event(inspection, "Started", user, receipt.number)
    return inspection


def _measure(item, values) -> list[dict]:
    """`values`: `{parameter, value}`; returns each with its limits and pass/fail."""
    known = {p.pk: p for p in parameters_for(item)}
    results = []
    for row in values:
        parameter = known.get(row["parameter"])
        if parameter is None:
            raise _error(f"{item.code}: that check does not apply.", "unknown_parameter")
        if row.get("value") is None:
            continue
        value = Decimal(str(row["value"]))
        low, high = parameter.min_value, parameter.max_value
        passed = (low is None or value >= low) and (high is None or value <= high)
        results.append(
            {
                "parameter": parameter.pk,
                "name": parameter.name,
                "unit": parameter.unit,
                "min": None if low is None else float(low),
                "max": None if high is None else float(high),
                "value": float(value),
                "passed": passed,
            }
        )
    return results


@transaction.atomic
def update_inspection(number, rows, *, version, user) -> Inspection:
    """`rows`: `{id}` plus any of qty_accepted/rejected/hold, mtc_attached, reason, results."""
    inspection = _locked(number, version)
    if inspection.status != Status.DRAFT:
        raise _error("A completed inspection cannot be edited.", "invalid_status", 409)
    _check_inspector(inspection.receipt, user)
    by_id = {x.pk: x for x in lines_of(inspection)}
    for row in rows:
        line = by_id.get(row["id"])
        if line is None:
            raise _error("That line is not on this inspection.", "unknown_line")
        for key in ("qty_accepted", "qty_rejected", "qty_hold"):
            if key in row:
                value = Decimal(str(row[key]))
                if value < 0:
                    raise _error("Quantities cannot be negative.", "invalid_quantity")
                setattr(line, key, value)
        if "mtc_attached" in row:
            line.mtc_attached = row["mtc_attached"]
        if "reason" in row:
            line.reason = row["reason"].strip()[:255]
        if "results" in row:
            line.results = _measure(line.receipt_line.item, row["results"])
        line.save(user=user)
    inspection.inspector = user
    inspection.save(user=user)
    return inspection


def _result(lines) -> str:
    if all(x.qty_accepted == x.receipt_line.qty for x in lines):
        return Result.PASS
    if all(x.qty_rejected == x.receipt_line.qty for x in lines):
        return Result.FAIL
    return Result.PARTIAL


def _reject(inspection, line, qty, reason, user):
    """Owe the quantity to the order again and open a return to the supplier."""
    po_line = PurchaseOrderLine.objects.select_for_update().get(pk=line.receipt_line.po_line_id)
    stock_qty = (qty * po_line.conversion).quantize(Decimal("0.001"), rounding=ROUND_HALF_UP)
    po_line.qty_rejected += stock_qty
    po_line.save(user=user)
    made = PurchaseReturn(
        number=next_number("PRT"),
        supplier=inspection.receipt.supplier,
        po_line=po_line,
        inspection_line=line,
        qty=qty,
        purchase_uom=line.receipt_line.purchase_uom,
        stock_qty=stock_qty,
        reason=reason,
    )
    made.save(user=user)
    _event(inspection, f"Return {made.number} drafted", user, reason)


def _settle(inspection, lines, user):
    """After quantities change: result, receipt progress and the order's status."""
    inspection.result = _result(lines)
    inspection.save(user=user)
    receipt = inspection.receipt
    holding = any(x.qty_hold > 0 for x in lines)
    receipt.inspection_status = Progress.IN_PROGRESS if holding else Progress.DONE
    receipt.save(user=user)
    po = PurchaseOrder.objects.select_for_update().get(pk=receipt.po_id)
    # A short-closed order, or one waiting for re-approval, keeps its status.
    if po.status in (*PurchaseOrder.ON_ORDER, PurchaseOrder.Status.RECEIVED):
        receipt_services._set_po_status(po, user)


@transaction.atomic
def complete_inspection(number, *, version, user) -> Inspection:
    inspection = _locked(number, version)
    if inspection.status != Status.DRAFT:
        raise _error(f"{inspection.number} is already completed.", "invalid_status", 409)
    _check_inspector(inspection.receipt, user)
    lines = lines_of(inspection)
    for line in lines:
        code, received = line.receipt_line.item.code, line.receipt_line.qty
        total = line.qty_accepted + line.qty_rejected + line.qty_hold
        if total != received:
            raise _error(
                f"{code}: accepted + rejected + hold is {total:f}, but {received:f} was received.",
                "qty_mismatch",
                details={"line": line.pk},
            )
        if (line.qty_rejected or line.qty_hold) and len(line.reason) < 5:
            raise _error(f"{code}: say why it is rejected or held.", "reason_required")
    inspection.status = Status.COMPLETED
    inspection.inspector, inspection.inspected_at = user, timezone.now()
    for line in lines:
        if line.qty_rejected > 0:
            _reject(inspection, line, line.qty_rejected, line.reason, user)
    _settle(inspection, lines, user)
    _event(inspection, f"Completed: {inspection.get_result_display()}", user)
    return inspection


@transaction.atomic
def resolve_hold(number, rows, *, version, user) -> Inspection:
    """Re-inspect held goods. `rows`: `{id, qty_accepted, qty_rejected, reason}`."""
    inspection = _locked(number, version)
    if inspection.status != Status.COMPLETED:
        raise _error("Complete the inspection first.", "invalid_status", 409)
    _check_inspector(inspection.receipt, user)
    by_id = {x.pk: x for x in lines_of(inspection)}
    decided = ZERO
    for row in rows:
        line = by_id.get(row["id"])
        if line is None:
            raise _error("That line is not on this inspection.", "unknown_line")
        accept = Decimal(str(row.get("qty_accepted") or 0))
        reject = Decimal(str(row.get("qty_rejected") or 0))
        code = line.receipt_line.item.code
        if accept < 0 or reject < 0:
            raise _error("Quantities cannot be negative.", "invalid_quantity")
        if accept + reject > line.qty_hold:
            raise _error(f"{code}: only {line.qty_hold:f} is on hold.", "qty_mismatch")
        if not accept + reject:
            continue
        reason = (row.get("reason") or "").strip()
        if reject and len(reason) < 5:
            raise _error(f"{code}: say why it is rejected.", "reason_required")
        line.qty_hold -= accept + reject
        line.qty_accepted += accept
        line.qty_rejected += reject
        line.reason = reason[:255] or line.reason
        line.save(user=user)
        if reject:
            _reject(inspection, line, reject, reason[:255], user)
        decided += accept + reject
    if not decided:
        raise _error("Enter how much of the held quantity to accept or reject.", "no_change")
    inspection.inspector, inspection.inspected_at = user, timezone.now()
    _settle(inspection, list(by_id.values()), user)
    _event(inspection, "Held quantity re-inspected", user)
    return inspection
