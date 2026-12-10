from datetime import datetime, time, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

import pytest
from django.utils import timezone
from rest_framework.exceptions import ValidationError
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import permission_user
from apps.core.exceptions import DomainError
from apps.core.models import AuditLog

from ..models import (
    BOM,
    Holiday,
    IdempotencyRecord,
    Machine,
    ReasonCode,
    Routing,
    Shift,
    WorkCentre,
    WorkingCalendar,
)
from ..services import bom, masters, routing
from ..signals import production_status_changed
from .test_engineering import make_bom

pytestmark = pytest.mark.django_db

PATHS = [
    "masters/work-centres",
    "masters/machines",
    "masters/operators",
    "masters/shifts",
    "masters/calendars",
    "masters/holidays",
    "masters/reason-codes",
    "routings",
    "routing-operations",
    "boms",
    "bom-lines",
]


@pytest.mark.parametrize("path", PATHS)
def test_permissions_on_every_resource(user, path):
    url = f"/api/v1/production/{path}/"
    client = APIClient()
    assert client.get(url).status_code == 401
    client.force_authenticate(permission_user("none@example.test", codes=[]))
    assert client.get(url).status_code == 403
    client.force_authenticate(permission_user("read@example.test", codes=["production.view"]))
    assert client.get(url).status_code == 200
    assert client.post(url, {}, format="json").status_code == 403


@pytest.mark.parametrize(
    "from_status,to_status",
    [(old, new) for old in Machine.Status.values for new in Machine.Status.values],
)
def test_machine_transition_table(engineering, user, from_status, to_status):
    machine = Machine.objects.create(
        code="M", name="Machine", work_centre=engineering["centre"], status=from_status
    )
    reason = ReasonCode.objects.create(code="FAULT", name="Fault", category="DOWNTIME")
    if to_status not in masters.ALLOWED_TRANSITIONS[from_status]:
        with pytest.raises(DomainError) as failure:
            masters.set_machine_status(machine, to_status, reason, user=user)
        assert failure.value.error_code == "invalid_transition"
        assert not machine.status_logs.exists()
    else:
        result = masters.set_machine_status(machine, to_status, reason, user=user)
        assert result.status == to_status
        assert result.is_active is (to_status != "RETIRED")
        assert AuditLog.objects.filter(
            target_type="production.Machine", target_id=str(machine.pk)
        ).exists()


@pytest.mark.parametrize("kind", ["bom", "routing"])
def test_activation_requires_separate_permission(engineering, user, kind):
    document = (
        make_bom(engineering, user)
        if kind == "bom"
        else routing.write_routing({"item": engineering["parent"]}, user=user)
    )
    client = APIClient()
    client.force_authenticate(
        permission_user("editor@example.test", codes=[f"{kind}.edit", "production.view"])
    )
    url = f"/api/v1/production/{'boms' if kind == 'bom' else 'routings'}/{document.pk}/activate/"
    assert client.post(url, {"version": document.version}, format="json").status_code == 403


def test_aggregation_across_levels_without_intermediate_rounding(engineering, user):
    child = make_bom(engineering, user, parent="child", qty="0.0001", base="3")
    bom.activate_bom(child, user=user)
    parent = make_bom(engineering, user, component="child", qty="1")
    bom.write_line(
        {
            "bom": parent,
            "component": engineering["raw"],
            "quantity": Decimal("0.0001"),
            "uom": engineering["kg"],
        },
        user=user,
    )
    rows = bom.explode_bom(parent.item_id, Decimal("1"), bom_id=parent.pk, multi_level=True)
    assert len(rows) == 1
    assert rows[0].qty_base == Decimal("0.01")


def test_self_nonstockable_and_inactive_components(engineering, user):
    document = make_bom(engineering, user)
    line = document.lines.get()
    with pytest.raises(ValidationError):
        bom.write_line({"component": engineering["parent"]}, instance=line, user=user)
    engineering["raw"].is_active = False
    engineering["raw"].save()
    with pytest.raises(ValidationError):
        bom.activate_bom(document, user=user)
    engineering["child"].item_type.is_stocked = False
    engineering["child"].item_type.save()
    with pytest.raises(ValidationError):
        bom.write_line({"component": engineering["child"]}, instance=line, user=user)


def test_routing_machine_centre_and_bom_operation(engineering, user):
    other = WorkCentre.objects.create(code="OTHER", name="Other")
    machine = Machine.objects.create(code="M", name="Machine", work_centre=other)
    route = routing.write_routing({"item": engineering["parent"]}, user=user)
    data = {
        "routing": route,
        "name": "Draw",
        "sequence": 10,
        "work_centre": engineering["centre"],
        "run_minutes_per_unit": Decimal(1),
    }
    with pytest.raises(ValidationError):
        routing.write_operation({**data, "default_machine": machine}, user=user)
    routing.write_operation(data, user=user)
    document = make_bom(engineering, user)
    bom.write_bom({"routing": route}, instance=document, user=user)
    with pytest.raises(ValidationError):
        bom.activate_bom(document, user=user)
    with pytest.raises(ValidationError):
        bom.write_line({"operation_sequence": 20}, instance=document.lines.get(), user=user)


def test_calendar_holiday_clips_previous_night(engineering, user):
    shift = masters.write_master(
        Shift,
        {
            "code": "C",
            "name": "Night",
            "start_time": time(22),
            "end_time": time(6),
            "break_minutes": 30,
        },
        user=user,
    )
    masters.write_master(WorkingCalendar, {"active_shifts": [shift]}, user=user)
    masters.write_master(
        Holiday, {"date": datetime(2026, 12, 8).date(), "name": "Closed"}, user=user
    )
    tz = ZoneInfo("Asia/Dubai")
    windows = masters.working_windows(
        engineering["centre"],
        datetime(2026, 12, 7, 22, tzinfo=tz),
        datetime(2026, 12, 8, 6, tzinfo=tz),
    )
    assert sum((b - a for a, b in windows), timedelta()) == timedelta(hours=2)


@pytest.mark.parametrize("minutes", [480, 481, 1440])
def test_invalid_shift_break(user, minutes):
    with pytest.raises(ValidationError):
        masters.write_master(
            Shift,
            {
                "code": "A",
                "name": "Day",
                "start_time": time(6),
                "end_time": time(14),
                "break_minutes": minutes,
            },
            user=user,
        )


def test_idempotency_expiry(user):
    client = APIClient()
    client.force_authenticate(user)
    path = "/api/v1/production/masters/work-centres/"
    first = client.post(
        path, {"code": "ONE", "name": "One"}, format="json", HTTP_IDEMPOTENCY_KEY="expired"
    )
    assert first.status_code == 201
    row = IdempotencyRecord.objects.get()
    row.created_at = timezone.now() - timedelta(hours=25)
    row.save()
    second = client.post(
        path, {"code": "TWO", "name": "Two"}, format="json", HTTP_IDEMPOTENCY_KEY="expired"
    )
    assert second.status_code == 201
    assert first.data["id"] != second.data["id"]


def test_machine_api_replays_status_action_and_preserves_status_clock(engineering, user):
    machine = masters.write_master(
        Machine,
        {
            "code": "CLOCK",
            "name": "Clock test",
            "work_centre": engineering["centre"],
        },
        user=user,
    )
    client = APIClient()
    client.force_authenticate(user)
    path = f"/api/v1/production/masters/machines/{machine.pk}/"
    initial = client.get(path).data
    changed = client.patch(path, {"version": initial["version"], "name": "Renamed"}, format="json")
    assert changed.status_code == 200
    assert changed.data["status_since"] == initial["status_since"]
    body = {"version": changed.data["version"], "to": "RUNNING"}
    first = client.post(f"{path}change-status/", body, format="json", HTTP_IDEMPOTENCY_KEY="start")
    second = client.post(f"{path}change-status/", body, format="json", HTTP_IDEMPOTENCY_KEY="start")
    assert first.status_code == 200, first.data
    assert first.data == second.data
    assert machine.status_logs.count() == 2


def test_inactive_draft_requires_restore_before_activation(engineering, user):
    document = make_bom(engineering, user)
    client = APIClient()
    client.force_authenticate(user)
    path = f"/api/v1/production/boms/{document.pk}/"
    response = client.post(f"{path}deactivate/", {"version": document.version}, format="json")
    assert response.status_code == 200, response.data
    response = client.post(f"{path}activate/", {"version": response.data["version"]}, format="json")
    assert response.status_code == 400
    document.refresh_from_db()
    response = client.post(f"{path}restore/", {"version": document.version}, format="json")
    assert response.status_code == 200, response.data
    assert response.data["status"] == "DRAFT"
    assert response.data["is_active"] is True


def test_status_signal_is_delivered_after_commit(
    engineering, user, django_capture_on_commit_callbacks
):
    received = []

    def receiver(sender, **kwargs):
        received.append(kwargs)

    production_status_changed.connect(receiver, weak=False)
    try:
        machine = masters.write_master(
            Machine,
            {"code": "EVENT", "name": "Event", "work_centre": engineering["centre"]},
            user=user,
        )
        with django_capture_on_commit_callbacks(execute=True):
            masters.set_machine_status(machine, "RUNNING", user=user)
            assert received == []
        assert len(received) == 1
        assert received[0]["to_status"] == "RUNNING"
        assert received[0]["document_id"] == machine.pk
    finally:
        production_status_changed.disconnect(receiver)


@pytest.mark.parametrize("model,writer", [(BOM, bom.write_bom), (Routing, routing.write_routing)])
@pytest.mark.parametrize("state", ["ACTIVE", "ARCHIVED"])
def test_nondraft_read_only(engineering, user, model, writer, state):
    data = {"item": engineering["parent"]}
    if model is BOM:
        data.update(base_quantity=Decimal(1), base_uom=engineering["kg"])
    row = writer(data, user=user)
    row.status = state
    row.save()
    with pytest.raises(DomainError):
        writer({"notes": "must fail"}, instance=row, user=user)
