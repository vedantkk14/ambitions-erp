"""Milestone B: production requests, planning and finite-capacity scheduling."""

from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

import pytest
from django.contrib.postgres.fields.ranges import DateTimeTZRange
from django.db import IntegrityError, close_old_connections
from django.db import transaction as db_transaction
from rest_framework.exceptions import ValidationError
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import permission_user
from apps.core.exceptions import DomainError

from ..models import (
    Holiday,
    Machine,
    MachineBooking,
    ProductionRequest,
    ReasonCode,
    Shift,
    WorkingCalendar,
)
from ..selectors import request_risk, work_order_risk
from ..services import bom as bom_service
from ..services import masters, planning, public, requests
from ..services import routing as routing_service
from .conftest import next_monday

pytestmark = pytest.mark.django_db
DUBAI = ZoneInfo("Asia/Dubai")


def make(setup, user, *, source_id, qty="10", required_by=date(2099, 1, 1), source_line_id=1):
    return requests.create_request(
        source_type="SO",
        source_id=source_id,
        source_line_id=source_line_id,
        item_id=setup["parent"].pk,
        qty=Decimal(qty),
        uom_id=setup["kg"].pk,
        required_by=required_by,
        user=user,
    )


def test_idempotent_create_same_line_returns_existing(plan_setup, user):
    first = make(plan_setup, user, source_id=1)
    second = make(plan_setup, user, source_id=1)
    assert first.pk == second.pk
    assert ProductionRequest.objects.filter(source_type="SO", source_id=1).count() == 1


def test_qty_increase_persists_and_decrease_below_planned_refused(plan_setup, user):
    row = make(plan_setup, user, source_id=2, qty="10")
    row = make(plan_setup, user, source_id=2, qty="15")
    assert row.qty_base == Decimal("15")
    planning.plan_request(row, [{"qty": Decimal("5")}], user=user, version=row.version)
    row.refresh_from_db()
    with pytest.raises(DomainError) as exc:
        make(plan_setup, user, source_id=2, qty="3")
    assert exc.value.error_code == "below_planned_quantity"
    # Decreasing down to exactly the planned quantity is allowed.
    row = make(plan_setup, user, source_id=2, qty="5")
    assert row.qty_base == Decimal("5")


def test_completed_demand_quantity_is_frozen(plan_setup, user):
    row = make(plan_setup, user, source_id=3, qty="10")
    row.status = "COMPLETED"
    row.save(user=user)
    with pytest.raises(DomainError) as exc:
        make(plan_setup, user, source_id=3, qty="12")
    assert exc.value.error_code == "invalid_transition"


@pytest.mark.django_db(transaction=True)
def test_idempotent_create_race_yields_one_request(plan_setup, user):
    def run(_):
        close_old_connections()
        try:
            make(plan_setup, user, source_id=4, qty="10")
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=5) as pool:
        list(pool.map(run, range(5)))
    assert ProductionRequest.objects.filter(source_type="SO", source_id=4).count() == 1


def test_needs_engineering_blocks_planning(engineering, user):
    row = requests.create_request(
        source_type="MTS",
        source_id=0,
        source_line_id=None,
        item_id=engineering["parent"].pk,
        qty=Decimal("5"),
        uom_id=engineering["kg"].pk,
        required_by=date(2099, 1, 1),
        notes="low stock replenishment",
        user=user,
    )
    assert row.needs_engineering is True
    with pytest.raises(DomainError) as exc:
        planning.plan_request(row, [{"qty": Decimal("1")}], user=user, version=row.version)
    assert exc.value.error_code == "needs_engineering"


def test_manual_mts_requires_reason(engineering, user):
    with pytest.raises(ValidationError):
        requests.create_request(
            source_type="MTS",
            source_id=0,
            source_line_id=None,
            item_id=engineering["parent"].pk,
            qty=Decimal("5"),
            uom_id=engineering["kg"].pk,
            required_by=date(2099, 1, 1),
            notes="",
            user=user,
        )


def test_required_by_in_past_is_at_risk_immediately(plan_setup, user):
    row = make(plan_setup, user, source_id=5, required_by=date(2000, 1, 1))
    assert "required date already passed" in request_risk(row)


def test_plan_over_remaining_quantity_refused(plan_setup, user):
    row = make(plan_setup, user, source_id=6, qty="5")
    with pytest.raises(ValidationError):
        planning.plan_request(
            row,
            [{"qty": Decimal("6"), "planned_start": plan_setup["start"]}],
            user=user,
            version=row.version,
        )


def test_plan_request_creates_and_schedules_work_orders(plan_setup, user):
    row = make(plan_setup, user, source_id=7, qty="4")
    orders = planning.plan_request(
        row,
        [{"qty": Decimal("4"), "planned_start": plan_setup["start"]}],
        user=user,
        version=row.version,
    )
    assert len(orders) == 1
    order = orders[0]
    assert order.status == "PLANNED"
    operation = order.operations.get()
    assert operation.planned_machine_id == plan_setup["machine"].pk
    assert operation.planned_start == plan_setup["start"]
    assert operation.planned_end - operation.planned_start == timedelta(minutes=10 + 1 * 4)
    row.refresh_from_db()
    assert row.status == "PLANNED"
    assert row.qty_planned_base == Decimal("4")


def test_plan_request_splits_quantity_across_work_orders(plan_setup, user):
    row = make(plan_setup, user, source_id=8, qty="10")
    orders = planning.plan_request(
        row,
        [
            {"qty": Decimal("6"), "planned_start": plan_setup["start"]},
            {"qty": Decimal("4"), "planned_start": plan_setup["start"]},
        ],
        user=user,
        version=row.version,
    )
    assert {order.qty_base for order in orders} == {Decimal("6"), Decimal("4")}
    row.refresh_from_db()
    assert row.qty_planned_base == Decimal("10")
    assert row.status == "PLANNED"


def test_plan_preview_does_not_persist(plan_setup, user):
    row = make(plan_setup, user, source_id=9, qty="4")
    data = planning.preview_plan(
        row,
        [{"qty": Decimal("4"), "planned_start": plan_setup["start"]}],
        user=user,
        version=row.version,
    )
    assert data["work_orders"][0]["qty_base"] == "4.0000" or Decimal(
        data["work_orders"][0]["qty_base"]
    ) == Decimal(4)
    row.refresh_from_db()
    assert row.status == "NEW"
    assert row.qty_planned_base == Decimal("0")
    assert row.work_orders.count() == 0


def test_planned_end_after_required_date_is_at_risk(plan_setup, user):
    required = (plan_setup["start"] - timedelta(days=1)).date()
    row = make(plan_setup, user, source_id=10, qty="1", required_by=required)
    orders = planning.plan_request(
        row,
        [{"qty": Decimal("1"), "planned_start": plan_setup["start"]}],
        user=user,
        version=row.version,
    )
    assert "planned end after required date" in work_order_risk(orders[0])
    row.refresh_from_db()
    assert "planned end after required date" in request_risk(row)


def test_reschedule_frees_old_booking_and_books_new_slot(plan_setup, user):
    row = make(plan_setup, user, source_id=11, qty="1")
    order = planning.plan_request(
        row,
        [{"qty": Decimal("1"), "planned_start": plan_setup["start"]}],
        user=user,
        version=row.version,
    )[0]
    new_start = plan_setup["start"] + timedelta(days=1)
    updated = planning.reschedule_work_order(order, new_start, user=user, version=order.version)
    assert updated.planned_start == new_start
    assert (
        MachineBooking.objects.filter(wo_operation__work_order=order, is_active=True).count() == 1
    )
    assert (
        MachineBooking.objects.filter(wo_operation__work_order=order, is_active=False).count() == 1
    )


def test_machine_breakdown_flags_future_bookings_at_risk(plan_setup, user):
    row = make(plan_setup, user, source_id=12, qty="1")
    order = planning.plan_request(
        row,
        [{"qty": Decimal("1"), "planned_start": plan_setup["start"]}],
        user=user,
        version=row.version,
    )[0]
    reason = masters.write_master(
        ReasonCode, {"code": "FAULT", "name": "Fault", "category": "DOWNTIME"}, user=user
    )
    masters.set_machine_status(plan_setup["machine"], "BREAKDOWN", reason, user=user)
    booking = MachineBooking.objects.get(wo_operation__work_order=order)
    assert booking.at_risk is True
    order.refresh_from_db()
    assert any("unavailable" in reason for reason in work_order_risk(order))


def test_scheduler_spans_weekend_and_holiday(engineering, user):
    # A one-hour shift with no break forces the operation to span several
    # working days, skipping the weekend and an explicit holiday on the way.
    start = next_monday()
    friday = start - timedelta(days=3)
    assert friday.weekday() == 4
    masters.write_master(
        Holiday, {"date": (friday + timedelta(days=3)).date(), "name": "Holiday"}, user=user
    )
    shift = masters.write_master(
        Shift,
        {
            "code": "SHORT",
            "name": "Short",
            "start_time": time(8),
            "end_time": time(9),
            "break_minutes": 0,
        },
        user=user,
    )
    masters.write_master(
        WorkingCalendar, {"working_weekdays": [0, 1, 2, 3, 4], "active_shifts": [shift]}, user=user
    )
    machine = masters.write_master(
        Machine,
        {"code": "MS", "name": "Short machine", "work_centre": engineering["centre"]},
        user=user,
    )
    doc_routing = routing_service.write_routing({"item": engineering["parent"]}, user=user)
    routing_service.write_operation(
        {
            "routing": doc_routing,
            "sequence": 10,
            "name": "Draw",
            "work_centre": engineering["centre"],
            "setup_minutes": 0,
            "run_minutes_per_unit": Decimal("150"),
            "default_machine": machine,
        },
        user=user,
    )
    routing_service.activate_routing(doc_routing, user=user)
    doc_bom = bom_service.write_bom(
        {
            "item": engineering["parent"],
            "base_quantity": Decimal(1),
            "base_uom": engineering["kg"],
            "routing": doc_routing,
        },
        user=user,
    )
    bom_service.write_line(
        {
            "bom": doc_bom,
            "component": engineering["raw"],
            "quantity": Decimal(2),
            "uom": engineering["kg"],
        },
        user=user,
    )
    bom_service.activate_bom(doc_bom, user=user)
    row = requests.create_request(
        source_type="SO",
        source_id=13,
        source_line_id=1,
        item_id=engineering["parent"].pk,
        qty=Decimal("1"),
        uom_id=engineering["kg"].pk,
        required_by=date(2099, 1, 1),
        user=user,
    )
    order = planning.plan_request(
        row, [{"qty": Decimal("1"), "planned_start": friday}], user=user, version=row.version
    )[0]
    operation = order.operations.get()
    # Friday 60 min + (Sat/Sun off, Monday is a holiday) Tuesday 60 min + Wednesday 30 min.
    tuesday = friday + timedelta(days=4)
    wednesday = friday + timedelta(days=5)
    assert operation.planned_end == datetime.combine(wednesday.date(), time(8, 30), DUBAI)
    bookings = list(
        MachineBooking.objects.active().filter(wo_operation=operation).order_by("period")
    )
    assert len(bookings) == 3
    assert bookings[0].period.lower.astimezone(DUBAI).date() == friday.date()
    assert bookings[1].period.lower.astimezone(DUBAI).date() == tuesday.date()
    assert bookings[2].period.lower.astimezone(DUBAI).date() == wednesday.date()


@pytest.mark.django_db(transaction=True)
def test_machine_booking_exclusion_constraint_prevents_double_booking(plan_setup, user):
    row = make(plan_setup, user, source_id=14, qty="1")
    order = planning.plan_request(
        row,
        [{"qty": Decimal("1"), "planned_start": plan_setup["start"]}],
        user=user,
        version=row.version,
    )[0]
    operation = order.operations.get()
    # Pick a slot well clear of the one already booked by plan_request.
    free_start = plan_setup["start"] + timedelta(hours=3)
    period = DateTimeTZRange(free_start, free_start + timedelta(minutes=5), "[)")
    results = []

    def attempt(_):
        close_old_connections()
        try:
            with db_transaction.atomic():
                MachineBooking(
                    machine=plan_setup["machine"], wo_operation=operation, period=period
                ).save(user=user)
            results.append("ok")
        except IntegrityError:
            results.append("conflict")
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(attempt, range(2)))
    assert sorted(results) == ["conflict", "ok"]


def test_cancel_request_cancellation_cascade(plan_setup, user):
    row = make(plan_setup, user, source_id=15, qty="2")
    order = planning.plan_request(
        row,
        [{"qty": Decimal("2"), "planned_start": plan_setup["start"]}],
        user=user,
        version=row.version,
    )[0]
    operation = order.operations.get()
    operation.status = "RUNNING"
    operation.save(user=user)
    with pytest.raises(DomainError) as exc:
        public.cancel_production_request(
            source_type="SO", source_id=15, source_line_id=1, reason="test", user=user
        )
    assert exc.value.error_code == "work_orders_started"
    operation.status = "PENDING"
    operation.save(user=user)
    results = public.cancel_production_request(
        source_type="SO", source_id=15, source_line_id=1, reason="no longer needed", user=user
    )
    assert results[0].status == "CANCELLED"
    order.refresh_from_db()
    assert order.status == "CANCELLED"
    assert (
        MachineBooking.objects.filter(wo_operation__work_order=order, is_active=True).count() == 0
    )


def test_hold_and_resume_request(plan_setup, user):
    from ..services import workflow

    row = make(plan_setup, user, source_id=16, qty="1")
    held = workflow.hold_request(row, reason="awaiting approval", user=user)
    assert held.status == "ON_HOLD"
    with pytest.raises(DomainError):
        workflow.hold_request(held, reason="again", user=user)
    resumed = workflow.resume_request(held, user=user)
    assert resumed.status == "NEW"


def test_short_close_requires_closed_work_orders(plan_setup, user):
    from ..services import workflow

    row = make(plan_setup, user, source_id=17, qty="1")
    order = planning.plan_request(
        row,
        [{"qty": Decimal("1"), "planned_start": plan_setup["start"]}],
        user=user,
        version=row.version,
    )[0]
    row.refresh_from_db()
    with pytest.raises(DomainError) as exc:
        workflow.short_close_request(row, reason="shortage", user=user)
    assert exc.value.error_code == "work_orders_open"
    workflow.cancel_work_order(order, reason="not needed", user=user)
    row.refresh_from_db()
    row.status = "IN_PROGRESS"
    row.save(user=user)
    closed = workflow.short_close_request(row, reason="shortage", user=user)
    assert closed.status == "SHORT_CLOSED"


def test_api_create_plan_cancel_and_permission_denial(plan_setup, user):
    client = APIClient()
    client.force_authenticate(user)
    payload = {
        "source_type": "SO",
        "source_id": 20,
        "source_line_id": 1,
        "item": plan_setup["parent"].pk,
        "qty": "3",
        "uom": plan_setup["kg"].pk,
        "required_by": "2099-01-01",
        "priority": "NORMAL",
    }
    created = client.post(
        "/api/v1/production/requests/", payload, format="json", HTTP_IDEMPOTENCY_KEY="create-1"
    )
    assert created.status_code == 201, created.data
    request_id = created.data["id"]

    viewer = APIClient()
    viewer.force_authenticate(permission_user("viewer@example.test", codes=["production.view"]))
    denied = viewer.post(
        f"/api/v1/production/requests/{request_id}/plan/",
        {"version": created.data["version"], "splits": [{"qty": "3"}]},
        format="json",
    )
    assert denied.status_code == 403

    plan_body = {
        "version": created.data["version"],
        "splits": [{"qty": "3", "planned_start": plan_setup["start"].isoformat()}],
    }
    planned = client.post(
        f"/api/v1/production/requests/{request_id}/plan/",
        plan_body,
        format="json",
        HTTP_IDEMPOTENCY_KEY="plan-1",
    )
    assert planned.status_code == 201, planned.data
    replay = client.post(
        f"/api/v1/production/requests/{request_id}/plan/",
        plan_body,
        format="json",
        HTTP_IDEMPOTENCY_KEY="plan-1",
    )
    assert replay.data == planned.data

    detail = client.get(f"/api/v1/production/requests/{request_id}/")
    stale_cancel = client.post(
        f"/api/v1/production/requests/{request_id}/cancel/",
        {"version": 1, "reason": "x"},
        format="json",
    )
    assert stale_cancel.status_code == 409
    cancel = client.post(
        f"/api/v1/production/requests/{request_id}/cancel/",
        {"version": detail.data["version"], "reason": "no longer needed"},
        format="json",
        HTTP_IDEMPOTENCY_KEY="cancel-1",
    )
    assert cancel.status_code == 200, cancel.data
    assert cancel.data["status"] == "CANCELLED"


def test_capacity_api_returns_utilisation_per_day(plan_setup, user):
    client = APIClient()
    client.force_authenticate(user)
    row = make(plan_setup, user, source_id=21, qty="1")
    planning.plan_request(
        row,
        [{"qty": Decimal("1"), "planned_start": plan_setup["start"]}],
        user=user,
        version=row.version,
    )
    date_from = plan_setup["start"].date().isoformat()
    date_to = (plan_setup["start"].date() + timedelta(days=1)).isoformat()
    url = (
        f"/api/v1/production/work-orders/capacity/"
        f"?work_centre_ids={plan_setup['centre'].pk}&date_from={date_from}&date_to={date_to}"
    )
    response = client.get(url)
    assert response.status_code == 200, response.data
    rows = {row["date"]: row for row in response.data}
    assert rows[date_from]["work_centre_id"] == plan_setup["centre"].pk
    assert Decimal(rows[date_from]["booked_minutes"]) == Decimal("11")
