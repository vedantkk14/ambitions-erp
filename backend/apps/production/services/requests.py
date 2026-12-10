"""Production demand, source-line idempotency and engineering snapshots."""

from datetime import date, datetime

from django.db import transaction
from rest_framework.exceptions import ValidationError

from apps.core.exceptions import DomainError
from apps.core.services import audit, next_number

from ..contracts import ProductionRequestResult, ProductionStatus
from ..integrations import catalog
from ..models import BOM, DemandSourceLock, ProductionRequest, Routing
from ..selectors import engineering_reasons, request_risk
from ..signals import production_request_status_changed
from .bom import base_storage
from .common import lock, positive, save


def emit_status_changed(request):
    """D4 Sales-facing signal: send on every request status change and QC acceptance."""
    transaction.on_commit(
        lambda: production_request_status_changed.send_robust(
            sender=type(request),
            request_id=request.pk,
            source_type=request.source_type,
            source_id=request.source_id,
            source_line_id=request.source_line_id,
            status=request.status,
            qty_accepted=request.qty_accepted_base,
        )
    )


def source_lock(source_type, source_id, user):
    row, _ = DemandSourceLock.objects.get_or_create(
        source_type=source_type,
        source_id=source_id,
        defaults={"created_by": user, "updated_by": user},
    )
    return DemandSourceLock.objects.select_for_update().get(pk=row.pk)


def result(row):
    return ProductionRequestResult(
        row.pk, row.number, row.status, row.item_id, row.qty_base, row.required_by
    )


def snapshot(item_id):
    return (
        BOM.objects.filter(item_id=item_id, status="ACTIVE", is_active=True).first(),
        Routing.objects.filter(item_id=item_id, status="ACTIVE", is_active=True).first(),
    )


@transaction.atomic
def create_request(
    *,
    source_type,
    source_id,
    source_line_id,
    item_id,
    qty,
    uom_id,
    required_by,
    priority="NORMAL",
    notes="",
    user,
):
    if source_type not in {"SO", "MTS"}:
        raise ValidationError({"source_type": "Use SO or MTS."})
    if type(source_id) is not int or source_id < 0 or (source_type == "SO" and source_id == 0):
        raise ValidationError({"source_id": "Use a positive sales-order ID or nonnegative MTS ID."})
    if source_line_id is not None and (type(source_line_id) is not int or source_line_id < 0):
        raise ValidationError({"source_line_id": "Use a nonnegative integer or null."})
    if not isinstance(required_by, date) or isinstance(required_by, datetime):
        raise ValidationError({"required_by": "A date is required."})
    manual = source_type == "MTS" and source_id == 0 and source_line_id is None
    if manual and not notes.strip():
        raise ValidationError({"notes": "Give a reason for the replenishment request."})
    source_lock(source_type, source_id, user)
    item = catalog.item(item_id, active=True, manufactured=True)
    entered = positive(qty, "qty")
    quantity = base_storage(catalog.convert(entered, item, uom_id, active=True))
    if not manual:
        existing = (
            ProductionRequest.objects.select_for_update()
            .filter(
                source_type=source_type,
                source_id=source_id,
                source_line_id=source_line_id,
            )
            .exclude(status="CANCELLED")
            .first()
        )
        if existing:
            if existing.item_id != item_id:
                raise DomainError(
                    "The source line already refers to another item.", code="source_item_conflict"
                )
            if existing.qty_base == quantity:
                return existing
            if existing.status in {"COMPLETED", "SHORT_CLOSED"}:
                raise DomainError(
                    "A completed demand cannot change quantity.", code="invalid_transition"
                )
            if quantity < existing.qty_planned_base:
                raise DomainError(
                    "Quantity cannot fall below the quantity already planned.",
                    code="below_planned_quantity",
                    details={"qty_planned_base": str(existing.qty_planned_base)},
                )
            old = existing.qty_base
            existing.qty, existing.uom_id, existing.qty_base = entered, uom_id, quantity
            save(existing, user)
            audit(
                "production.request_quantity",
                actor=user,
                target=existing,
                metadata={"from": str(old), "to": str(quantity)},
            )
            return existing
    bom, routing = snapshot(item_id)
    row = ProductionRequest(
        number=next_number("PRQ"),
        source_type=source_type,
        source_id=source_id,
        source_line_id=source_line_id,
        item=item,
        qty=entered,
        uom_id=uom_id,
        qty_base=quantity,
        required_by=required_by,
        priority=priority,
        notes=notes,
        bom=bom,
        routing=routing,
    )
    row.needs_engineering = bool(engineering_reasons(row))
    save(row, user)
    audit(
        "production.request_created",
        actor=user,
        target=row,
        metadata={
            "source_type": source_type,
            "source_id": source_id,
            "source_line_id": source_line_id,
        },
    )
    return row


@transaction.atomic
def refresh_engineering(instance, *, user, version=None):
    row = lock(instance, version)
    if row.status not in {"NEW", "PLANNED"}:
        raise DomainError(
            "Engineering can only be resolved before execution.", code="invalid_transition"
        )
    if row.qty_planned_base:
        raise DomainError(
            "Existing work orders retain their engineering snapshots.", code="engineering_in_use"
        )
    if row.needs_engineering or not row.bom_id or not row.routing_id:
        row.bom, row.routing = snapshot(row.item_id)
    row.needs_engineering = bool(engineering_reasons(row))
    row.save(user=user)
    audit("production.request_engineering", actor=user, target=row)
    return row


def production_status(*, source_type, source_id, source_line_id=None):
    rows = ProductionRequest.objects.filter(source_type=source_type, source_id=source_id)
    if source_line_id is not None:
        rows = rows.filter(source_line_id=source_line_id)
    statuses = []
    for row in rows.select_related("bom", "routing"):
        ends = list(
            row.work_orders.exclude(status="CANCELLED")
            .exclude(planned_end=None)
            .values_list("planned_end", flat=True)
        )
        reasons = request_risk(row)
        statuses.append(
            ProductionStatus(
                row.pk,
                row.number,
                row.status,
                row.qty_base,
                row.qty_planned_base,
                row.qty_completed_base,
                row.qty_accepted_base,
                max(ends) if ends else None,
                bool(reasons),
                reasons,
            )
        )
    return statuses


@transaction.atomic
def update_request(instance, data, *, user, version):
    if set(data) - {"required_by", "priority", "notes"}:
        raise ValidationError("Only required_by, priority and notes are editable here.")
    row = lock(instance, version)
    if row.status in {"COMPLETED", "CANCELLED", "SHORT_CLOSED"}:
        raise DomainError("This request is closed.", code="invalid_transition")
    for field, value in data.items():
        setattr(row, field, value)
    save(row, user)
    audit("production.request_updated", actor=user, target=row)
    return row
