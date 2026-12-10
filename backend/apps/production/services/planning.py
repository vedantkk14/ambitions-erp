"""Finite-capacity forward scheduling with PostgreSQL booking protection."""

import hashlib
import json
from datetime import datetime, time, timedelta
from decimal import ROUND_CEILING, Decimal
from zoneinfo import ZoneInfo

from django.contrib.postgres.fields.ranges import DateTimeTZRange
from django.db import IntegrityError, transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.core.exceptions import DomainError
from apps.core.services import audit, next_number

from ..integrations import catalog
from ..models import (
    Machine,
    MachineBooking,
    WorkCentre,
    WorkOrder,
    WorkOrderOperation,
)
from ..selectors import engineering_reasons, work_order_risk
from .bom import base_storage
from .common import lock, positive, save, transition
from .masters import working_windows
from .requests import refresh_engineering
from .workflow import REQUEST_TRANSITIONS, WORK_ORDER_TRANSITIONS, free_bookings

DUBAI = ZoneInfo("Asia/Dubai")
UNAVAILABLE = {"BREAKDOWN", "MAINTENANCE", "RETIRED"}
NOT_STARTED = {"PENDING", "READY"}


def aware(value, field="planned_start"):
    if not isinstance(value, datetime) or timezone.is_naive(value):
        raise ValidationError({field: "Use a timezone-aware datetime."})
    return value


def minutes(delta):
    return (
        Decimal(delta.days * 86400 + delta.seconds) + Decimal(delta.microseconds) / 1_000_000
    ) / 60


def duration(operation, work_order, machine):
    run = operation.run_minutes_per_unit * work_order.qty_base
    if machine.capacity_per_hour is not None:
        item = catalog.item(work_order.item_id)
        capacity = catalog.convert(machine.capacity_per_hour, item, machine.capacity_uom_id)
        run = max(run, work_order.qty_base / positive(capacity, "capacity_per_hour") * 60)
    return Decimal(operation.setup_minutes) + run


def place(operation, machine, start, needed, blocked):
    windows = working_windows(operation.work_centre, start, start + timedelta(days=366))
    remaining = int((needed * 60 * 1_000_000).to_integral_value(rounding=ROUND_CEILING))
    slots = []
    for begin, end in windows:
        cursor = begin
        for lower, upper in [*blocked, (end, end)]:
            if upper <= cursor or lower >= end:
                if lower < end:
                    continue
                lower = end
            gap_end = min(lower, end)
            if gap_end > cursor:
                available = (gap_end - cursor) // timedelta(microseconds=1)
                used = min(available, remaining)
                if used:
                    finish = cursor + timedelta(microseconds=used)
                    slots.append((cursor, finish))
                    remaining -= used
                    if remaining == 0:
                        return slots
            cursor = max(cursor, upper)
            if cursor >= end:
                break
    raise DomainError(
        "No sufficient working capacity within 366 days.",
        code="no_capacity",
        details={"work_centre": operation.work_centre_id, "machine": machine.pk},
    )


def candidates(operation, machines):
    eligible = [
        m
        for m in machines
        if m.work_centre_id == operation.work_centre_id
        and m.is_active
        and m.status not in UNAVAILABLE
    ]
    preferred = next((m for m in eligible if m.pk == operation.planned_machine_id), None)
    if operation.machine_is_fixed and preferred is None:
        raise DomainError(
            "The selected machine is unavailable.",
            code="machine_unavailable",
            details={"operation": operation.sequence, "machine": operation.planned_machine_id},
        )
    return [preferred] if preferred else eligible


def schedule_locked(row, start_after, *, user, reschedule=False):
    start = max(aware(start_after or row.planned_start or timezone.now()), timezone.now())
    operations = list(
        row.operations.select_for_update().select_related("work_centre").order_by("sequence")
    )
    if not operations:
        raise DomainError(
            "A work order needs operations before scheduling.", code="needs_engineering"
        )
    pending = [op for op in operations if op.status in NOT_STARTED]
    centre_ids = {op.work_centre_id for op in pending}
    # Consistent machine lock ordering prevents competing schedulers from deadlocking.
    machines = list(
        Machine.objects.select_for_update().filter(work_centre_id__in=centre_ids).order_by("pk")
    )
    free_bookings(pending, user=user)
    cursor = start
    for operation in operations:
        if operation.status not in NOT_STARTED:
            cursor = max(cursor, operation.actual_end or operation.planned_end or cursor)
            continue
        choices = []
        failures = []
        for machine in candidates(operation, machines):
            occupied = list(
                MachineBooking.objects.active()
                .filter(machine=machine, period__endswith__gt=cursor)
                .order_by("period")
            )
            blocked = [(booking.period.lower, booking.period.upper) for booking in occupied]
            try:
                slots = place(
                    operation, machine, cursor, duration(operation, row, machine), blocked
                )
                choices.append((slots[-1][1], slots[0][0], machine.pk, machine, slots))
            except (DomainError, ValidationError) as exc:
                failures.append(str(exc))
        if not choices:
            raise DomainError(
                "No eligible machine has working capacity.",
                code="no_capacity",
                details={
                    "operation": operation.sequence,
                    "work_centre": operation.work_centre_id,
                    "reasons": failures,
                },
            )
        _, _, _, machine, slots = min(choices, key=lambda choice: choice[:3])
        for begin, end in slots:
            try:
                with transaction.atomic():
                    booking = MachineBooking(
                        machine=machine,
                        wo_operation=operation,
                        period=DateTimeTZRange(begin, end, "[)"),
                    )
                    booking.save(user=user)
            except IntegrityError as exc:
                raise DomainError(
                    "Capacity changed while scheduling; preview again.", code="booking_conflict"
                ) from exc
        operation.planned_machine = machine
        operation.planned_start, operation.planned_end = slots[0][0], slots[-1][1]
        operation.save(user=user)
        cursor = operation.planned_end
    row.planned_start = min(op.planned_start for op in operations if op.planned_start is not None)
    row.planned_end = max(op.planned_end for op in operations if op.planned_end is not None)
    if row.status == "DRAFT":
        transition(row, "PLANNED", WORK_ORDER_TRANSITIONS, user=user)
    else:
        row.save(user=user)
    audit(
        "production.rescheduled" if reschedule else "production.scheduled", actor=user, target=row
    )
    return row


@transaction.atomic
def schedule_work_order(wo, start_after=None, *, user, version=None):
    lock(wo.production_request)
    row = lock(wo, version)
    if row.status not in {"DRAFT", "PLANNED"}:
        raise DomainError(
            "Only draft/planned work orders can be scheduled.", code="invalid_transition"
        )
    return schedule_locked(row, start_after, user=user)


@transaction.atomic
def reschedule_work_order(wo, new_start, *, user, version=None):
    request = lock(wo.production_request)
    row = lock(wo, version)
    if request.status == "ON_HOLD" or row.status not in {"PLANNED", "RELEASED", "IN_PROGRESS"}:
        raise DomainError(
            "This work order cannot be rescheduled in its current status.",
            code="invalid_transition",
        )
    return schedule_locked(row, aware(new_start, "new_start"), user=user, reschedule=True)


def plan_data(orders):
    data = []
    for order in orders:
        data.append(
            {
                "qty": str(order.qty),
                "qty_base": str(order.qty_base),
                "planned_start": order.planned_start.isoformat(),
                "planned_end": order.planned_end.isoformat(),
                "at_risk_reasons": work_order_risk(order),
                "operations": [
                    {
                        "sequence": op.sequence,
                        "name": op.name,
                        "work_centre": op.work_centre_id,
                        "planned_machine": op.planned_machine_id,
                        "planned_start": op.planned_start.isoformat(),
                        "planned_end": op.planned_end.isoformat(),
                        "is_qc_point": op.is_qc_point,
                    }
                    for op in order.operations.order_by("sequence")
                ],
            }
        )
    signature = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
    return {
        "work_orders": data,
        "signature": signature,
        "at_risk": any(row["at_risk_reasons"] for row in data),
    }


@transaction.atomic
def plan_request(request, splits, *, user, version=None, preview_signature=None):
    row = lock(request, version)
    if row.status not in {"NEW", "PLANNED"}:
        raise DomainError("Only NEW/PLANNED requests can be planned.", code="invalid_transition")
    if row.needs_engineering or not row.bom_id or not row.routing_id:
        row = refresh_engineering(row, user=user)
    if reasons := engineering_reasons(row):
        raise DomainError(
            "Planning needs engineering first.",
            code="needs_engineering",
            details={"reasons": reasons},
        )
    item = catalog.item(row.item_id, active=True, manufactured=True)
    if not splits:
        raise ValidationError({"splits": "At least one split is required."})
    quantities = [
        base_storage(catalog.convert(positive(split["qty"], "qty"), item, row.uom_id))
        for split in splits
    ]
    total = sum(quantities, start=Decimal(0))
    remaining = row.qty_base - row.qty_planned_base
    if total > remaining:
        raise ValidationError({"splits": f"Only {remaining} base units remain unplanned."})
    operations = list(row.routing.operations.active().order_by("sequence"))
    if not operations:
        raise DomainError("Routing has no active operations.", code="needs_engineering")
    orders = []
    for split, quantity in zip(splits, quantities, strict=True):
        order = WorkOrder(
            number=next_number("WO"),
            production_request=row,
            item=row.item,
            qty=positive(split["qty"], "qty"),
            uom=row.uom,
            qty_base=quantity,
            bom=row.bom,
            routing=row.routing,
            priority=row.priority,
        )
        save(order, user)
        overrides = {int(key): value for key, value in split.get("machine_overrides", {}).items()}
        unknown = set(overrides) - {op.sequence for op in operations}
        if unknown:
            raise ValidationError(
                {"machine_overrides": f"Unknown operation sequences: {sorted(unknown)}."}
            )
        for op in operations:
            machine_id = overrides.get(op.sequence, op.default_machine_id)
            if (
                machine_id is not None
                and not Machine.objects.active()
                .filter(pk=machine_id, work_centre=op.work_centre)
                .exists()
            ):
                raise ValidationError(
                    {"machine_overrides": f"Operation {op.sequence}: select an active machine."}
                )
            operation = WorkOrderOperation(
                work_order=order,
                sequence=op.sequence,
                name=op.name,
                work_centre=op.work_centre,
                setup_minutes=op.setup_minutes,
                run_minutes_per_unit=op.run_minutes_per_unit,
                is_qc_point=op.is_qc_point,
                instructions=op.instructions,
                planned_machine_id=machine_id,
                machine_is_fixed=op.sequence in overrides,
            )
            save(operation, user)
        orders.append(schedule_locked(order, split.get("planned_start"), user=user))
    computed = plan_data(orders)
    if preview_signature and preview_signature != computed["signature"]:
        raise DomainError(
            "The schedule changed. Review the new preview before confirming.",
            code="schedule_changed",
            details=computed,
        )
    row.qty_planned_base += total
    if row.status == "NEW":
        transition(row, "PLANNED", REQUEST_TRANSITIONS, user=user)
    else:
        row.save(user=user)
    return orders


def preview_plan(request, splits, *, user, version=None):
    with transaction.atomic():
        orders = plan_request(request, splits, user=user, version=version)
        data = plan_data(orders)
        transaction.set_rollback(True)
    return data


def capacity_load(work_centre_ids, date_from, date_to):
    if date_to < date_from or (date_to - date_from).days > 366:
        raise ValidationError({"date_to": "Use an increasing range of at most 367 days."})
    centres = WorkCentre.objects.active()
    if work_centre_ids:
        centres = centres.filter(pk__in=work_centre_ids)
    result = []
    for centre in centres.order_by("pk"):
        count = centre.machines.active().exclude(status__in=UNAVAILABLE).count()
        day = date_from
        while day <= date_to:
            start = datetime.combine(day, time.min, DUBAI)
            end = start + timedelta(days=1)
            available = (
                sum(
                    (minutes(b - a) for a, b in working_windows(centre, start, end)),
                    start=Decimal(0),
                )
                * count
            )
            booked = sum(
                (
                    minutes(min(booking.period.upper, end) - max(booking.period.lower, start))
                    for booking in MachineBooking.objects.active().filter(
                        machine__work_centre=centre,
                        period__overlap=DateTimeTZRange(start, end, "[)"),
                    )
                ),
                start=Decimal(0),
            )
            result.append(
                {
                    "work_centre_id": centre.pk,
                    "work_centre_name": centre.name,
                    "date": day,
                    "available_minutes": available,
                    "booked_minutes": booked,
                    "utilisation_pct": booked / available * 100
                    if available
                    else (None if booked else Decimal(0)),
                }
            )
            day += timedelta(days=1)
    return result
