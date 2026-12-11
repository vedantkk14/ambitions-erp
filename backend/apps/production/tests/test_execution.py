"""Milestone C: material requests, release, job cards, issue/return and WIP."""

from concurrent.futures import ThreadPoolExecutor
from datetime import date
from decimal import Decimal

import pytest
from django.db import close_old_connections
from rest_framework.exceptions import ValidationError

from apps.accounts.tests.helpers import permission_user
from apps.catalog.models import Item
from apps.core.exceptions import DomainError
from apps.core.models import Location
from apps.inventory import services as inventory_services

from ..integrations import inventory, purchase
from ..models import (
    JobCard,
    Machine,
    MachineStatusLog,
    Operator,
    ReasonCode,
    WorkCentre,
)
from ..services import execution, masters, materials, planning, requests

pytestmark = pytest.mark.django_db


def stock_location(code="YARD"):
    return Location.objects.get_or_create(
        code=code, defaults={"name": code, "location_type": "STORE"}
    )[0]


def add_stock(item_id, qty):
    """Post a real stock adjustment so `inventory.get_available` sees it for real."""
    inventory_services.post_movement(
        item=Item.objects.get(pk=item_id),
        location=stock_location(),
        qty=Decimal(qty),
        movement_type="ADJUSTMENT",
        source_type="TEST",
        source_id="T",
    )


def make_request(setup, user, *, source_id, qty="2"):
    return requests.create_request(
        source_type="SO",
        source_id=source_id,
        source_line_id=1,
        item_id=setup["parent"].pk,
        qty=Decimal(qty),
        uom_id=setup["kg"].pk,
        required_by=date(2099, 1, 1),
        user=user,
    )


def make_work_order(setup, user, *, source_id, qty="2"):
    row = make_request(setup, user, source_id=source_id, qty=qty)
    return planning.plan_request(
        row,
        [{"qty": Decimal(qty), "planned_start": setup["start"]}],
        user=user,
        version=row.version,
    )[0]


def reserve(mr, *, item_id, qty_available, user):
    """Make `qty_available` more real stock available for this item, then check/reserve."""
    add_stock(item_id, qty_available)
    return materials.check_and_reserve(mr, user=user)


def test_create_material_request_explodes_single_level(plan_setup, user):
    order = make_work_order(plan_setup, user, source_id=1, qty="2")
    mr = materials.create_material_request(order, user=user)
    line = mr.lines.get()
    assert line.item_id == plan_setup["raw"].pk
    assert line.required_base == Decimal("4.00")
    assert mr.status == "SUBMITTED"
    # Calling it again for the same WO returns the existing MR (one per WO).
    assert materials.create_material_request(order, user=user).pk == mr.pk


def test_partial_availability_reserves_and_raises_single_pr(plan_setup, user):
    order = make_work_order(plan_setup, user, source_id=2, qty="10")
    mr = materials.create_material_request(order, user=user)
    line = mr.lines.get()
    mr = reserve(mr, item_id=line.item_id, qty_available="5", user=user)
    line.refresh_from_db()
    assert line.reserved_base == Decimal("5")
    assert line.shortage_base == Decimal("15")
    first_ref = line.purchase_ref
    assert first_ref
    pr = purchase.open_requisition_for(ref_type="MR", ref_id=mr.pk, ref_line_id=line.pk)
    assert pr["qty_base"] == Decimal("15")
    assert mr.status == "PARTIALLY_RESERVED"
    # Re-checking with nothing new available must not raise a second PR.
    materials.check_and_reserve(mr, user=user)
    assert (
        purchase.open_requisition_for(ref_type="MR", ref_id=mr.pk, ref_line_id=line.pk)["ref"]
        == first_ref
    )


def test_recheck_tops_up_after_grn_without_over_reserving(plan_setup, user):
    order = make_work_order(plan_setup, user, source_id=3, qty="10")
    mr = materials.create_material_request(order, user=user)
    line = mr.lines.get()
    mr = reserve(mr, item_id=line.item_id, qty_available="5", user=user)
    # Simulate a GRN adding plenty of stock, then re-check.
    add_stock(line.item_id, "100")
    mr = materials.check_and_reserve(mr, user=user)
    line.refresh_from_db()
    assert line.reserved_base == Decimal("20")
    assert line.shortage_base == Decimal("0")
    assert line.purchase_ref == ""
    assert purchase.open_requisition_for(ref_type="MR", ref_id=mr.pk, ref_line_id=line.pk) is None
    assert inventory.get_available(item_id=line.item_id) == Decimal("85")
    assert mr.status == "RESERVED"


def test_release_blocked_when_material_short(plan_setup, user):
    order = make_work_order(plan_setup, user, source_id=4, qty="2")
    materials.create_material_request(order, user=user)
    with pytest.raises(DomainError) as exc:
        execution.release_work_order(order, user=user)
    assert exc.value.error_code == "material_short"


def test_release_succeeds_when_fully_reserved(plan_setup, user):
    order = make_work_order(plan_setup, user, source_id=5, qty="2")
    mr = materials.create_material_request(order, user=user)
    line = mr.lines.get()
    reserve(mr, item_id=line.item_id, qty_available="100", user=user)
    released = execution.release_work_order(order, user=user)
    assert released.status == "RELEASED"
    cards = list(released.job_cards.order_by("operation__sequence"))
    assert len(cards) == 1
    assert cards[0].status == "READY"
    assert cards[0].number.startswith("JC-")


def test_release_short_requires_permission_and_first_operation_reserved(two_op_setup, user):
    order = make_work_order(two_op_setup, user, source_id=6, qty="2")
    mr = materials.create_material_request(order, user=user)
    first_line = mr.lines.get(operation_sequence=10)
    second_line = mr.lines.get(operation_sequence=20)
    # Only the first operation's material is available; the second gets no stock, so it's short.
    reserve(mr, item_id=first_line.item_id, qty_available="100", user=user)
    mr = materials.check_and_reserve(mr, user=user)
    second_line.refresh_from_db()
    assert second_line.reserved_base == Decimal("0")
    with pytest.raises(DomainError) as exc:
        execution.release_work_order(order, user=user, release_short=False)
    assert exc.value.error_code == "material_short"

    limited = permission_user(
        "no-short@example.test",
        codes=[
            "production.view",
            "production_request.create",
            "production.plan",
            "work_order.release",
        ],
    )
    with pytest.raises(DomainError) as exc:
        execution.release_work_order(order, user=limited, release_short=True)
    assert exc.value.error_code == "material_short"

    released = execution.release_work_order(order, user=user, release_short=True)
    assert released.status == "RELEASED"


def test_assign_job_card_validates_machine_and_operator(two_op_setup, user):
    order = make_work_order(two_op_setup, user, source_id=7, qty="2")
    mr = materials.create_material_request(order, user=user)
    for line in mr.lines.all():
        reserve(mr, item_id=line.item_id, qty_available="100", user=user)
    released = execution.release_work_order(order, user=user)
    card = released.job_cards.get(operation__sequence=10)

    other_centre = WorkCentre.objects.create(code="OTHER", name="Other centre")
    other_centre_machine = Machine.objects.create(code="M9", name="Other", work_centre=other_centre)
    with pytest.raises(ValidationError):
        execution.assign_job_card(card, machine=other_centre_machine, user=user)
    # machine_2 is in the same work centre, so swap to it to prove re-booking works.
    swapped = execution.assign_job_card(card, machine=two_op_setup["machine_2"], user=user)
    assert swapped.machine_id == two_op_setup["machine_2"].pk

    unskilled = Operator.objects.create(
        employee_code="OP1",
        full_name="Op One",
        primary_work_centre=two_op_setup["centre"],
        shift=two_op_setup["shift"],
    )
    with pytest.raises(ValidationError):
        execution.assign_job_card(card, operators=[unskilled], user=user)
    unskilled.skills.add(two_op_setup["centre"])
    assigned = execution.assign_job_card(card, operators=[unskilled], user=user)
    assert list(assigned.operators.all()) == [unskilled]


def _released_single_op_order(plan_setup, user, *, source_id):
    order = make_work_order(plan_setup, user, source_id=source_id, qty="2")
    mr = materials.create_material_request(order, user=user)
    reserve(mr, item_id=mr.lines.get().item_id, qty_available="100", user=user)
    released = execution.release_work_order(order, user=user)
    return released.job_cards.get()


def test_one_running_job_card_per_operator(plan_setup, user):
    machine_2 = masters.write_master(
        Machine, {"code": "M2", "name": "Machine 2", "work_centre": plan_setup["centre"]}, user=user
    )
    operator = Operator.objects.create(
        employee_code="OP2",
        full_name="Op Two",
        primary_work_centre=plan_setup["centre"],
        shift=plan_setup["shift"],
    )
    operator.skills.add(plan_setup["centre"])

    card_a = _released_single_op_order(plan_setup, user, source_id=8)
    execution.assign_job_card(card_a, operators=[operator], user=user)
    card_b = _released_single_op_order(plan_setup, user, source_id=18)
    execution.assign_job_card(card_b, machine=machine_2, operators=[operator], user=user)

    execution.start_job_card(card_a, user=user)
    card_b.refresh_from_db()
    with pytest.raises(DomainError) as exc:
        execution.start_job_card(card_b, user=user)
    assert exc.value.error_code == "operator_busy"


def test_one_running_job_card_per_machine(plan_setup, user):
    card_a = _released_single_op_order(plan_setup, user, source_id=28)
    card_b = _released_single_op_order(plan_setup, user, source_id=38)
    other_operator = Operator.objects.create(
        employee_code="OP3",
        full_name="Op Three",
        primary_work_centre=plan_setup["centre"],
        shift=plan_setup["shift"],
    )
    other_operator.skills.add(plan_setup["centre"])
    execution.assign_job_card(card_b, operators=[other_operator], user=user)

    execution.start_job_card(card_a, user=user)
    card_b.refresh_from_db()
    with pytest.raises(DomainError) as exc:
        execution.start_job_card(card_b, user=user)
    assert exc.value.error_code == "machine_busy"


def test_job_card_lifecycle_sets_wo_in_progress_and_machine_status(plan_setup, user):
    order = make_work_order(plan_setup, user, source_id=9, qty="2")
    mr = materials.create_material_request(order, user=user)
    line = mr.lines.get()
    reserve(mr, item_id=line.item_id, qty_available="100", user=user)
    released = execution.release_work_order(order, user=user)
    card = released.job_cards.get()
    execution.start_job_card(card, user=user)
    card.refresh_from_db()
    released.refresh_from_db()
    assert card.status == "RUNNING"
    assert released.status == "IN_PROGRESS"
    assert released.production_request.status == "IN_PROGRESS"
    assert card.machine.status == "RUNNING"
    assert card.time_logs.filter(ended_at__isnull=True).count() == 1

    downtime = masters.write_master(
        ReasonCode, {"code": "FAULT", "name": "Fault", "category": "DOWNTIME"}, user=user
    )
    execution.pause_job_card(card, reason_code=downtime, note="motor fault", user=user)
    card.refresh_from_db()
    assert card.status == "PAUSED"
    assert card.machine.status == "BREAKDOWN"
    assert card.time_logs.filter(ended_at__isnull=True).count() == 0
    assert MachineStatusLog.objects.filter(machine=card.machine, to_status="BREAKDOWN").exists()

    # The machine is still broken: resuming before it's fixed is refused.
    with pytest.raises(DomainError) as exc:
        execution.resume_job_card(card, user=user)
    assert exc.value.error_code == "machine_unavailable"
    masters.set_machine_status(card.machine, "AVAILABLE", user=user)
    execution.resume_job_card(card, user=user)
    card.refresh_from_db()
    assert card.status == "RUNNING"
    assert card.machine.status == "RUNNING"

    execution.complete_job_card(card, user=user)
    card.refresh_from_db()
    assert card.status == "DONE"
    assert card.machine.status == "AVAILABLE"


def test_complete_job_card_makes_next_operation_ready(two_op_setup, user):
    order = make_work_order(two_op_setup, user, source_id=10, qty="2")
    mr = materials.create_material_request(order, user=user)
    for line in mr.lines.all():
        reserve(mr, item_id=line.item_id, qty_available="100", user=user)
    released = execution.release_work_order(order, user=user)
    first = released.job_cards.get(operation__sequence=10)
    second = released.job_cards.get(operation__sequence=20)
    assert first.status == "READY"
    assert second.status == "PENDING"
    execution.start_job_card(first, user=user)
    execution.complete_job_card(first, user=user)
    second.refresh_from_db()
    assert second.status == JobCard.Status.READY


def test_issue_over_issue_tolerance_and_return_limits(plan_setup, user):
    order = make_work_order(plan_setup, user, source_id=11, qty="2")
    mr = materials.create_material_request(order, user=user)
    line = mr.lines.get()
    reserve(mr, item_id=line.item_id, qty_available="4", user=user)
    line.refresh_from_db()
    assert line.reserved_base == Decimal("4")

    limited = permission_user(
        "no-over@example.test",
        codes=["production.view", "material.issue"],
    )
    with pytest.raises(DomainError) as exc:
        materials.issue_material(line, Decimal("5"), user=limited)
    assert exc.value.error_code == "insufficient_reservation"

    with pytest.raises(ValidationError):
        materials.issue_material(line, Decimal("5"), user=user, reason="")

    # The tolerance allows issuing past what's reserved, but real stock still has to exist
    # for it: put a little more on the shelf for the 0.2 over-issue below.
    add_stock(line.item_id, "0.2")
    line = materials.issue_material(line, Decimal("4.2"), user=user, reason="slightly over")
    assert line.issued_base == Decimal("4.2")

    with pytest.raises(DomainError) as exc:
        materials.issue_material(line, Decimal("0.5"), user=user, reason="too much")
    assert exc.value.error_code == "over_issue_tolerance"

    with pytest.raises(ValidationError):
        materials.return_material(line, Decimal("10"), location=None, reason="", user=user)
    returned = materials.return_material(
        line, Decimal("1"), location=None, reason="excess", user=user
    )
    assert returned.returned_base == Decimal("1")
    assert materials.wip_base(returned) == Decimal("3.2")


@pytest.mark.django_db(transaction=True)
def test_concurrent_issue_for_last_reserved_qty_only_one_succeeds(plan_setup, user):
    order = make_work_order(plan_setup, user, source_id=12, qty="2")
    mr = materials.create_material_request(order, user=user)
    line = mr.lines.get()
    reserve(mr, item_id=line.item_id, qty_available="4", user=user)
    results = []

    def attempt(_):
        close_old_connections()
        try:
            materials.issue_material(line, Decimal("4"), user=user)
            results.append("ok")
        except (DomainError, ValidationError):
            results.append("blocked")
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(attempt, range(2)))
    assert sorted(results) == ["blocked", "ok"]
    line.refresh_from_db()
    assert line.issued_base == Decimal("4")


def test_cancel_released_work_order_cancels_job_cards_and_reservations(plan_setup, user):
    order = make_work_order(plan_setup, user, source_id=13, qty="2")
    mr = materials.create_material_request(order, user=user)
    line = mr.lines.get()
    reserve(mr, item_id=line.item_id, qty_available="100", user=user)
    released = execution.release_work_order(order, user=user)
    before_stock = inventory.get_available(item_id=line.item_id)

    from ..services import workflow

    cancelled = workflow.cancel_work_order(released, reason="not needed", user=user)
    assert cancelled.status == "CANCELLED"
    mr.refresh_from_db()
    assert mr.status == "CANCELLED"
    assert list(cancelled.job_cards.values_list("status", flat=True)) == ["CANCELLED"]
    assert inventory.get_available(item_id=line.item_id) == before_stock + Decimal("4.00")
