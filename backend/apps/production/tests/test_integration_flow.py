"""Cross-module contracts and authenticated production flow after the branch merge."""

from datetime import date, timedelta
from decimal import Decimal
from unittest.mock import Mock

import pytest
from django.utils import timezone
from rest_framework.exceptions import ValidationError
from rest_framework.test import APIClient

from apps.core.exceptions import DomainError
from apps.inventory import selectors as inventory_selectors
from apps.inventory import services as inventory_services

from .. import services as public
from ..exceptions import IntegrationUnavailable
from ..integrations import inventory, purchase
from ..integrations._fake_support import fakes_allowed
from ..models import QCChecklistParameter
from ..services import dashboard, execution, output, qc
from ..signals import production_request_status_changed
from .test_execution import add_stock
from .test_output import released_single_op

pytestmark = pytest.mark.django_db
BASE = "/api/v1/production/"


def test_sales_contract_through_planning_materials_execution_qc_and_close(
    plan_setup, user, django_capture_on_commit_callbacks
):
    """Production persists; stock/purchase here explicitly use configured development fakes."""
    client = APIClient()
    client.force_authenticate(user)
    demand = dict(
        source_type="SO",
        source_id=7001,
        source_line_id=1,
        item_id=plan_setup["parent"].pk,
        qty=Decimal("2"),
        uom_id=plan_setup["kg"].pk,
        required_by=date(2099, 1, 1),
        user=user,
    )
    request = public.create_production_request(**demand)
    assert public.create_production_request(**demand).id == request.id

    def detail(resource, pk):
        response = client.get(f"{BASE}{resource}/{pk}/")
        assert response.status_code == 200, response.data
        return response.data

    def action(resource, pk, name, payload=None, *, expected=200, key=None):
        body = {"version": detail(resource, pk)["version"], **(payload or {})}
        response = client.post(
            f"{BASE}{resource}/{pk}/{name}/",
            body,
            format="json",
            **({"HTTP_IDEMPOTENCY_KEY": key} if key else {}),
        )
        assert response.status_code == expected, response.data
        return response.data, body

    orders, plan_body = action(
        "requests",
        request.id,
        "plan",
        {"splits": [{"qty": "2", "planned_start": plan_setup["start"].isoformat()}]},
        expected=201,
        key="flow-plan",
    )
    replay = client.post(
        f"{BASE}requests/{request.id}/plan/",
        plan_body,
        format="json",
        HTTP_IDEMPOTENCY_KEY="flow-plan",
    )
    assert replay.status_code == 201 and replay.data == orders
    order = orders[0]
    assert order["operations"][0]["id"]
    mr, _ = action("work-orders", order["id"], "create-material-request", expected=201)
    line = mr["lines"][0]
    add_stock(line["item"], "2")
    mr, _ = action("material-requests", mr["id"], "check")
    assert Decimal(mr["lines"][0]["shortage_base"]) == 2
    assert mr["lines"][0]["purchase_ref"]
    action("work-orders", order["id"], "release", expected=409)
    add_stock(line["item"], "2")
    mr, _ = action("material-requests", mr["id"], "check")
    assert Decimal(mr["lines"][0]["reserved_base"]) == 4
    assert not mr["lines"][0]["purchase_ref"]
    action("work-orders", order["id"], "release")
    issued, issue_body = action(
        "material-request-lines", line["id"], "issue", {"qty": "4"}, key="flow-issue"
    )
    issue_replay = client.post(
        f"{BASE}material-request-lines/{line['id']}/issue/",
        issue_body,
        format="json",
        HTTP_IDEMPOTENCY_KEY="flow-issue",
    )
    assert issue_replay.status_code == 200 and issue_replay.data == issued
    assert Decimal(detail("material-request-lines", line["id"])["issued_base"]) == 4
    cards = client.get(f"{BASE}job-cards/", {"work_order": order["id"]}).data["results"]
    card = cards[0]
    action("job-cards", card["id"], "start")
    action("job-cards", card["id"], "record-output", {"good": "2"}, expected=201)
    action("job-cards", card["id"], "complete")
    assert Decimal(detail("material-request-lines", line["id"])["wip_base"]) == 0
    QCChecklistParameter.objects.create(
        item_type=plan_setup["parent"].item_type,
        parameter="Dimensions",
        mandatory=True,
        created_by=user,
        updated_by=user,
    )
    inspection, _ = action(
        "work-orders", order["id"], "create-qc-inspection", {"qty": "2"}, expected=201
    )
    action(
        "qc-inspections",
        inspection["id"],
        "complete",
        {"accepted": "2", "results": []},
        expected=400,
    )
    assert detail("qc-inspections", inspection["id"])["status"] == "DRAFT"
    assert inventory.get_available(item_id=plan_setup["parent"].pk) == 0
    received = []

    def receiver(sender, **kwargs):
        received.append(kwargs)

    production_request_status_changed.connect(receiver)
    try:
        with django_capture_on_commit_callbacks(execute=True):
            completed, qc_body = action(
                "qc-inspections",
                inspection["id"],
                "complete",
                {
                    "accepted": "2",
                    "results": [{"result_id": inspection["results"][0]["id"], "passed": True}],
                },
                key="flow-qc",
            )
        qc_replay = client.post(
            f"{BASE}qc-inspections/{inspection['id']}/complete/",
            qc_body,
            format="json",
            HTTP_IDEMPOTENCY_KEY="flow-qc",
        )
        assert qc_replay.status_code == 200 and qc_replay.data == completed
    finally:
        production_request_status_changed.disconnect(receiver)
    assert inventory.get_available(item_id=plan_setup["parent"].pk) == 2
    assert any(event["source_id"] == 7001 and event["qty_accepted"] == 2 for event in received)
    status = public.get_production_status(source_type="SO", source_id=7001, source_line_id=1)[0]
    assert status.status == "COMPLETED" and status.qty_accepted == 2
    closed, _ = action("work-orders", order["id"], "close")
    assert closed["status"] == "CLOSED"
    assert detail("material-requests", mr["id"])["status"] == "CLOSED"
    assert client.get(f"{BASE}dashboard/").data["accepted_base"] == "2.0000"


def test_production_never_mistakes_inventory_stubs_for_real_stock(
    engineering, settings, monkeypatch
):
    """If the real inventory module were ever pulled out from under production (IS_STUB), and
    fakes are off, production must refuse rather than silently invent stock."""
    settings.PRODUCTION_USE_INTEGRATION_FAKES = False
    monkeypatch.setattr(inventory_selectors, "IS_STUB", True, raising=False)
    monkeypatch.setattr(inventory_services, "IS_STUB", True, raising=False)
    with pytest.raises(IntegrationUnavailable):
        inventory.get_available(item_id=engineering["raw"].pk)
    with pytest.raises(IntegrationUnavailable):
        inventory.reserve(
            item_id=engineering["raw"].pk,
            qty_base=Decimal(1),
            ref_type="MR",
            ref_id=1,
            ref_line_id=1,
            user=None,
        )


def test_fakes_are_rejected_in_production_settings(settings):
    """Even with the dev/test fakes flag left on by mistake, non-dev/test settings refuse them."""
    settings.DEBUG = False
    settings.SETTINGS_MODULE = "config.settings.prod"
    settings.PRODUCTION_USE_INTEGRATION_FAKES = True
    with pytest.raises(IntegrationUnavailable):
        fakes_allowed()


def test_inventory_adapter_translates_the_public_contract(engineering, user, monkeypatch):
    monkeypatch.setattr(inventory_services, "IS_STUB", False, raising=False)
    monkeypatch.setattr(inventory_selectors, "IS_STUB", False, raising=False)
    available = Mock(return_value=Decimal("5"))
    reserve = Mock(
        return_value=inventory_services.ReservationReceipt("RSV-1", Decimal("2"), Decimal(0))
    )
    issue = Mock(return_value=inventory_services.MovementReceipt("ISS-1", Decimal("2")))
    release = Mock(return_value=inventory_services.Release("RSV-1", Decimal("1")))
    receive = Mock(return_value=inventory_services.MovementReceipt("FG-1", Decimal("2")))
    monkeypatch.setattr(inventory_selectors, "get_available", available)
    monkeypatch.setattr(inventory_services, "reserve", reserve)
    monkeypatch.setattr(inventory_services, "issue_material", issue)
    monkeypatch.setattr(inventory_services, "release", release)
    monkeypatch.setattr(inventory_services, "receive_finished_goods", receive)
    item = engineering["raw"]
    assert inventory.get_available(item_id=item.pk) == 5
    available.assert_called_once_with(item.ref)
    result = inventory.reserve(
        item_id=item.pk, qty_base=Decimal("2"), ref_type="MR", ref_id=10, ref_line_id=20, user=user
    )
    assert result == {"ref": "RSV-1", "item_id": item.pk, "qty_base": Decimal("2")}
    reserve.assert_called_once_with(
        item_ref=item.ref,
        qty=Decimal("2"),
        source_type="MR",
        source_ref="10",
        source_line_ref="20",
        user=user,
    )
    assert inventory.issue_material(
        item_id=item.pk,
        qty_base=Decimal("2"),
        from_location=None,
        reservation_ref="RSV-1",
        user=user,
    ) == {"ref": "ISS-1"}
    inventory.release_reservations(
        work_order_id=3, reservation_refs=[{"ref": "RSV-1", "qty_base": "1"}], user=user
    )
    assert release.call_args.kwargs["qty"] == 1
    inventory.receive_finished_goods(
        item_id=item.pk,
        qty_base=Decimal("2"),
        location=None,
        batch_number="WO-1-1",
        production_ref="WO-1",
        user=user,
    )
    receive.assert_called_once_with(
        item_ref=item.ref, qty=Decimal("2"), production_ref="WO-1", batch="WO-1-1", user=user
    )


def test_shortage_topups_keep_one_requisition_and_accumulate_qty(engineering, user):
    """`qty_base` is the line's cumulative requirement; a later, bigger call tops up the
    same draft requisition instead of raising a second one."""
    args = dict(
        item_id=engineering["raw"].pk,
        required_by=date(2099, 1, 1),
        ref_type="MR",
        ref_id=1,
        ref_line_id=1,
        user=user,
    )
    first = purchase.create_purchase_requisition(qty_base=Decimal(2), **args)
    second = purchase.create_purchase_requisition(qty_base=Decimal(5), **args)
    assert first["ref"] == second["ref"] and second["qty_base"] == 5


def test_topped_up_reservations_issue_across_refs_and_release_only_unused_stock(
    plan_setup, user, monkeypatch
):
    from ..services import materials
    from .test_execution import make_work_order, reserve

    order = make_work_order(plan_setup, user, source_id=7005, qty="3")
    mr = materials.create_material_request(order, user=user)
    line = mr.lines.get()
    reserve(mr, item_id=line.item_id, qty_available="2", user=user)
    reserve(mr, item_id=line.item_id, qty_available="4", user=user)
    line.refresh_from_db()
    assert len(line.reservation_refs) == 2
    issue = Mock(wraps=inventory.issue_material)
    monkeypatch.setattr(inventory, "issue_material", issue)
    line = materials.issue_material(line, Decimal(3), user=user)
    assert [call.kwargs["qty_base"] for call in issue.call_args_list] == [Decimal(2), Decimal(1)]
    materials.release_unused_reservations(mr, user=user)
    assert inventory.get_available(item_id=line.item_id) == 3
    line.refresh_from_db()
    assert line.reserved_base == line.issued_base == 3


def test_qc_cannot_omit_or_repeat_a_mandatory_result(plan_setup, user):
    order, card = released_single_op(plan_setup, user, source_id=7002)
    QCChecklistParameter.objects.create(
        item_type=plan_setup["parent"].item_type,
        parameter="Diameter",
        mandatory=True,
        created_by=user,
        updated_by=user,
    )
    output.record_output(card, good=2, user=user)
    inspection = qc.create_qc_inspection(order, Decimal(2), user=user)
    with pytest.raises(ValidationError):
        qc.complete_qc_inspection(inspection, [], accepted=2, user=user)
    result = inspection.results.get()
    with pytest.raises(ValidationError):
        qc.complete_qc_inspection(
            inspection,
            [{"result_id": result.pk, "passed": True}, {"result_id": result.pk, "passed": False}],
            accepted=2,
            user=user,
        )
    inspection.refresh_from_db()
    result.refresh_from_db()
    assert inspection.status == "DRAFT" and result.passed is None


def test_dashboard_nets_output_corrections_and_scopes_qc_acceptance(plan_setup, user):
    order, card = released_single_op(plan_setup, user, source_id=7003)
    entry = output.record_output(card, good=2, user=user)
    output.correct_output(entry, reason="Wrong quantity", user=user)
    assert dashboard.dashboard()["good_base"] == 0
    output.record_output(card, good=2, user=user)
    inspection = qc.create_qc_inspection(order, Decimal(2), user=user)
    qc.complete_qc_inspection(inspection, [], accepted=2, user=user)
    tomorrow = timezone.localdate() + timedelta(days=1)
    assert dashboard.dashboard(date_from=tomorrow, date_to=tomorrow)["accepted_base"] == 0


def test_cannot_reverse_output_already_consumed_by_next_operation(two_op_setup, user):
    from ..services import materials
    from .test_execution import make_work_order, reserve

    order = make_work_order(two_op_setup, user, source_id=7004)
    mr = materials.create_material_request(order, user=user)
    for line in mr.lines.all():
        reserve(mr, item_id=line.item_id, qty_available="1000", user=user)
    order = execution.release_work_order(order, user=user)
    for line in mr.lines.all():
        materials.issue_material(line, line.required_base, user=user)
    first, second = list(order.job_cards.order_by("operation__sequence"))
    execution.start_job_card(first, user=user)
    entry = output.record_output(first, good=2, user=user)
    execution.complete_job_card(first, user=user)
    second.refresh_from_db()
    execution.start_job_card(second, user=user)
    output.record_output(second, good=1, user=user)
    with pytest.raises(DomainError) as exc:
        output.correct_output(entry, reason="Correction", user=user)
    assert exc.value.error_code == "downstream_output_exists"
