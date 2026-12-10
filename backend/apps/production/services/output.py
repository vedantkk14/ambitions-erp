"""D1: output/rejection recording, rejection disposition and output corrections."""

from decimal import Decimal

from django.conf import settings
from django.db import transaction
from django.db.models import Sum
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.core.exceptions import DomainError
from apps.core.services import audit, next_number

from ..integrations import inventory
from ..models import JobCard, ProductionOutput
from ..selectors import pending_qc_qty
from . import materials
from .common import lock, positive, save


def require_reason(reason, field="reason"):
    if not (reason or "").strip():
        raise ValidationError({field: "A reason is required."})


def non_negative(value, field):
    try:
        result = Decimal(str(value))
    except Exception as exc:  # noqa: BLE001 - surfaced as a field error below
        raise ValidationError({field: "Enter a decimal quantity."}) from exc
    if not result.is_finite() or result < 0:
        raise ValidationError({field: "Must be zero or more."})
    return result


def require_reason_code(reason_code, category, field):
    if reason_code is None:
        raise ValidationError({field: "A reason is required."})
    if reason_code.category != category:
        raise ValidationError({field: f"Use a {category} reason."})


def _cumulative(work_order, sequence):
    agg = ProductionOutput.objects.filter(
        job_card__work_order=work_order, job_card__operation__sequence=sequence
    ).aggregate(g=Sum("good_base"), r=Sum("rejected_base"), s=Sum("scrap_base"))
    good = agg["g"] or Decimal(0)
    return good, good + (agg["r"] or Decimal(0)) + (agg["s"] or Decimal(0))


@transaction.atomic
def record_output(
    job_card,
    *,
    good=0,
    rejected=0,
    scrap=0,
    shift=None,
    rejected_reason=None,
    scrap_reason=None,
    note="",
    user,
    version=None,
):
    row = lock(job_card, version)
    if row.status not in {"RUNNING", "PAUSED"}:
        raise DomainError(
            f"Cannot record output on a {row.status} job card.", code="invalid_transition"
        )
    wo = lock(row.work_order)
    good_q = non_negative(good, "good")
    rejected_q = non_negative(rejected, "rejected")
    scrap_q = non_negative(scrap, "scrap")
    total = good_q + rejected_q + scrap_q
    if total <= 0:
        raise ValidationError({"good": "Record at least one unit of output."})
    if rejected_q > 0:
        require_reason_code(rejected_reason, "REJECTION", "rejected_reason")
    if scrap_q > 0:
        require_reason_code(scrap_reason, "SCRAP", "scrap_reason")

    sequence = row.operation.sequence
    operations = list(wo.operations.order_by("sequence"))
    if sequence == operations[0].sequence:
        overrun = Decimal(str(getattr(settings, "PRODUCTION_OVERRUN_PCT", 2))) / 100
        limit = wo.qty_base * (1 + overrun)
    else:
        previous_sequence = max(op.sequence for op in operations if op.sequence < sequence)
        limit, _ = _cumulative(wo, previous_sequence)
    _, already_recorded = _cumulative(wo, sequence)
    if already_recorded + total > limit:
        raise DomainError(
            "This exceeds the flow limit for this operation.",
            code="flow_limit_exceeded",
            details={"limit_base": str(limit), "already_recorded_base": str(already_recorded)},
        )

    output = ProductionOutput(
        job_card=row,
        shift=shift,
        good_base=good_q,
        rejected_base=rejected_q,
        scrap_base=scrap_q,
        rejected_reason=rejected_reason,
        scrap_reason=scrap_reason,
        note=note,
        at=timezone.now(),
    )
    save(output, user)
    materials.backflush_consume(wo, sequence, total, user=user)
    wo.qty_good_base += good_q
    wo.qty_rejected_base += rejected_q
    wo.qty_scrap_base += scrap_q
    save(wo, user)
    audit(
        "production.output_recorded",
        actor=user,
        target=output,
        metadata={"good": str(good_q), "rejected": str(rejected_q), "scrap": str(scrap_q)},
    )
    return output


@transaction.atomic
def dispose_rejection(
    output, qty, action, *, reason, rework_operation=None, location=None, user, version=None
):
    require_reason(reason)
    row = lock(output, version)
    if row.is_correction:
        raise DomainError("Cannot disposition a correction entry.", code="invalid_operation")
    quantity = positive(qty, "qty")
    remaining = row.rejected_base - row.rejected_disposed_base
    if quantity > remaining:
        raise ValidationError({"qty": f"Only {remaining} base units are awaiting disposition."})
    wo = lock(row.job_card.work_order)
    if action == "REWORK":
        if rework_operation is None or rework_operation.work_order_id != wo.pk:
            raise ValidationError(
                {"rework_operation": "Choose an operation belonging to this work order."}
            )
        JobCard(
            number=next_number("JC"),
            work_order=wo,
            operation=rework_operation,
            planned_qty_base=quantity,
            machine=rework_operation.planned_machine,
            is_rework=True,
            rework_of=row.job_card,
            status=JobCard.Status.READY,
            hold_reason=reason,
        ).save(user=user)
    elif action == "SCRAP":
        inventory.record_scrap(
            item_id=wo.item_id, qty_base=quantity, from_location=location, user=user, reason=reason
        )
    else:
        raise ValidationError({"action": "Use REWORK or SCRAP."})
    row.rejected_disposed_base += quantity
    save(row, user)
    audit(
        "production.rejection_dispositioned",
        actor=user,
        target=row,
        metadata={"action": action, "qty_base": str(quantity)},
    )
    return row


@transaction.atomic
def correct_output(output, *, reason, user, version=None):
    require_reason(reason)
    row = lock(output, version)
    if row.is_correction:
        raise DomainError("Cannot correct a correction entry.", code="invalid_operation")
    if ProductionOutput.objects.filter(corrects=row).exists():
        raise DomainError("This entry was already corrected.", code="already_corrected")
    if row.rejected_disposed_base > 0:
        raise DomainError(
            "Rejected quantity was already dispositioned; cannot correct.",
            code="disposition_exists",
        )
    wo = lock(row.job_card.work_order)
    sequence = row.job_card.operation.sequence
    last_sequence = max(op.sequence for op in wo.operations.all())
    if sequence == last_sequence and row.good_base > 0 and row.good_base > pending_qc_qty(wo):
        raise DomainError(
            "Good output already sent to final QC; cannot correct.", code="qc_in_progress"
        )
    next_sequence = wo.operations.filter(sequence__gt=sequence).order_by("sequence").first()
    if next_sequence and row.good_base > 0:
        current_good, _ = _cumulative(wo, sequence)
        _, downstream_total = _cumulative(wo, next_sequence.sequence)
        if downstream_total > current_good - row.good_base:
            raise DomainError(
                "Downstream output already used this good quantity; correct that output first.",
                code="downstream_output_exists",
            )
    correction = ProductionOutput(
        job_card=row.job_card,
        shift=row.shift,
        good_base=-row.good_base,
        rejected_base=-row.rejected_base,
        scrap_base=-row.scrap_base,
        rejected_reason=row.rejected_reason,
        scrap_reason=row.scrap_reason,
        note=reason,
        is_correction=True,
        corrects=row,
        at=timezone.now(),
    )
    save(correction, user)
    total = row.good_base + row.rejected_base + row.scrap_base
    if total:
        materials.backflush_consume(wo, sequence, -total, user=user)
    wo.qty_good_base -= row.good_base
    wo.qty_rejected_base -= row.rejected_base
    wo.qty_scrap_base -= row.scrap_base
    save(wo, user)
    audit("production.output_corrected", actor=user, target=row, metadata={"reason": reason})
    return correction
