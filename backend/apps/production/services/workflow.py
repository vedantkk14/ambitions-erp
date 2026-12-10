"""Demand/work-order lifecycle, holds and atomic cancellation cascades."""

from django.db import transaction
from rest_framework.exceptions import ValidationError

from apps.core.exceptions import DomainError

from ..models import MachineBooking, MaterialRequest, ProductionRequest
from .common import lock, transition
from .requests import emit_status_changed, source_lock

REQUEST_TRANSITIONS = {
    "NEW": {"PLANNED", "ON_HOLD", "CANCELLED"},
    "PLANNED": {"IN_PROGRESS", "ON_HOLD", "CANCELLED"},
    "IN_PROGRESS": {"COMPLETED", "ON_HOLD", "SHORT_CLOSED"},
    "ON_HOLD": {"NEW", "PLANNED", "IN_PROGRESS"},
    "COMPLETED": set(),
    "CANCELLED": set(),
    "SHORT_CLOSED": set(),
}
WORK_ORDER_TRANSITIONS = {
    "DRAFT": {"PLANNED", "ON_HOLD", "CANCELLED"},
    "PLANNED": {"RELEASED", "ON_HOLD", "CANCELLED"},
    "RELEASED": {"IN_PROGRESS", "ON_HOLD", "CANCELLED"},
    "IN_PROGRESS": {"COMPLETED", "ON_HOLD"},
    "COMPLETED": {"CLOSED", "ON_HOLD"},
    "ON_HOLD": {"DRAFT", "PLANNED", "RELEASED", "IN_PROGRESS", "COMPLETED"},
    "CLOSED": set(),
    "CANCELLED": set(),
}
OPERATION_TRANSITIONS = {
    "PENDING": {"READY", "SKIPPED"},
    "READY": {"RUNNING", "SKIPPED"},
    "RUNNING": {"PAUSED", "DONE"},
    "PAUSED": {"RUNNING", "DONE"},
    "DONE": set(),
    "SKIPPED": set(),
}


def require_reason(reason):
    if not (reason or "").strip():
        raise ValidationError({"reason": "A reason is required."})


def started(work_order):
    return bool(
        work_order.actual_start
        or work_order.status in {"IN_PROGRESS", "COMPLETED"}
        or work_order.operations.exclude(status__in=["PENDING", "READY", "SKIPPED"]).exists()
    )


def free_bookings(operations, *, user):
    for booking in MachineBooking.objects.select_for_update().filter(
        wo_operation__in=operations,
        is_active=True,
    ):
        booking.is_active = False
        booking.save(user=user)


@transaction.atomic
def hold_request(instance, *, reason, user, version=None):
    require_reason(reason)
    row = lock(instance, version)
    if row.status == "ON_HOLD":
        raise DomainError("Request is already on hold.", code="invalid_transition")
    row.held_from, row.hold_reason = row.status, reason
    result = transition(row, "ON_HOLD", REQUEST_TRANSITIONS, user=user, reason=reason)
    emit_status_changed(result)
    return result


@transaction.atomic
def resume_request(instance, *, user, version=None):
    row = lock(instance, version)
    target = row.held_from
    row.hold_reason, row.held_from = "", ""
    result = transition(row, target, REQUEST_TRANSITIONS, user=user, reason="Resumed")
    emit_status_changed(result)
    return result


@transaction.atomic
def hold_work_order(instance, *, reason, user, version=None):
    require_reason(reason)
    lock(instance.production_request)
    row = lock(instance, version)
    if row.status == "ON_HOLD":
        raise DomainError("Work order is already on hold.", code="invalid_transition")
    row.held_from, row.hold_reason = row.status, reason
    return transition(row, "ON_HOLD", WORK_ORDER_TRANSITIONS, user=user, reason=reason)


@transaction.atomic
def resume_work_order(instance, *, user, version=None):
    lock(instance.production_request)
    row = lock(instance, version)
    target = row.held_from
    row.hold_reason, row.held_from = "", ""
    return transition(row, target, WORK_ORDER_TRANSITIONS, user=user, reason="Resumed")


def check_cancel_orders(orders):
    blocked = [
        order.number
        for order in orders
        if order.status not in {"CLOSED", "CANCELLED"} and started(order)
    ]
    if blocked:
        raise DomainError(
            "Started work orders must be short-closed first.",
            code="work_orders_started",
            details={"work_orders": blocked},
        )


def cancel_order(row, *, reason, user):
    if row.status == "CANCELLED":
        return row
    if row.status == "ON_HOLD":
        target = row.held_from
        row.held_from, row.hold_reason = "", ""
        transition(row, target, WORK_ORDER_TRANSITIONS, user=user, reason=reason)
    if row.status not in {"DRAFT", "PLANNED", "RELEASED"}:
        raise DomainError(f"Cannot cancel a {row.status} work order.", code="invalid_transition")
    material_request = MaterialRequest.objects.filter(work_order=row).first()
    if material_request is not None:
        from .materials import cancel_material_request

        cancel_material_request(material_request, user=user)
    from .execution import JOB_CARD_TRANSITIONS

    for card in row.job_cards.select_for_update().exclude(status__in=["DONE", "CANCELLED"]):
        transition(card, "CANCELLED", JOB_CARD_TRANSITIONS, user=user, reason=reason)
        card.operation.status = "SKIPPED"
        card.operation.save(user=user)
    free_bookings(row.operations.all(), user=user)
    row.close_reason = reason
    return transition(row, "CANCELLED", WORK_ORDER_TRANSITIONS, user=user, reason=reason)


def cancel_locked_request(row, *, reason, user):
    if row.status == "CANCELLED":
        return row
    orders = list(row.work_orders.select_for_update().order_by("pk"))
    check_cancel_orders(orders)
    cancelled = sum(
        (order.qty_base for order in orders if order.status not in {"CLOSED", "CANCELLED"}), start=0
    )
    for order in orders:
        if order.status not in {"CLOSED", "CANCELLED"}:
            cancel_order(order, reason=reason, user=user)
    row.qty_planned_base -= cancelled
    if row.status == "ON_HOLD":
        target = row.held_from
        row.held_from, row.hold_reason = "", ""
        transition(row, target, REQUEST_TRANSITIONS, user=user, reason=reason)
    row.cancel_reason = reason
    target = "SHORT_CLOSED" if row.status == "IN_PROGRESS" else "CANCELLED"
    result = transition(row, target, REQUEST_TRANSITIONS, user=user, reason=reason)
    emit_status_changed(result)
    return result


@transaction.atomic
def cancel_request(instance, *, reason, user, version=None):
    require_reason(reason)
    row = lock(instance, version)
    return cancel_locked_request(row, reason=reason, user=user)


@transaction.atomic
def cancel_source(*, source_type, source_id, source_line_id, reason, user):
    require_reason(reason)
    if source_type == "MTS" and source_id == 0 and source_line_id is None:
        raise ValidationError({"source_id": "Cancel an ad-hoc MTS request by its request ID."})
    source_lock(source_type, source_id, user)
    rows = (
        ProductionRequest.objects.select_for_update()
        .filter(
            source_type=source_type,
            source_id=source_id,
        )
        .exclude(status="CANCELLED")
        .order_by("pk")
    )
    if source_line_id is not None:
        rows = rows.filter(source_line_id=source_line_id)
    rows = list(rows)
    for row in rows:
        check_cancel_orders(list(row.work_orders.select_for_update().order_by("pk")))
    return [cancel_locked_request(row, reason=reason, user=user) for row in rows]


@transaction.atomic
def cancel_work_order(instance, *, reason, user, version=None):
    require_reason(reason)
    request = lock(instance.production_request)
    row = lock(instance, version)
    if row.status == "CANCELLED":
        return row
    check_cancel_orders([row])
    cancel_order(row, reason=reason, user=user)
    request.qty_planned_base -= row.qty_base
    request.save(user=user)
    return row


@transaction.atomic
def short_close_request(instance, *, reason, user, version=None):
    require_reason(reason)
    row = lock(instance, version)
    if row.work_orders.exclude(status__in=["CLOSED", "CANCELLED"]).exists():
        raise DomainError(
            "Close or cancel all work orders before short-closing demand.", code="work_orders_open"
        )
    row.cancel_reason = reason
    result = transition(row, "SHORT_CLOSED", REQUEST_TRANSITIONS, user=user, reason=reason)
    emit_status_changed(result)
    return result
