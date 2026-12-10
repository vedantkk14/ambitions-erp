"""Production master validation, lifecycle and working-time calculations."""

from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.core.exceptions import DomainError
from apps.core.services import audit

from ..models import (
    Holiday,
    Machine,
    MachineStatusLog,
    Operator,
    RoutingOperation,
    Shift,
    WorkCentre,
    WorkingCalendar,
)
from .common import lock, positive, require_active, save, transition

DUBAI = ZoneInfo("Asia/Dubai")
ALLOWED_TRANSITIONS = {
    "AVAILABLE": {"RUNNING", "IDLE", "BREAKDOWN", "MAINTENANCE", "RETIRED"},
    "RUNNING": {"IDLE", "BREAKDOWN", "MAINTENANCE", "AVAILABLE"},
    "IDLE": {"RUNNING", "AVAILABLE", "BREAKDOWN", "MAINTENANCE", "RETIRED"},
    "BREAKDOWN": {"MAINTENANCE", "AVAILABLE", "IDLE", "RETIRED"},
    "MAINTENANCE": {"AVAILABLE", "IDLE", "BREAKDOWN", "RETIRED"},
    "RETIRED": set(),
}


def shift_duration(shift):
    start = datetime.combine(timezone.localdate(), shift.start_time)
    end = datetime.combine(timezone.localdate(), shift.end_time)
    if end <= start:
        end += timedelta(days=1)
    return (end - start) // timedelta(minutes=1)


def validate_master(row):
    if isinstance(row, Shift):
        if not 0 < shift_duration(row) <= 1440 or row.break_minutes >= shift_duration(row):
            raise ValidationError({"break_minutes": "Break must be shorter than the shift."})
    if isinstance(row, Machine):
        require_active(row.work_centre, "work_centre")
        if row.capacity_per_hour is not None:
            positive(row.capacity_per_hour, "capacity_per_hour")
            if not row.capacity_uom_id or not row.capacity_uom.is_active:
                raise ValidationError({"capacity_uom": "An active capacity UOM is required."})
    if isinstance(row, WorkCentre):
        if row.default_shift_id:
            require_active(row.default_shift, "default_shift")
        if row.wip_location_id:
            require_active(row.wip_location, "wip_location")
    if isinstance(row, Operator):
        require_active(row.primary_work_centre, "primary_work_centre")
        require_active(row.shift, "shift")
    if isinstance(row, WorkingCalendar):
        days = row.working_weekdays
        if not isinstance(days, list) or any(type(d) is not int or d not in range(7) for d in days):
            raise ValidationError({"working_weekdays": "Use weekday numbers 0 (Mon) to 6 (Sun)."})
        if len(days) != len(set(days)):
            raise ValidationError({"working_weekdays": "Weekdays must be unique."})


def usage(row):
    found = {}
    if isinstance(row, WorkCentre):
        found["machines"] = list(row.machines.active().values_list("pk", flat=True))
        found["routings"] = list(
            RoutingOperation.objects.active()
            .filter(
                work_centre=row,
                routing__status="ACTIVE",
                routing__is_active=True,
            )
            .values_list("routing_id", flat=True)
        )
    if isinstance(row, Shift):
        found["operators"] = list(
            Operator.objects.active().filter(shift=row).values_list("pk", flat=True)
        )
        found["calendars"] = list(
            WorkingCalendar.objects.active()
            .filter(
                active_shifts=row,
            )
            .values_list("pk", flat=True)
        )
        found["work_centres"] = list(
            WorkCentre.objects.active()
            .filter(
                default_shift=row,
            )
            .values_list("pk", flat=True)
        )
    if isinstance(row, Machine):
        from ..models import WorkOrderOperation

        found["future_bookings"] = list(
            row.bookings.active()
            .filter(
                period__endswith__gt=timezone.now(),
            )
            .values_list("pk", flat=True)
        )
        found["running_operations"] = list(
            WorkOrderOperation.objects.active()
            .filter(
                planned_machine=row,
                status__in=["RUNNING", "PAUSED"],
            )
            .values_list("pk", flat=True)
        )
        found["routings"] = list(
            RoutingOperation.objects.active()
            .filter(
                default_machine=row,
                routing__status="ACTIVE",
                routing__is_active=True,
            )
            .values_list("routing_id", flat=True)
        )
    # Bookings and job cards do not exist until B/C; add their selectors there.
    return {key: ids for key, ids in found.items() if ids}


@transaction.atomic
def write_master(model, data, *, user, instance=None, version=None):
    row = lock(instance, version) if instance else model()
    previous_centre = row.work_centre_id if isinstance(row, Machine) else None
    if {"status", "is_active", "version", "singleton"} & data.keys():
        raise ValidationError("Use the dedicated lifecycle action.")
    relations = {}
    for key, value in data.items():
        if model._meta.get_field(key).many_to_many:
            for related in value:
                require_active(related, key)
            relations[key] = value
        else:
            setattr(row, key, value)
    if hasattr(row, "code"):
        row.code = row.code.strip().upper()
        if instance and row.code != instance.code and usage(instance):
            raise DomainError("Code is locked once used.", code="in_use", details=usage(instance))
    if isinstance(row, Machine) and instance and previous_centre != row.work_centre_id:
        if row.bookings.active().filter(period__endswith__gt=timezone.now()).exists():
            raise DomainError(
                "A machine with future bookings cannot change work centre.", code="in_use"
            )
    validate_master(row)
    save(row, user)
    for key, value in relations.items():
        getattr(row, key).set(value)
    if isinstance(row, Machine) and not instance:
        log = MachineStatusLog(
            machine=row,
            from_status="",
            to_status=row.status,
            started_at=timezone.now(),
            user=user,
        )
        log.save(user=user)
    audit("production.master_saved", actor=user, target=row)
    return row


@transaction.atomic
def set_master_active(instance, active, *, version, user):
    row = lock(instance, version)
    if not active and (where := usage(row)):
        raise DomainError("This master is in use.", code="in_use", details=where)
    if isinstance(row, Machine) and active and row.status == Machine.Status.RETIRED:
        raise DomainError("A retired machine cannot be reactivated.", code="invalid_transition")
    row.is_active = active
    row.save(user=user)
    audit("production.master_active", actor=user, target=row, metadata={"active": active})
    return row


@transaction.atomic
def set_machine_status(machine, to, reason_code=None, note=None, *, user, version=None):
    row = lock(machine, version)
    require_active(row, "machine")
    if to in {"BREAKDOWN", "MAINTENANCE"}:
        if reason_code is None or reason_code.category != "DOWNTIME":
            raise ValidationError({"reason_code": "An active DOWNTIME reason is required."})
    if reason_code:
        require_active(reason_code, "reason_code")
        if reason_code.requires_note and not (note or "").strip():
            raise ValidationError({"note": "This reason requires a note."})
    previous = row.status
    transition(row, to, ALLOWED_TRANSITIONS, user=user, reason=note or "")
    if to in {"BREAKDOWN", "MAINTENANCE"}:
        from .availability import flag_future_bookings

        flag_future_bookings(row, user=user)
    now = timezone.now()
    for log in row.status_logs.select_for_update().filter(ended_at__isnull=True):
        log.ended_at = now
        log.save(user=user)
    log = MachineStatusLog(
        machine=row,
        from_status=previous,
        to_status=to,
        reason=reason_code,
        note=note or "",
        started_at=now,
        user=user,
    )
    log.save(user=user)
    if to == "RETIRED":
        if where := usage(row):
            raise DomainError("Machine is in use.", code="in_use", details=where)
        row.is_active = False
        row.save(user=user)
    return row


def working_windows(work_centre, start_dt, end_dt):
    """Clip Dubai shift windows to [start,end); place each break at shift midpoint.

    A night shift belongs to its starting date. Holidays also remove any window
    portion falling on the holiday itself, including the previous night's shift.
    """
    if timezone.is_naive(start_dt) or timezone.is_naive(end_dt) or end_dt <= start_dt:
        raise ValidationError({"start_dt": "Use an aware, increasing datetime range."})
    calendar = WorkingCalendar.objects.active().prefetch_related("active_shifts").first()
    if not calendar:
        return []
    shifts = list(calendar.active_shifts.filter(is_active=True))
    if work_centre.default_shift_id:
        shifts = [s for s in shifts if s.pk == work_centre.default_shift_id]
    first = start_dt.astimezone(DUBAI).date() - timedelta(days=1)
    last = end_dt.astimezone(DUBAI).date()
    holidays = set(
        Holiday.objects.active().filter(date__range=(first, last)).values_list("date", flat=True)
    )
    windows = []
    day = first
    while day <= last:
        if day.weekday() in calendar.working_weekdays and day not in holidays:
            for shift in shifts:
                start = datetime.combine(day, shift.start_time, DUBAI)
                finish = start + timedelta(minutes=shift_duration(shift))
                break_start = start + (finish - start - timedelta(minutes=shift.break_minutes)) / 2
                for a, b in [
                    (start, break_start),
                    (break_start + timedelta(minutes=shift.break_minutes), finish),
                ]:
                    a, b = max(a, start_dt), min(b, end_dt)
                    for holiday in holidays:
                        h_start = datetime.combine(holiday, datetime.min.time(), DUBAI)
                        if a < h_start + timedelta(days=1) and b > h_start:
                            b = min(b, h_start)
                    if b > a:
                        windows.append((a, b))
        day += timedelta(days=1)
    # Merge overlapping shifts so scheduling never double counts capacity.
    merged = []
    for start, end in sorted(windows):
        if merged and start <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(end, merged[-1][1]))
        else:
            merged.append((start, end))
    return merged
