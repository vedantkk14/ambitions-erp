from datetime import datetime, time, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

import pytest

from apps.accounts.services import sync_permissions
from apps.accounts.tests.helpers import permission_user
from apps.catalog.models import Item, ItemType, UnitOfMeasure

from ..models import Machine, Shift, WorkCentre, WorkingCalendar
from ..services import bom as bom_service
from ..services import masters
from ..services import routing as routing_service

DUBAI = ZoneInfo("Asia/Dubai")


def next_monday(hour=8):
    today = timezone_localdate()
    ahead = (7 - today.weekday()) % 7 or 7
    return datetime.combine(today + timedelta(days=ahead), time(hour), DUBAI)


def timezone_localdate():
    from django.utils import timezone

    return timezone.localdate(timezone=DUBAI)


@pytest.fixture
def user(db):
    sync_permissions()
    return permission_user(
        "production@example.test",
        codes=[
            "production.view",
            "production.masters.edit",
            "production.machines",
            "bom.edit",
            "bom.activate",
            "routing.edit",
            "routing.activate",
            "production_request.create",
            "production_request.cancel",
            "production.plan",
            "work_order.hold",
            "work_order.release",
            "work_order.release_short",
            "work_order.close",
            "job_card.execute",
            "material.request",
            "material.issue",
            "material.over_issue",
            "material.return",
            "output.record",
            "qc.inspect",
            "qc.override",
            "production.cost",
        ],
    )


@pytest.fixture(autouse=True)
def _reset_integration_fakes():
    from ..integrations import inventory, purchase

    inventory.FAKE_STOCK.clear()
    purchase.FAKE_OPEN_REQUISITIONS.clear()
    yield
    inventory.FAKE_STOCK.clear()
    purchase.FAKE_OPEN_REQUISITIONS.clear()


@pytest.fixture
def engineering(user):
    kg = UnitOfMeasure.objects.create(
        code="KG", name="Kilogram", symbol="kg", category="weight", decimals=2
    )
    coil = UnitOfMeasure.objects.create(
        code="COIL", name="Coil", symbol="coil", category="count", decimals=0
    )
    produced = ItemType.objects.create(code="FG", name="Finished", can_produce=True)
    raw = ItemType.objects.create(code="RM", name="Raw", can_produce=False)

    def item(code, kind=produced):
        return Item.objects.create(
            ref=code,
            code=code,
            name=code,
            item_type=kind,
            base_uom=kg,
            sales_uom=kg,
            unit_price=Decimal(0),
        )

    return {
        "kg": kg,
        "coil": coil,
        "parent": item("PARENT"),
        "child": item("CHILD"),
        "raw": item("WIRE", raw),
        "centre": WorkCentre.objects.create(code="WD", name="Drawing"),
    }


@pytest.fixture
def plan_setup(engineering, user):
    start = next_monday()
    shift = masters.write_master(
        Shift,
        {
            "code": "DAY",
            "name": "Day",
            "start_time": time(8),
            "end_time": time(17),
            "break_minutes": 30,
        },
        user=user,
    )
    masters.write_master(
        WorkingCalendar, {"working_weekdays": [0, 1, 2, 3, 4], "active_shifts": [shift]}, user=user
    )
    machine = masters.write_master(
        Machine,
        {"code": "M1", "name": "Machine 1", "work_centre": engineering["centre"]},
        user=user,
    )
    doc_routing = routing_service.write_routing({"item": engineering["parent"]}, user=user)
    routing_service.write_operation(
        {
            "routing": doc_routing,
            "sequence": 10,
            "name": "Draw",
            "work_centre": engineering["centre"],
            "setup_minutes": 10,
            "run_minutes_per_unit": Decimal("1"),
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
    return {
        **engineering,
        "shift": shift,
        "machine": machine,
        "routing": doc_routing,
        "bom": doc_bom,
        "start": start,
    }


@pytest.fixture
def two_op_setup(engineering, user):
    start = next_monday()
    shift = masters.write_master(
        Shift,
        {
            "code": "DAY",
            "name": "Day",
            "start_time": time(8),
            "end_time": time(17),
            "break_minutes": 0,
        },
        user=user,
    )
    masters.write_master(
        WorkingCalendar, {"working_weekdays": [0, 1, 2, 3, 4], "active_shifts": [shift]}, user=user
    )
    machine_1 = masters.write_master(
        Machine,
        {"code": "M1", "name": "Draw machine", "work_centre": engineering["centre"]},
        user=user,
    )
    machine_2 = masters.write_master(
        Machine,
        {"code": "M2", "name": "Cut machine", "work_centre": engineering["centre"]},
        user=user,
    )
    doc_routing = routing_service.write_routing({"item": engineering["parent"]}, user=user)
    routing_service.write_operation(
        {
            "routing": doc_routing,
            "sequence": 10,
            "name": "Draw",
            "work_centre": engineering["centre"],
            "run_minutes_per_unit": Decimal("1"),
            "default_machine": machine_1,
        },
        user=user,
    )
    routing_service.write_operation(
        {
            "routing": doc_routing,
            "sequence": 20,
            "name": "Cut",
            "work_centre": engineering["centre"],
            "run_minutes_per_unit": Decimal("1"),
            "default_machine": machine_2,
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
            "operation_sequence": 10,
        },
        user=user,
    )
    bom_service.write_line(
        {
            "bom": doc_bom,
            "component": engineering["child"],
            "quantity": Decimal(3),
            "uom": engineering["kg"],
            "operation_sequence": 20,
        },
        user=user,
    )
    bom_service.activate_bom(doc_bom, user=user)
    return {
        **engineering,
        "shift": shift,
        "machine_1": machine_1,
        "machine_2": machine_2,
        "routing": doc_routing,
        "bom": doc_bom,
        "start": start,
    }
