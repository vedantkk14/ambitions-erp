"""Milestone D: output/rejection, final QC, completion, status-to-sales and dashboard."""

from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal

import pytest
from django.db import close_old_connections
from rest_framework.exceptions import ValidationError

from apps.accounts.tests.helpers import permission_user
from apps.core.exceptions import DomainError

from ..integrations import inventory
from ..models import JobCard, Operator, QCChecklistParameter, ReasonCode
from ..selectors import pending_qc_qty
from ..services import completion, dashboard, execution, materials, output, qc, workflow
from ..signals import production_request_status_changed
from .test_execution import make_work_order, reserve

pytestmark = pytest.mark.django_db


def reason_code(user, category, code="R1"):
    from ..services import masters

    return masters.write_master(
        ReasonCode, {"code": code, "name": code, "category": category}, user=user
    )


def released_single_op(setup, user, *, source_id, qty="2", operators=None, start=True):
    order = make_work_order(setup, user, source_id=source_id, qty=qty)
    mr = materials.create_material_request(order, user=user)
    for line in mr.lines.all():
        reserve(mr, item_id=line.item_id, qty_available="1000", user=user)
    released = execution.release_work_order(order, user=user)
    for line in mr.lines.all():
        materials.issue_material(line, line.required_base, user=user)
    card = released.job_cards.get()
    if operators:
        execution.assign_job_card(card, operators=operators, user=user)
        card.refresh_from_db()
    if start:
        execution.start_job_card(card, user=user)
        card.refresh_from_db()
    return released, card


def test_record_output_enforces_flow_limit_on_first_operation(plan_setup, user):
    released, card = released_single_op(plan_setup, user, source_id=101, qty="2")
    row = output.record_output(card, good=Decimal("2"), user=user)
    assert row.good_base == Decimal("2")
    released.refresh_from_db()
    assert released.qty_good_base == Decimal("2")
    with pytest.raises(DomainError) as exc:
        output.record_output(card, good=Decimal("1"), user=user)
    assert exc.value.error_code == "flow_limit_exceeded"


def test_record_output_requires_reason_for_rejection_and_scrap(plan_setup, user):
    _, card = released_single_op(plan_setup, user, source_id=102, qty="10")
    with pytest.raises(ValidationError):
        output.record_output(card, rejected=Decimal("1"), user=user)
    rejection = reason_code(user, "REJECTION", "REJ1")
    row = output.record_output(
        card, good=Decimal("1"), rejected=Decimal("1"), rejected_reason=rejection, user=user
    )
    assert row.rejected_base == Decimal("1")


def test_flow_limit_uses_previous_operation_good_output(two_op_setup, user):
    order = make_work_order(two_op_setup, user, source_id=103, qty="2")
    mr = materials.create_material_request(order, user=user)
    for line in mr.lines.all():
        reserve(mr, item_id=line.item_id, qty_available="1000", user=user)
    released = execution.release_work_order(order, user=user)
    for line in mr.lines.all():
        materials.issue_material(line, line.required_base, user=user)
    first = released.job_cards.get(operation__sequence=10)
    second = released.job_cards.get(operation__sequence=20)
    execution.start_job_card(first, user=user)
    output.record_output(first, good=Decimal("2"), user=user)
    execution.complete_job_card(first, user=user)
    execution.start_job_card(second, user=user)
    with pytest.raises(DomainError) as exc:
        output.record_output(second, good=Decimal("3"), user=user)
    assert exc.value.error_code == "flow_limit_exceeded"
    row = output.record_output(second, good=Decimal("2"), user=user)
    assert row.good_base == Decimal("2")


@pytest.mark.django_db(transaction=True)
def test_flow_limit_race_never_exceeded(plan_setup, user):
    _, card = released_single_op(plan_setup, user, source_id=104, qty="2")
    results = []

    def attempt(_):
        close_old_connections()
        try:
            output.record_output(card, good=Decimal("1.5"), user=user)
            results.append("ok")
        except DomainError:
            results.append("blocked")
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(attempt, range(2)))
    assert sorted(results) == ["blocked", "ok"]


def test_dispose_rejection_rework_and_scrap(plan_setup, user):
    _, card = released_single_op(plan_setup, user, source_id=105, qty="10")
    rejection = reason_code(user, "REJECTION", "REJ2")
    scrap_reason = reason_code(user, "SCRAP", "SCR1")
    row = output.record_output(
        card,
        good=Decimal("5"),
        rejected=Decimal("2"),
        rejected_reason=rejection,
        scrap=Decimal("1"),
        scrap_reason=scrap_reason,
        user=user,
    )
    with pytest.raises(ValidationError):
        output.dispose_rejection(row, Decimal("5"), "REWORK", reason="too much", user=user)
    disposed = output.dispose_rejection(
        row, Decimal("1"), "REWORK", reason="rework it", rework_operation=card.operation, user=user
    )
    rework_card = JobCard.objects.get(rework_of=row.job_card)
    assert rework_card.is_rework is True
    assert rework_card.status == "READY"
    assert disposed.rejected_disposed_base == Decimal("1")
    disposed = output.dispose_rejection(
        disposed, Decimal("1"), "SCRAP", reason="scrap it", user=user
    )
    assert disposed.rejected_disposed_base == Decimal("2")


def test_correct_output_reverses_quantities_and_consumption(plan_setup, user):
    released, card = released_single_op(plan_setup, user, source_id=106, qty="10")
    mr = released.material_request
    line = mr.lines.get()
    row = output.record_output(card, good=Decimal("2"), user=user)
    line.refresh_from_db()
    released.refresh_from_db()
    consumed_before, good_before = line.consumed_base, released.qty_good_base
    correction = output.correct_output(row, reason="mis-keyed", user=user)
    assert correction.is_correction is True
    assert correction.good_base == Decimal("-2")
    line.refresh_from_db()
    released.refresh_from_db()
    assert line.consumed_base == consumed_before - Decimal("4")  # 2 kg wire per kg good
    assert released.qty_good_base == good_before - Decimal("2")
    # A corrected entry cannot be corrected again.
    with pytest.raises(DomainError):
        output.correct_output(row, reason="again", user=user)


def _checklist(user, item_type_id, *, mandatory=True):
    return QCChecklistParameter.objects.create(
        item_type_id=item_type_id,
        parameter="Diameter",
        min_value=Decimal("1"),
        max_value=Decimal("2"),
        mandatory=mandatory,
        created_by=user,
        updated_by=user,
    )


def test_create_qc_inspection_limits_to_pending_qty_and_builds_checklist(plan_setup, user):
    released, card = released_single_op(plan_setup, user, source_id=107, qty="2")
    _checklist(user, plan_setup["parent"].item_type_id)
    output.record_output(card, good=Decimal("2"), user=user)
    assert pending_qc_qty(released) == Decimal("2")
    with pytest.raises(ValidationError):
        qc.create_qc_inspection(released, Decimal("3"), user=user)
    inspection = qc.create_qc_inspection(released, Decimal("2"), user=user)
    assert inspection.results.count() == 1
    assert pending_qc_qty(released) == Decimal("0")


def test_complete_qc_inspection_split_must_sum(plan_setup, user):
    released, card = released_single_op(plan_setup, user, source_id=108, qty="2")
    output.record_output(card, good=Decimal("2"), user=user)
    inspection = qc.create_qc_inspection(released, Decimal("2"), user=user)
    with pytest.raises(ValidationError):
        qc.complete_qc_inspection(inspection, [], accepted=Decimal("1"), user=user)


def test_complete_qc_inspection_mandatory_failure_blocks_accept_without_override(plan_setup, user):
    released, card = released_single_op(plan_setup, user, source_id=109, qty="2")
    parameter = _checklist(user, plan_setup["parent"].item_type_id)
    output.record_output(card, good=Decimal("2"), user=user)
    inspection = qc.create_qc_inspection(released, Decimal("2"), user=user)
    result = inspection.results.get()
    reason_code(user, "SCRAP", "SCR2")
    no_override = permission_user(
        "no-override@example.test",
        codes=["production.view", "qc.inspect"],
    )
    with pytest.raises(DomainError) as exc:
        qc.complete_qc_inspection(
            inspection,
            [{"result_id": result.pk, "value": "9", "passed": False}],
            accepted=Decimal("2"),
            user=no_override,
        )
    assert exc.value.error_code == "qc_mandatory_failed"

    overridden = qc.complete_qc_inspection(
        inspection,
        [{"result_id": result.pk, "value": "9", "passed": False}],
        accepted=Decimal("2"),
        override_reason="supervisor approved",
        user=user,
    )
    assert overridden.accepted_base == Decimal("2")
    assert overridden.override_reason == "supervisor approved"
    assert parameter.mandatory is True


def test_qc_separation_blocks_operator_from_inspecting_own_work(plan_setup, user):
    operator = Operator.objects.create(
        employee_code="OPQC",
        full_name="QC Operator",
        user=user,
        primary_work_centre=plan_setup["centre"],
        shift=plan_setup["shift"],
    )
    operator.skills.add(plan_setup["centre"])
    released, card = released_single_op(
        plan_setup, user, source_id=110, qty="2", operators=[operator]
    )
    output.record_output(card, good=Decimal("2"), user=user)
    inspection = qc.create_qc_inspection(released, Decimal("2"), user=user)
    with pytest.raises(DomainError) as exc:
        qc.complete_qc_inspection(inspection, [], accepted=Decimal("2"), user=user)
    assert exc.value.error_code == "qc_separation"


def test_accepted_qc_receives_fg_updates_request_and_completes_work_order(
    plan_setup, user, django_capture_on_commit_callbacks
):
    released, card = released_single_op(plan_setup, user, source_id=111, qty="2")
    output.record_output(card, good=Decimal("2"), user=user)
    inspection = qc.create_qc_inspection(released, Decimal("2"), user=user)
    received = []
    production_request_status_changed.connect(lambda sender, **kw: received.append(kw), weak=False)
    with django_capture_on_commit_callbacks(execute=True):
        completed = qc.complete_qc_inspection(inspection, [], accepted=Decimal("2"), user=user)
    assert completed.status == "COMPLETED"
    released.refresh_from_db()
    assert released.qty_accepted_base == Decimal("2")
    assert released.status == "COMPLETED"
    released.production_request.refresh_from_db()
    assert released.production_request.qty_accepted_base == Decimal("2")
    assert released.production_request.status == "COMPLETED"
    assert any(kw["qty_accepted"] == Decimal("2") for kw in received)


def test_qc_rework_and_scrap_split(plan_setup, user):
    released, card = released_single_op(plan_setup, user, source_id=112, qty="10")
    output.record_output(card, good=Decimal("10"), user=user)
    inspection = qc.create_qc_inspection(released, Decimal("10"), user=user)
    scrap_reason = reason_code(user, "SCRAP", "SCR3")
    completed = qc.complete_qc_inspection(
        inspection,
        [],
        accepted=Decimal("7"),
        rework=Decimal("2"),
        scrap=Decimal("1"),
        rework_operation=card.operation,
        scrap_reason=scrap_reason,
        user=user,
    )
    assert completed.accepted_base == Decimal("7")
    rework_card = JobCard.objects.filter(is_rework=True, operation=card.operation).first()
    assert rework_card is not None
    assert rework_card.planned_qty_base == Decimal("2")


def test_short_close_work_order_releases_reservations_and_shrinks_plan(plan_setup, user):
    order = make_work_order(plan_setup, user, source_id=113, qty="10")
    mr = materials.create_material_request(order, user=user)
    line = mr.lines.get()
    reserve(mr, item_id=line.item_id, qty_available="1000", user=user)
    released = execution.release_work_order(order, user=user)
    card = released.job_cards.get()
    execution.start_job_card(card, user=user)
    execution.complete_job_card(card, user=user)
    released.refresh_from_db()
    before_stock = inventory.get_available(item_id=line.item_id)
    request = released.production_request
    planned_before = request.qty_planned_base

    closed = completion.short_close_work_order(released, reason="line down", user=user)
    assert closed.status == "COMPLETED"
    request.refresh_from_db()
    assert request.qty_planned_base == planned_before - Decimal("10")

    completion.close_work_order(closed, user=user)
    line.refresh_from_db()
    assert line.reserved_base == line.issued_base
    assert inventory.get_available(item_id=line.item_id) == before_stock + Decimal("20.00")


def test_close_work_order_requires_completed_status_then_closes(plan_setup, user):
    released, card = released_single_op(plan_setup, user, source_id=114, qty="2")
    with pytest.raises(DomainError) as exc:
        completion.close_work_order(released, user=user)
    assert exc.value.error_code == "invalid_transition"

    output.record_output(card, good=Decimal("2"), user=user)
    inspection = qc.create_qc_inspection(released, Decimal("2"), user=user)
    qc.complete_qc_inspection(inspection, [], accepted=Decimal("2"), user=user)
    released.refresh_from_db()
    assert released.status == "COMPLETED"
    closed = completion.close_work_order(released, user=user)
    assert closed.status == "CLOSED"
    released.material_request.refresh_from_db()
    assert released.material_request.status == "CLOSED"


def test_material_variance_and_work_order_cost(plan_setup, user):
    released, card = released_single_op(plan_setup, user, source_id=115, qty="2")
    mr = released.material_request
    line = mr.lines.get()
    line.item.unit_cost = Decimal("5.00")
    line.item.save(update_fields=["unit_cost"])
    output.record_output(card, good=Decimal("2"), user=user)
    line.refresh_from_db()
    released.refresh_from_db()
    variance = completion.material_variance(line, released)
    assert variance == line.consumed_base - line.required_base
    cost = completion.work_order_cost(released)
    assert cost["material_cost"] == line.consumed_base * Decimal("5.00")


def test_status_signal_fires_on_request_transitions(
    plan_setup, user, django_capture_on_commit_callbacks
):
    order = make_work_order(plan_setup, user, source_id=116, qty="2")
    received = []
    production_request_status_changed.connect(lambda sender, **kw: received.append(kw), weak=False)
    with django_capture_on_commit_callbacks(execute=True):
        workflow.hold_request(order.production_request, reason="pause", user=user)
    assert received[-1]["status"] == "ON_HOLD"
    assert received[-1]["request_id"] == order.production_request_id


def test_dashboard_kpis_on_fixed_output(plan_setup, user):
    released, card = released_single_op(plan_setup, user, source_id=117, qty="2")
    output.record_output(card, good=Decimal("2"), user=user)
    inspection = qc.create_qc_inspection(released, Decimal("2"), user=user)
    qc.complete_qc_inspection(inspection, [], accepted=Decimal("2"), user=user)

    data = dashboard.dashboard()
    assert data["good_base"] >= Decimal("2")
    assert data["accepted_base"] >= Decimal("2")
    assert any(row["code"] == plan_setup["machine"].code for row in data["machines"])
    assert any(row["good_base"] == Decimal("2") for row in data["output_per_day"])
