from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

import pytest
from django.db import close_old_connections
from rest_framework.exceptions import ValidationError
from rest_framework.test import APIClient

from apps.catalog.models import Item, UomConversion
from apps.core.exceptions import DomainError, VersionConflict

from ..contracts import ProductionRequestResult
from ..exceptions import NoActiveBOM
from ..models import (
    BOM,
    Machine,
    MachineStatusLog,
    ReasonCode,
    Routing,
    Shift,
    StatusHistory,
    WorkingCalendar,
)
from ..services import bom, masters, public, routing

pytestmark = pytest.mark.django_db


def make_bom(e, user, *, parent="parent", component="raw", base="1", qty="2", scrap="0"):
    document = bom.write_bom(
        {"item": e[parent], "base_quantity": Decimal(base), "base_uom": e["kg"]}, user=user
    )
    bom.write_line(
        {
            "bom": document,
            "component": e[component],
            "quantity": Decimal(qty),
            "uom": e["kg"],
            "scrap_pct": Decimal(scrap),
        },
        user=user,
    )
    return document


@pytest.mark.parametrize("quantity", ["1", "0.5", "1000", "0.3333"])
def test_explosion_rounds_up_only_at_end(engineering, user, quantity):
    document = make_bom(engineering, user, base="3", qty="2", scrap="5")
    bom.activate_bom(document, user=user)
    requirement = bom.explode_bom(engineering["parent"].pk, Decimal(quantity))[0]
    expected = (Decimal(quantity) / 3 * 2 * Decimal("1.05")).quantize(
        Decimal("0.01"), rounding="ROUND_CEILING"
    )
    assert requirement.qty_base == expected


def test_coil_conversion_and_missing_conversion(engineering, user):
    document = make_bom(engineering, user)
    line = document.lines.get()
    with pytest.raises(ValidationError, match="WIRE.*COIL.*KG"):
        bom.write_line({"uom": engineering["coil"]}, user=user, instance=line)
    UomConversion.objects.create(
        from_uom=engineering["coil"], to_uom=engineering["kg"], factor=Decimal("250")
    )
    bom.write_line({"uom": engineering["coil"]}, user=user, instance=line)
    assert bom.explode_bom(engineering["parent"].pk, Decimal("1"), bom_id=document.pk)[
        0
    ].qty_base == Decimal("500.00")


def test_multi_level_and_cycle(engineering, user):
    child = make_bom(engineering, user, parent="child", qty="3")
    bom.activate_bom(child, user=user)
    parent = make_bom(engineering, user, component="child", qty="2")
    bom.activate_bom(parent, user=user)
    leaf = bom.explode_bom(engineering["parent"].pk, Decimal("1"), multi_level=True)[0]
    assert leaf.qty_base == Decimal("6")
    assert leaf.level == 2
    assert leaf.path == (engineering["parent"].pk, engineering["child"].pk, engineering["raw"].pk)
    candidate = bom.copy_bom(child, user=user)
    with pytest.raises(ValidationError, match="cycle"):
        bom.write_line(
            {
                "bom": candidate,
                "component": engineering["parent"],
                "quantity": Decimal(1),
                "uom": engineering["kg"],
            },
            user=user,
        )


def test_copy_activate_archives_and_version_conflict(engineering, user):
    first = make_bom(engineering, user)
    bom.activate_bom(first, user=user)
    second = bom.copy_bom(first, user=user)
    assert second.revision == 2
    assert second.lines.count() == 1
    with pytest.raises(VersionConflict):
        bom.activate_bom(second, user=user, version=99)
    bom.activate_bom(second, user=user)
    first.refresh_from_db()
    assert first.status == "ARCHIVED"
    assert BOM.objects.filter(item=first.item, status="ACTIVE").count() == 1
    assert StatusHistory.objects.filter(document_type="bom").count() == 3
    with pytest.raises(DomainError):
        bom.write_bom({"notes": "forbidden"}, user=user, instance=first)


@pytest.mark.parametrize(
    "field,value",
    [("quantity", "0"), ("quantity", "-1"), ("scrap_pct", "100"), ("scrap_pct", "-0.1")],
)
def test_line_validation(engineering, user, field, value):
    document = make_bom(engineering, user)
    with pytest.raises(ValidationError):
        bom.write_line({field: Decimal(value)}, user=user, instance=document.lines.get())


def test_no_active_bom(engineering):
    with pytest.raises(NoActiveBOM):
        bom.explode_bom(engineering["parent"].pk, Decimal(1))


def test_maximum_bom_depth(engineering, user):
    previous = engineering["raw"]
    for depth in range(1, 12):
        item = Item.objects.create(
            ref=f"DEPTH-{depth}",
            code=f"DEPTH-{depth}",
            name="Assembly",
            item_type=engineering["parent"].item_type,
            base_uom=engineering["kg"],
            sales_uom=engineering["kg"],
        )
        document = bom.write_bom(
            {"item": item, "base_quantity": Decimal(1), "base_uom": engineering["kg"]}, user=user
        )
        data = {
            "bom": document,
            "component": previous,
            "quantity": Decimal(1),
            "uom": engineering["kg"],
        }
        if depth == 11:
            with pytest.raises(ValidationError, match="depth"):
                bom.write_line(data, user=user)
        else:
            bom.write_line(data, user=user)
            bom.activate_bom(document, user=user)
        previous = item


def test_machine_reasons_and_timeline(engineering, user):
    machine = masters.write_master(
        Machine, {"code": "M1", "name": "Machine", "work_centre": engineering["centre"]}, user=user
    )
    with pytest.raises(ValidationError):
        masters.set_machine_status(machine, "BREAKDOWN", user=user)
    reason = masters.write_master(
        ReasonCode,
        {"code": "FAULT", "name": "Fault", "category": "DOWNTIME", "requires_note": True},
        user=user,
    )
    with pytest.raises(ValidationError):
        masters.set_machine_status(machine, "BREAKDOWN", reason, user=user)
    machine = masters.set_machine_status(machine, "BREAKDOWN", reason, "Motor fault", user=user)
    machine = masters.set_machine_status(machine, "AVAILABLE", user=user)
    assert MachineStatusLog.objects.filter(machine=machine, ended_at__isnull=True).count() == 1
    assert MachineStatusLog.objects.filter(machine=machine, ended_at__isnull=False).count() == 2
    with pytest.raises(DomainError):
        masters.set_master_active(
            engineering["centre"], False, version=engineering["centre"].version, user=user
        )


def test_night_shift_windows_and_break(engineering, user):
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
    masters.write_master(
        WorkingCalendar, {"working_weekdays": [0, 1, 2, 3, 4], "active_shifts": [shift]}, user=user
    )
    tz = ZoneInfo("Asia/Dubai")
    windows = masters.working_windows(
        engineering["centre"],
        datetime(2026, 12, 7, 22, tzinfo=tz),
        datetime(2026, 12, 8, 6, tzinfo=tz),
    )
    assert sum((end - start for start, end in windows), timedelta()) == timedelta(
        hours=7, minutes=30
    )
    assert len(windows) == 2
    with pytest.raises(DomainError):
        masters.set_master_active(shift, False, version=shift.version, user=user)


def test_routing_operations_lifecycle(engineering, user):
    document = routing.write_routing({"item": engineering["parent"]}, user=user)
    with pytest.raises(ValidationError):
        routing.activate_routing(document, user=user)
    routing.write_operation(
        {
            "routing": document,
            "sequence": 10,
            "name": "Draw",
            "work_centre": engineering["centre"],
            "run_minutes_per_unit": Decimal("0.1"),
        },
        user=user,
    )
    routing.activate_routing(document, user=user)
    clone = routing.copy_routing(document, user=user)
    assert clone.revision == 2
    assert clone.operations.count() == 1
    routing.activate_routing(clone, user=user)
    document.refresh_from_db()
    assert document.status == "ARCHIVED"


def test_public_stub_return_type(engineering, user):
    result = public.create_production_request(
        source_type="SO",
        source_id=1,
        source_line_id=None,
        item_id=engineering["parent"].pk,
        qty=Decimal("2"),
        uom_id=engineering["kg"].pk,
        required_by=date(2026, 12, 8),
        user=user,
    )
    assert isinstance(result, ProductionRequestResult)
    assert result.status == "STUB"
    assert result.qty_base == Decimal(2)
    assert public.get_production_status(source_type="SO", source_id=1) == []
    assert (
        public.cancel_production_request(
            source_type="SO", source_id=1, source_line_id=None, reason="test", user=user
        )
        == []
    )


def test_api_idempotency_and_optimistic_lock(user):
    client = APIClient()
    client.force_authenticate(user)
    url = "/api/v1/production/masters/work-centres/"
    first = client.post(
        url, {"code": "WC", "name": "Centre"}, format="json", HTTP_IDEMPOTENCY_KEY="submit-1"
    )
    assert first.status_code == 201, first.data
    second = client.post(
        url, {"code": "WC", "name": "Centre"}, format="json", HTTP_IDEMPOTENCY_KEY="submit-1"
    )
    assert first.data == second.data
    mismatch = client.post(
        url, {"code": "WC", "name": "Other"}, format="json", HTTP_IDEMPOTENCY_KEY="submit-1"
    )
    assert mismatch.status_code == 409
    response = client.patch(
        f"{url}{first.data['id']}/", {"name": "Edit", "version": 999}, format="json"
    )
    assert response.status_code == 409
    assert response.data["error"]["code"] == "version_conflict"


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("kind", ["bom", "routing"])
def test_activation_race_exactly_one_active(engineering, user, kind):
    if kind == "bom":
        first = make_bom(engineering, user)
        second = bom.copy_bom(first, user=user)
        activate, model = bom.activate_bom, BOM
    else:
        first = routing.write_routing({"item": engineering["parent"]}, user=user)
        routing.write_operation(
            {
                "routing": first,
                "sequence": 10,
                "name": "Run",
                "work_centre": engineering["centre"],
                "run_minutes_per_unit": Decimal(1),
            },
            user=user,
        )
        second = routing.copy_routing(first, user=user)
        activate, model = routing.activate_routing, Routing

    def run(row):
        close_old_connections()
        try:
            activate(row, user=user)
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(run, [first, second]))
    assert model.objects.filter(item=engineering["parent"], status="ACTIVE").count() == 1
    assert model.objects.filter(item=engineering["parent"], status="ARCHIVED").count() == 1
