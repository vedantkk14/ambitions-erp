"""D2: final quality check — checklist, accept/rework/scrap split, FG receipt."""

from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.core.auth import has_permission
from apps.core.exceptions import DomainError
from apps.core.services import audit, next_number

from ..integrations import inventory
from ..models import JobCard, Operator, QCChecklistParameter, QCInspection, QCResult
from ..selectors import pending_qc_qty
from .common import lock, positive, save
from .completion import maybe_complete_work_order
from .output import non_negative, require_reason, require_reason_code
from .requests import emit_status_changed


@transaction.atomic
def create_qc_inspection(wo, qty, *, user, version=None):
    row = lock(wo, version)
    quantity = positive(qty, "qty")
    pending = pending_qc_qty(row)
    if quantity > pending:
        raise ValidationError({"qty": f"Only {pending} base units are pending final QC."})
    scope = Q(pk__in=[])
    if row.item.item_type_id:
        scope |= Q(item_type_id=row.item.item_type_id)
    if row.item.material_type_id:
        scope |= Q(material_type_id=row.item.material_type_id)
    parameters = QCChecklistParameter.objects.active().filter(scope).order_by("sequence", "pk")
    inspection = QCInspection(
        number=next_number("QC"), work_order=row, qty_base=quantity, inspector=user
    )
    save(inspection, user)
    for parameter in parameters:
        QCResult.objects.create(
            inspection=inspection, parameter=parameter, created_by=user, updated_by=user
        )
    audit("production.qc_inspection_created", actor=user, target=inspection)
    return inspection


def _last_operation_operators(wo):
    last_sequence = max((op.sequence for op in wo.operations.all()), default=None)
    operator_ids = set()
    for card in JobCard.objects.filter(
        work_order=wo, operation__sequence=last_sequence, is_rework=False
    ):
        operator_ids.update(card.operators.values_list("pk", flat=True))
    return operator_ids


@transaction.atomic
def complete_qc_inspection(
    inspection,
    results,
    *,
    accepted=0,
    rework=0,
    scrap=0,
    rework_operation=None,
    scrap_reason=None,
    override_reason="",
    location=None,
    user,
    version=None,
):
    row = lock(inspection, version)
    if row.status != QCInspection.Status.DRAFT:
        raise DomainError(f"Cannot complete a {row.status} inspection.", code="invalid_transition")
    wo = lock(row.work_order)
    accepted_q = non_negative(accepted, "accepted")
    rework_q = non_negative(rework, "rework")
    scrap_q = non_negative(scrap, "scrap")
    if accepted_q + rework_q + scrap_q != row.qty_base:
        raise ValidationError(
            {"accepted": "accepted + rework + scrap must equal the inspected quantity."}
        )

    result_rows = {
        result_row.pk: result_row
        for result_row in row.results.select_for_update().select_related("parameter")
    }
    submitted = set()
    for entry in results:
        if entry["result_id"] in submitted:
            raise ValidationError({"results": "Submit each checklist result once."})
        submitted.add(entry["result_id"])
        result_row = result_rows.get(entry["result_id"])
        if result_row is None:
            raise ValidationError({"results": "Unknown checklist result."})
        result_row.value = entry.get("value", "")
        result_row.passed = bool(entry["passed"])
        save(result_row, user)
    if any(result.parameter.mandatory and result.passed is None for result in result_rows.values()):
        raise ValidationError({"results": "Complete every mandatory checklist result."})
    failed_mandatory = any(
        result.parameter.mandatory and result.passed is False for result in result_rows.values()
    )
    if failed_mandatory and accepted_q > 0:
        if not has_permission(user, "qc.override"):
            raise DomainError(
                "A mandatory parameter failed; accepted quantity must be zero.",
                code="qc_mandatory_failed",
            )
        require_reason(override_reason, "override_reason")
        row.override_reason = override_reason

    if getattr(settings, "PRODUCTION_QC_SEPARATION", True):
        operator = Operator.objects.filter(user=user).first()
        if operator and operator.pk in _last_operation_operators(wo):
            raise DomainError(
                "The inspector cannot be an operator of this work order's last job card.",
                code="qc_separation",
            )

    row.accepted_base, row.rework_base, row.scrap_base = accepted_q, rework_q, scrap_q
    row.at = timezone.now()
    row.status = QCInspection.Status.COMPLETED
    save(row, user)

    if accepted_q > 0:
        batch_seq = QCInspection.objects.filter(
            work_order=wo, status=QCInspection.Status.COMPLETED, accepted_base__gt=0
        ).count()
        inventory.receive_finished_goods(
            item_id=wo.item_id,
            qty_base=accepted_q,
            location=location,
            batch_number=f"{wo.number}-{batch_seq}",
            production_ref=wo.number,
            user=user,
        )
        wo.qty_accepted_base += accepted_q
        save(wo, user)
        request = lock(wo.production_request)
        request.qty_accepted_base += accepted_q
        save(request, user)
        emit_status_changed(request)
        maybe_complete_work_order(wo, user=user)
    if rework_q > 0:
        if rework_operation is None or rework_operation.work_order_id != wo.pk:
            raise ValidationError(
                {"rework_operation": "Choose an operation belonging to this work order."}
            )
        JobCard(
            number=next_number("JC"),
            work_order=wo,
            operation=rework_operation,
            planned_qty_base=rework_q,
            machine=rework_operation.planned_machine,
            is_rework=True,
            status=JobCard.Status.READY,
            hold_reason="QC rework",
        ).save(user=user)
    if scrap_q > 0:
        require_reason_code(scrap_reason, "SCRAP", "scrap_reason")
        inventory.record_scrap(
            item_id=wo.item_id,
            qty_base=scrap_q,
            from_location=location,
            user=user,
            reason=scrap_reason.name,
        )

    audit(
        "production.qc_completed",
        actor=user,
        target=row,
        metadata={"accepted": str(accepted_q), "rework": str(rework_q), "scrap": str(scrap_q)},
    )
    return row
