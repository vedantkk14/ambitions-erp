"""Material requests: single-level explosion, reserve/shortage/PR, issue, return, WIP."""

from decimal import ROUND_HALF_UP, Decimal

from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.core.auth import has_permission
from apps.core.exceptions import DomainError
from apps.core.services import audit, next_number

from ..integrations import inventory, purchase
from ..models import MaterialIssue, MaterialRequest, MaterialRequestLine, MaterialReturn
from .bom import explode_bom
from .common import lock, positive, save

REF_TYPE = "MR"


def require_reason(reason, field="reason"):
    if not (reason or "").strip():
        raise ValidationError({field: "A reason is required."})


def line_status(line):
    if line.reserved_base >= line.required_base:
        return MaterialRequestLine.Status.RESERVED
    if line.reserved_base > 0:
        return MaterialRequestLine.Status.PARTIAL
    if line.shortage_base > 0:
        return MaterialRequestLine.Status.SHORT
    return MaterialRequestLine.Status.PENDING


def recompute_mr_status(mr, *, user):
    if mr.status in {"CANCELLED", "CLOSED"}:
        return mr
    lines = list(mr.lines.all())
    fully_reserved = all(line.reserved_base >= line.required_base for line in lines)
    any_reserved = any(line.reserved_base > 0 for line in lines)
    fully_issued = fully_reserved and all(line.issued_base >= line.required_base for line in lines)
    any_issued = any(line.issued_base > 0 for line in lines)
    if fully_issued:
        status = MaterialRequest.Status.ISSUED
    elif any_issued:
        status = MaterialRequest.Status.PARTIALLY_ISSUED
    elif fully_reserved:
        status = MaterialRequest.Status.RESERVED
    elif any_reserved:
        status = MaterialRequest.Status.PARTIALLY_RESERVED
    else:
        status = MaterialRequest.Status.SUBMITTED
    if status != mr.status:
        mr.status = status
        mr.save(user=user)
    return mr


@transaction.atomic
def create_material_request(work_order, *, user):
    existing = MaterialRequest.objects.filter(work_order=work_order).first()
    if existing:
        return existing
    requirements = explode_bom(
        work_order.item_id,
        work_order.qty_base,
        work_order.item.base_uom_id,
        bom_id=work_order.bom_id,
        multi_level=False,
    )
    mr = MaterialRequest(
        number=next_number("MR"), work_order=work_order, status=MaterialRequest.Status.SUBMITTED
    )
    save(mr, user)
    for requirement in requirements:
        line = MaterialRequestLine(
            material_request=mr,
            operation_sequence=requirement.operation_sequence,
            item_id=requirement.item_id,
            uom_id=requirement.uom_id,
            required_base=requirement.qty_base,
            status=MaterialRequestLine.Status.PENDING,
        )
        save(line, user)
    audit("production.material_request_created", actor=user, target=mr)
    return mr


@transaction.atomic
def check_and_reserve(mr, *, user):
    row = lock(mr)
    if row.status in {"CANCELLED", "CLOSED"}:
        raise DomainError("This material request is closed.", code="invalid_transition")
    for line in row.lines.select_for_update().order_by("pk"):
        remaining = line.required_base - line.reserved_base
        if remaining > 0:
            available = inventory.get_available(item_id=line.item_id)
            take = min(available, remaining)
            if take > 0:
                reservation = inventory.reserve(
                    item_id=line.item_id,
                    qty_base=take,
                    ref_type=REF_TYPE,
                    ref_id=row.pk,
                    ref_line_id=line.pk,
                    user=user,
                )
                granted = Decimal(str(reservation["qty_base"]))
                line.reserved_base += granted
                line.reservation_refs = [
                    *line.reservation_refs,
                    {"ref": reservation["ref"], "item_id": line.item_id, "qty_base": str(granted)},
                ]
        line.shortage_base = max(line.required_base - line.reserved_base, Decimal(0))
        already_requested = Decimal(0)
        open_pr = purchase.open_requisition_for(
            ref_type=REF_TYPE, ref_id=row.pk, ref_line_id=line.pk
        )
        if open_pr:
            already_requested = Decimal(str(open_pr["qty_base"]))
        if line.shortage_base <= 0:
            if open_pr:
                purchase.close_requisition_for(
                    ref_type=REF_TYPE, ref_id=row.pk, ref_line_id=line.pk
                )
                line.purchase_ref = ""
        elif line.shortage_base > already_requested:
            delta = line.shortage_base - already_requested
            result = purchase.create_purchase_requisition(
                item_id=line.item_id,
                qty_base=delta,
                required_by=row.work_order.production_request.required_by,
                ref_type=REF_TYPE,
                ref_id=row.pk,
                ref_line_id=line.pk,
                user=user,
            )
            line.purchase_ref = result["ref"]
        line.status = line_status(line)
        save(line, user)
    recompute_mr_status(row, user=user)
    audit("production.material_request_checked", actor=user, target=row)
    return row


def release_unused_reservations(mr, *, user):
    """Release reserved-but-not-issued quantity on every line, back to inventory."""
    row = lock(mr)
    refs = []
    for line in row.lines.select_for_update().order_by("pk"):
        unused = line.reserved_base - line.issued_base
        if unused > 0 and line.reservation_refs:
            prior_issued = line.issued_base
            retained = []
            for entry in line.reservation_refs:
                reserved = Decimal(str(entry["qty_base"]))
                issued = Decimal(str(entry.get("issued_base", min(prior_issued, reserved))))
                prior_issued = max(prior_issued - issued, Decimal(0))
                free = reserved - issued
                if free > 0:
                    refs.append({**entry, "qty_base": str(free)})
                if issued > 0:
                    retained.append({**entry, "qty_base": str(issued), "issued_base": str(issued)})
            line.reserved_base -= unused
            line.reservation_refs = retained
            save(line, user)
    if refs:
        inventory.release_reservations(
            work_order_id=row.work_order_id, reservation_refs=refs, user=user
        )
    return row


@transaction.atomic
def cancel_material_request(mr, *, user):
    row = lock(mr)
    if row.status in {"CANCELLED", "CLOSED"}:
        return row
    release_unused_reservations(row, user=user)
    row.status = MaterialRequest.Status.CANCELLED
    row.save(user=user)
    audit("production.material_request_cancelled", actor=user, target=row)
    return row


@transaction.atomic
def issue_material(mr_line, qty, *, location=None, reason="", user, version=None):
    line = lock(mr_line, version)
    quantity = positive(qty, "qty")
    lock(line.material_request)
    available = line.reserved_base - line.issued_base
    tolerance = Decimal(str(getattr(settings, "PRODUCTION_OVER_ISSUE_TOLERANCE_PCT", 5))) / 100
    if quantity > available:
        if not has_permission(user, "material.over_issue"):
            raise DomainError(
                f"Only {available} base units are reserved for issue.",
                code="insufficient_reservation",
                details={"available_base": str(available)},
            )
        require_reason(reason)
        ceiling = line.required_base * (1 + tolerance)
        if line.issued_base + quantity > ceiling:
            raise DomainError(
                "Issuing this quantity exceeds the over-issue tolerance.",
                code="over_issue_tolerance",
                details={"ceiling_base": str(ceiling)},
            )
    remaining_qty = quantity
    prior_issued = line.issued_base
    references = []
    for reference in line.reservation_refs:
        entry = dict(reference)
        reserved = Decimal(str(entry["qty_base"]))
        issued = Decimal(str(entry.get("issued_base", min(prior_issued, reserved))))
        prior_issued = max(prior_issued - issued, Decimal(0))
        take = min(max(reserved - issued, Decimal(0)), remaining_qty)
        if take > 0:
            inventory.issue_material(
                item_id=line.item_id,
                qty_base=take,
                from_location=location,
                reservation_ref=entry["ref"],
                user=user,
            )
            remaining_qty -= take
        entry["issued_base"] = str(issued + take)
        references.append(entry)
    if remaining_qty > 0:
        # Over-issue, within tolerance: real inventory only ever issues from a reservation, so
        # reserve the extra first (fails for real if the stock doesn't physically exist), then
        # issue it straight away.
        topup = inventory.reserve(
            item_id=line.item_id,
            qty_base=remaining_qty,
            ref_type=REF_TYPE,
            ref_id=line.material_request_id,
            ref_line_id=line.pk,
            user=user,
        )
        inventory.issue_material(
            item_id=line.item_id,
            qty_base=remaining_qty,
            from_location=location,
            reservation_ref=topup["ref"],
            user=user,
        )
        references.append(
            {
                "ref": topup["ref"],
                "qty_base": str(remaining_qty),
                "issued_base": str(remaining_qty),
            }
        )
    line.reservation_refs = references
    line.issued_base += quantity
    line.status = line_status(line)
    save(line, user)
    MaterialIssue.objects.create(
        mr_line=line,
        qty_base=quantity,
        location=location,
        reason=reason,
        at=timezone.now(),
        created_by=user,
        updated_by=user,
    )
    recompute_mr_status(line.material_request, user=user)
    audit(
        "production.material_issued", actor=user, target=line, metadata={"qty_base": str(quantity)}
    )
    return line


@transaction.atomic
def return_material(mr_line, qty, *, location, reason, user, version=None):
    require_reason(reason)
    line = lock(mr_line, version)
    quantity = positive(qty, "qty")
    available = line.issued_base - line.consumed_base - line.returned_base
    if quantity > available:
        raise ValidationError({"qty": f"Only {available} base units can be returned."})
    inventory.return_material(
        item_id=line.item_id,
        qty_base=quantity,
        to_location=location,
        user=user,
        reason=reason,
        ref_type=REF_TYPE,
        ref_id=line.material_request_id,
        ref_line_id=line.pk,
    )
    line.returned_base += quantity
    save(line, user)
    MaterialReturn.objects.create(
        mr_line=line,
        qty_base=quantity,
        location=location,
        reason=reason,
        at=timezone.now(),
        created_by=user,
        updated_by=user,
    )
    recompute_mr_status(line.material_request, user=user)
    audit(
        "production.material_returned",
        actor=user,
        target=line,
        metadata={"qty_base": str(quantity)},
    )
    return line


@transaction.atomic
def backflush_consume(work_order, operation_sequence, qty_base, *, user):
    """Standard consumption for `qty_base` units of good+rejected+scrap output at an operation.

    `qty_base` may be negative to reverse a corrected output entry.
    """
    if qty_base == 0:
        return
    mr = MaterialRequest.objects.filter(work_order=work_order).select_for_update().first()
    if mr is None:
        return
    # A line with no operation_sequence isn't tied to a particular operation; treat it as
    # needed by the first one, matching the convention `_first_operation_fully_short_free`
    # already uses when deciding release-short eligibility.
    first_sequence = (
        work_order.operations.order_by("sequence").values_list("sequence", flat=True).first()
    )
    condition = Q(operation_sequence=operation_sequence)
    if operation_sequence == first_sequence:
        condition |= Q(operation_sequence__isnull=True)
    for line in mr.lines.select_for_update().filter(condition):
        per_unit = line.required_base / work_order.qty_base
        consume = (per_unit * qty_base).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)
        line.consumed_base += consume
        save(line, user)
    recompute_mr_status(mr, user=user)


def wip_base(line):
    return line.issued_base - line.consumed_base - line.returned_base
