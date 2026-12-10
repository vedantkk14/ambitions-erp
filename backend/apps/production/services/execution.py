"""Work-order release, machine/operator allocation and job-card execution."""

from django.contrib.postgres.fields.ranges import DateTimeTZRange
from django.db import IntegrityError, transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.core.auth import has_permission
from apps.core.exceptions import DomainError
from apps.core.services import next_number

from ..models import JobCard, JobCardTimeLog, MachineBooking, MaterialRequest
from .common import lock, require_active, save, transition
from .masters import set_machine_status
from .requests import emit_status_changed
from .workflow import REQUEST_TRANSITIONS, WORK_ORDER_TRANSITIONS

UNAVAILABLE = {"BREAKDOWN", "MAINTENANCE", "RETIRED"}
JOB_CARD_TRANSITIONS = {
    "PENDING": {"READY", "CANCELLED"},
    "READY": {"RUNNING", "CANCELLED"},
    "RUNNING": {"PAUSED", "DONE"},
    "PAUSED": {"RUNNING", "DONE", "CANCELLED"},
    "DONE": set(),
    "CANCELLED": set(),
}


def require_reason(reason, field="reason"):
    if not (reason or "").strip():
        raise ValidationError({field: "A reason is required."})


def _machine_active(machine):
    return machine is not None and machine.is_active and machine.status not in UNAVAILABLE


def _first_operation_fully_short_free(wo, lines):
    first_sequence = min((op.sequence for op in wo.operations.all()), default=None)
    if first_sequence is None:
        return False
    first_lines = [line for line in lines if line.operation_sequence in {first_sequence, None}]
    return bool(first_lines) and all(
        line.reserved_base >= line.required_base for line in first_lines
    )


@transaction.atomic
def release_work_order(wo, *, user, release_short=False, version=None):
    row = lock(wo, version)
    if row.status != "PLANNED":
        raise DomainError("Only a PLANNED work order can be released.", code="invalid_transition")
    operations = list(row.operations.select_related("planned_machine").order_by("sequence"))
    if not operations or any(not _machine_active(op.planned_machine) for op in operations):
        raise DomainError("Every operation needs an active machine.", code="machine_unavailable")
    mr = MaterialRequest.objects.select_for_update().filter(work_order=row).first()
    if mr is None:
        raise DomainError(
            "Check and reserve material before releasing.", code="needs_material_request"
        )
    lines = list(mr.lines.select_for_update().order_by("operation_sequence", "pk"))
    short = [line for line in lines if line.reserved_base < line.required_base]
    if short:
        allowed_short = (
            release_short
            and has_permission(user, "work_order.release_short")
            and _first_operation_fully_short_free(row, lines)
        )
        if not allowed_short:
            raise DomainError(
                "Material is short for this work order.",
                code="material_short",
                details={"items": [line.item.code for line in short]},
            )
    for index, operation in enumerate(operations):
        status = JobCard.Status.READY if index == 0 else JobCard.Status.PENDING
        JobCard(
            number=next_number("JC"),
            work_order=row,
            operation=operation,
            planned_qty_base=row.qty_base,
            machine=operation.planned_machine,
            planned_start=operation.planned_start,
            planned_end=operation.planned_end,
            status=status,
        ).save(user=user)
        operation.status = status
        operation.save(user=user)
    return transition(row, "RELEASED", WORK_ORDER_TRANSITIONS, user=user)


@transaction.atomic
def assign_job_card(jc, *, machine=None, operators=None, shift=None, user, version=None):
    row = lock(jc, version)
    if row.status == "RUNNING":
        raise DomainError("Cannot reassign a running job card.", code="invalid_transition")
    if machine is not None and machine.pk != row.machine_id:
        if not _machine_active(machine) or machine.work_centre_id != row.operation.work_centre_id:
            raise ValidationError(
                {"machine": "Machine must be active, in this work centre, and not down."}
            )
        old_bookings = list(
            MachineBooking.objects.select_for_update().filter(
                wo_operation=row.operation, is_active=True
            )
        )
        for booking in old_bookings:
            booking.is_active = False
            booking.save(user=user)
        try:
            for booking in old_bookings:
                MachineBooking(
                    machine=machine,
                    wo_operation=row.operation,
                    period=DateTimeTZRange(booking.period.lower, booking.period.upper, "[)"),
                ).save(user=user)
        except IntegrityError as exc:
            raise DomainError(
                "That machine is already booked for this period.", code="booking_conflict"
            ) from exc
        row.operation.planned_machine = machine
        row.operation.save(user=user)
        row.machine = machine
    if operators is not None:
        for operator in operators:
            require_active(operator, "operators")
            if not operator.skills.filter(pk=row.operation.work_centre_id).exists():
                raise ValidationError(
                    {"operators": f"{operator.employee_code} lacks this work centre's skill."}
                )
        row.operators.set(operators)
    if shift is not None:
        row.shift = shift
    return save(row, user)


@transaction.atomic
def start_job_card(jc, *, user, version=None):
    row = lock(jc, version)
    if row.status not in {"READY", "PAUSED"}:
        raise DomainError(f"Cannot start a {row.status} job card.", code="invalid_transition")
    machine = None
    if row.machine_id:
        machine = lock(row.machine)
        if machine.status in UNAVAILABLE:
            raise DomainError(
                f"Machine is {machine.status} and cannot be started.", code="machine_unavailable"
            )
        if JobCard.objects.filter(machine=machine, status="RUNNING").exclude(pk=row.pk).exists():
            raise DomainError("This machine already has a running job card.", code="machine_busy")
    for operator in row.operators.all():
        if JobCard.objects.filter(operators=operator, status="RUNNING").exclude(pk=row.pk).exists():
            raise DomainError(
                f"{operator.employee_code} is already on a running job card.", code="operator_busy"
            )
    if machine is not None and machine.status != "RUNNING":
        set_machine_status(machine, "RUNNING", user=user)
    JobCardTimeLog.objects.create(
        job_card=row, started_at=timezone.now(), created_by=user, updated_by=user
    )
    if not row.actual_start:
        row.actual_start = timezone.now()
    wo = lock(row.work_order)
    if wo.status == "RELEASED":
        wo.actual_start = wo.actual_start or timezone.now()
        transition(wo, "IN_PROGRESS", WORK_ORDER_TRANSITIONS, user=user)
        request = lock(wo.production_request)
        if request.status == "PLANNED":
            transition(request, "IN_PROGRESS", REQUEST_TRANSITIONS, user=user)
            emit_status_changed(request)
    row.operation.status = "RUNNING"
    row.operation.save(user=user)
    return transition(row, "RUNNING", JOB_CARD_TRANSITIONS, user=user)


def resume_job_card(jc, *, user, version=None):
    return start_job_card(jc, user=user, version=version)


@transaction.atomic
def pause_job_card(jc, *, reason_code, note="", user, version=None):
    row = lock(jc, version)
    if row.status != "RUNNING":
        raise DomainError("Only a running job card can be paused.", code="invalid_transition")
    if reason_code.category not in {"DOWNTIME", "HOLD"}:
        raise ValidationError({"reason_code": "Use a DOWNTIME or HOLD reason."})
    log = (
        row.time_logs.select_for_update()
        .filter(ended_at__isnull=True)
        .order_by("-started_at")
        .first()
    )
    if log:
        log.ended_at = timezone.now()
        log.save(user=user)
    if row.machine_id:
        machine = lock(row.machine)
        to_status = "BREAKDOWN" if reason_code.category == "DOWNTIME" else "IDLE"
        set_machine_status(machine, to_status, reason_code, note, user=user)
    row.hold_reason = note or reason_code.name
    row.operation.status = "PAUSED"
    row.operation.save(user=user)
    return transition(row, "PAUSED", JOB_CARD_TRANSITIONS, user=user, reason=row.hold_reason)


@transaction.atomic
def complete_job_card(jc, *, user, version=None):
    row = lock(jc, version)
    if row.status not in {"RUNNING", "PAUSED"}:
        raise DomainError(f"Cannot complete a {row.status} job card.", code="invalid_transition")
    log = (
        row.time_logs.select_for_update()
        .filter(ended_at__isnull=True)
        .order_by("-started_at")
        .first()
    )
    if log:
        log.ended_at = timezone.now()
        log.save(user=user)
    if row.machine_id:
        machine = lock(row.machine)
        if machine.status == "RUNNING":
            set_machine_status(machine, "AVAILABLE", user=user)
    row.actual_end = timezone.now()
    row.operation.status = "DONE"
    row.operation.save(user=user)
    result = transition(row, "DONE", JOB_CARD_TRANSITIONS, user=user)
    next_card = (
        row.work_order.job_cards.select_for_update()
        .filter(operation__sequence__gt=row.operation.sequence, status="PENDING", is_rework=False)
        .order_by("operation__sequence")
        .first()
    )
    if next_card:
        next_card.operation.status = "READY"
        next_card.operation.save(user=user)
        transition(next_card, "READY", JOB_CARD_TRANSITIONS, user=user)
    return result


@transaction.atomic
def cancel_job_card(jc, *, reason, user, version=None):
    require_reason(reason)
    row = lock(jc, version)
    if row.status not in {"PENDING", "READY", "PAUSED"}:
        raise DomainError(f"Cannot cancel a {row.status} job card.", code="invalid_transition")
    row.operation.status = "SKIPPED"
    row.operation.save(user=user)
    return transition(row, "CANCELLED", JOB_CARD_TRANSITIONS, user=user, reason=reason)
