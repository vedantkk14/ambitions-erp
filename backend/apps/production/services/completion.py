"""D3: work-order/request completion, close and basic costing."""

from decimal import ROUND_HALF_UP, Decimal

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.core.exceptions import DomainError
from apps.core.services import audit

from ..models import JobCardTimeLog, MaterialRequest
from ..selectors import pending_qc_qty
from .common import lock, save, transition
from .execution import require_reason
from .requests import emit_status_changed
from .workflow import REQUEST_TRANSITIONS, WORK_ORDER_TRANSITIONS


def _rollup_request(request, *, user):
    row = lock(request)
    if row.status in {"COMPLETED", "CANCELLED", "SHORT_CLOSED"}:
        return row
    if row.qty_accepted_base >= row.qty_base:
        result = transition(
            row, "COMPLETED", REQUEST_TRANSITIONS, user=user, reason="Accepted quantity reached."
        )
        emit_status_changed(result)
        return result
    return row


def maybe_complete_work_order(wo, *, user, reason="Accepted quantity reached."):
    if wo.status in {"COMPLETED", "CLOSED", "CANCELLED"}:
        return wo
    if wo.qty_accepted_base >= wo.qty_base:
        transition(wo, "COMPLETED", WORK_ORDER_TRANSITIONS, user=user, reason=reason)
        _rollup_request(wo.production_request, user=user)
    return wo


@transaction.atomic
def short_close_work_order(wo, *, reason, user, version=None):
    require_reason(reason)
    row = lock(wo, version)
    if row.job_cards.filter(status="RUNNING").exists():
        raise DomainError(
            "Cannot short-close while a job card is running.", code="job_card_running"
        )
    if row.status not in {"IN_PROGRESS", "ON_HOLD"}:
        raise DomainError(
            f"Cannot short-close a {row.status} work order.", code="invalid_transition"
        )
    shortfall = row.qty_base - row.qty_accepted_base
    row = transition(row, "COMPLETED", WORK_ORDER_TRANSITIONS, user=user, reason=reason)
    row.close_reason = reason
    save(row, user)
    request = lock(row.production_request)
    if shortfall > 0:
        request.qty_planned_base = max(request.qty_planned_base - shortfall, Decimal(0))
        save(request, user)
    _rollup_request(request, user=user)
    audit("production.work_order_short_closed", actor=user, target=row, metadata={"reason": reason})
    return row


def material_variance(mr_line, wo):
    """consumed - standard for the quantity actually produced (never floats)."""
    if wo.qty_base == 0:
        return Decimal(0)
    produced = wo.qty_good_base + wo.qty_rejected_base + wo.qty_scrap_base
    standard_for_produced = mr_line.required_base * produced / wo.qty_base
    return mr_line.consumed_base - standard_for_produced


def work_order_cost(wo):
    """Material + labour/machine cost. Caller must check the `production.cost` permission."""
    mr = MaterialRequest.objects.filter(work_order=wo).first()
    material_cost = Decimal(0)
    if mr is not None:
        for line in mr.lines.select_related("item"):
            material_cost += (line.consumed_base * line.item.unit_cost).quantize(
                Decimal("0.01"), rounding=ROUND_HALF_UP
            )
    rate = Decimal(str(getattr(settings, "PRODUCTION_LABOUR_RATE_PER_HOUR", 0)))
    seconds = Decimal(0)
    for log in JobCardTimeLog.objects.filter(job_card__work_order=wo):
        ended = log.ended_at or timezone.now()
        seconds += Decimal(str((ended - log.started_at).total_seconds()))
    labour_cost = (seconds / Decimal(3600) * rate).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    return {
        "material_cost": material_cost,
        "labour_cost": labour_cost,
        "total_cost": material_cost + labour_cost,
    }


@transaction.atomic
def close_work_order(wo, *, user, version=None, return_location=None):
    row = lock(wo, version)
    if row.status != "COMPLETED":
        raise DomainError("Only a COMPLETED work order can be closed.", code="invalid_transition")
    if pending_qc_qty(row) > 0:
        raise DomainError("Quality inspection is still pending.", code="qc_pending")
    if row.job_cards.filter(
        is_rework=True, status__in=["PENDING", "READY", "RUNNING", "PAUSED"]
    ).exists():
        raise DomainError("Rework is still open.", code="rework_pending")
    mr = MaterialRequest.objects.filter(work_order=row).select_for_update().first()
    if mr is not None and mr.status not in {"CANCELLED", "CLOSED"}:
        from .materials import release_unused_reservations, return_material, wip_base

        release_unused_reservations(mr, user=user)
        if return_location is not None:
            for line in mr.lines.select_for_update():
                wip = wip_base(line)
                if wip > 0:
                    return_material(
                        line, wip, location=return_location, reason="Work order closed", user=user
                    )
        mr.status = "CLOSED"
        mr.save(user=user)
    return transition(row, "CLOSED", WORK_ORDER_TRANSITIONS, user=user)
