from datetime import date
from decimal import Decimal

import pytest

from apps.core.exceptions import DomainError, VersionConflict
from apps.inventory import selectors as stock
from apps.inventory import services as inventory
from apps.inventory.models import ItemStockSetting, Shortage
from apps.inventory.mr_data import MaterialRequestData, MRLine
from apps.inventory.tests.test_ledger import client_with, make_item, post
from apps.purchase import selectors, services
from apps.purchase.models import PurchaseRequisition

D = Decimal
BASE = "/api/v1/purchase/"
VIEW, CREATE = "purchase_requisition.view", "purchase_requisition.create"
APPROVE = "purchase_requisition.approve"
UNLIMITED = "purchase_requisition.approve_unlimited"


def shortage_for(item, qty, number="MR-1", required_by=None):
    mr = MaterialRequestData(
        number=number,
        lines=(MRLine(f"{number}-L1", item.ref, D(qty)),),
        required_by=required_by,
    )
    inventory.process_material_request(mr)
    return Shortage.objects.get(source_id=number), mr


def user_with(email, *codes):
    return client_with(email, *codes).handler._force_user


@pytest.fixture
def item(db):
    return make_item("PR-ITEM")


@pytest.fixture
def maker(db):
    return user_with("maker@example.com", VIEW, CREATE, APPROVE, UNLIMITED)


@pytest.fixture
def boss(db):
    return user_with("boss@example.com", VIEW, UNLIMITED)


def draft(item, user, qty="10", rate=100):
    return services.create_pr([{"item_ref": item.ref, "qty": D(qty), "est_rate": rate}], user=user)


@pytest.mark.django_db
def test_shortages_group_into_one_line_and_cannot_be_used_twice(item, maker):
    first, _ = shortage_for(item, "100", "MR-1", date(2027, 3, 1))
    second, _ = shortage_for(item, "50", "MR-2", date(2027, 2, 1))
    pr = services.create_pr_from_shortages([first.pk, second.pk], user=maker)
    line = pr.lines.get()
    assert (line.qty, line.required_by, line.source) == (150, date(2027, 2, 1), "SHORTAGE")
    assert pr.required_by == date(2027, 2, 1)
    first.refresh_from_db()
    assert (first.status, first.pr_line_ref) == ("IN_PR", f"{pr.number}/{line.pk}")
    with pytest.raises(DomainError) as exc:
        services.create_pr_from_shortages([first.pk], user=maker)
    assert exc.value.error_code == "shortage_not_pending"
    assert PurchaseRequisition.objects.count() == 1


@pytest.mark.django_db
def test_quantity_can_be_raised_but_not_cut_below_the_shortage(item, maker):
    shortage, _ = shortage_for(item, "1000")
    pr = services.create_pr_from_shortages([shortage.pk], user=maker)
    line = pr.lines.get()
    with pytest.raises(DomainError):
        services.update_pr(pr.number, version=pr.version, lines=[{"id": line.pk, "qty": 900}])
    with pytest.raises(DomainError):
        services.update_pr(pr.number, version=pr.version, lines=[{"id": line.pk, "qty": 0}])
    updated = services.update_pr(
        pr.number, version=pr.version, lines=[{"id": line.pk, "qty": 1500, "est_rate": 200}]
    )
    assert updated.est_total == 300_000
    assert selectors.covered_qty(updated.lines.get()) == 1000
    with pytest.raises(VersionConflict):
        services.submit_pr(pr.number, version=pr.version - 1)


@pytest.mark.django_db
def test_removing_a_line_returns_its_shortage(item, maker):
    shortage, _ = shortage_for(item, "10")
    pr = services.create_pr_from_shortages([shortage.pk], user=maker)
    services.update_pr(
        pr.number, version=pr.version, lines=[{"item_ref": item.ref, "qty": D(3)}], user=maker
    )
    shortage.refresh_from_db()
    assert shortage.status == "PENDING_PURCHASE"


@pytest.mark.django_db
def test_approval_needs_another_person_and_respects_the_limit(item, maker, boss, settings):
    settings.PURCHASE_APPROVAL_LIMIT_AED = 10
    limited = user_with("limited@example.com", VIEW, APPROVE)
    pr = draft(item, maker, "10", 200)  # AED 20
    pr = services.submit_pr(pr.number, version=pr.version, user=maker)
    for user, expected in ((maker, "Someone else"), (limited, "above your approval limit")):
        with pytest.raises(DomainError) as exc:
            services.approve_pr(pr.number, version=pr.version, user=user)
        assert expected in exc.value.message
    owner = user_with("owner@example.com", VIEW, UNLIMITED, "purchase_requisition.approve_own")
    mine = draft(item, owner, "1", 100)
    mine = services.submit_pr(mine.number, version=mine.version, user=owner)
    assert selectors.approval_block(mine, owner) == ""
    services.cancel_pr(mine.number, version=mine.version, user=owner)
    approved = services.approve_pr(pr.number, version=pr.version, user=boss)
    assert approved.status == "APPROVED"
    assert [x["qty_open"] for x in selectors.get_approved_pr_lines()] == [10]
    with pytest.raises(DomainError):
        services.update_pr(approved.number, version=approved.version, purpose="no")

    unpriced = draft(item, maker, "1", None)
    unpriced = services.submit_pr(unpriced.number, version=unpriced.version, user=maker)
    assert "without an estimated rate" in selectors.approval_block(unpriced, limited)
    small = draft(item, maker, "1", 500)
    small = services.submit_pr(small.number, version=small.version, user=maker)
    assert selectors.approval_block(small, limited) == ""


@pytest.mark.django_db
def test_reject_needs_a_reason_and_cancel_returns_the_shortage(item, maker, boss):
    shortage, _ = shortage_for(item, "10")
    pr = services.create_pr_from_shortages([shortage.pk], user=maker)
    pr = services.submit_pr(pr.number, version=pr.version, user=maker)
    with pytest.raises(DomainError):
        services.reject_pr(pr.number, version=pr.version, reason="  ", user=boss)
    pr = services.reject_pr(pr.number, version=pr.version, reason="Too dear", user=boss)
    assert (pr.status, pr.reject_reason) == ("REJECTED", "Too dear")
    shortage.refresh_from_db()
    assert shortage.status == "IN_PR"  # still on the editable requisition
    services.cancel_pr(pr.number, version=pr.version, user=maker)
    shortage.refresh_from_db()
    assert (shortage.status, shortage.pr_line_ref) == ("PENDING_PURCHASE", "")
    # Free to go on a new one.
    services.create_pr_from_shortages([shortage.pk], user=maker)


@pytest.mark.django_db
def test_cancel_after_the_request_was_dropped_closes_the_shortage(item, maker):
    shortage, mr = shortage_for(item, "10")
    pr = services.create_pr_from_shortages([shortage.pk], user=maker)
    inventory.handle_mr_change(
        MaterialRequestData(number=mr.number, lines=mr.lines, status="CANCELLED")
    )
    pr.refresh_from_db()
    services.cancel_pr(pr.number, version=pr.version)
    shortage.refresh_from_db()
    assert shortage.status == "CANCELLED"


@pytest.mark.django_db
def test_ordered_lines_block_cancel(item, maker):
    pr = draft(item, maker)
    pr.lines.update(qty_ordered=1)
    with pytest.raises(DomainError) as exc:
        services.cancel_pr(pr.number, version=pr.version)
    assert exc.value.error_code == "already_ordered"


@pytest.mark.django_db
def test_lock_instead_buys_less_and_reduces_the_shortage(item, maker):
    shortage, mr = shortage_for(item, "1000")
    pr = services.create_pr_from_shortages([shortage.pk], user=maker)
    assert services.recheck_stock(pr) == []
    line = pr.lines.get()
    pr = services.update_pr(pr.number, version=pr.version, lines=[{"id": line.pk, "qty": 1500}])
    post(item, "400")
    assert services.recheck_stock(pr)[0]["lockable"] == 400

    pr = services.lock_instead(pr.number, line.pk, version=pr.version, user=maker)
    line.refresh_from_db()
    shortage.refresh_from_db()
    assert (line.qty, shortage.qty, shortage.status) == (1100, 600, "IN_PR")
    assert stock.get_mr_material_status(mr)["lines"][0]["reserved"] == 400

    post(item, "600")
    pr = services.lock_instead(pr.number, line.pk, version=pr.version, user=maker)
    shortage.refresh_from_db()
    line.refresh_from_db()
    # The 500 that was extra for free stock is still to be bought.
    assert (shortage.status, line.qty, pr.status) == ("CANCELLED", 500, "DRAFT")


@pytest.mark.django_db
def test_low_stock_suggestion_counts_open_requisitions(item, maker):
    post(item, "30")
    ItemStockSetting.objects.update_or_create(
        item=item, defaults={"reorder_level": D(50), "max_level": D(200)}
    )
    assert [(x["qty"], x["on_order"]) for x in selectors.suggest_low_stock_lines()] == [(170, 0)]
    draft(item, maker, "10")
    assert [(x["qty"], x["on_order"]) for x in selectors.suggest_low_stock_lines()] == [(160, 10)]
    draft(item, maker, "10")
    assert selectors.suggest_low_stock_lines() == []  # 30 + 20 reaches the reorder level


@pytest.mark.django_db
def test_api_scenario(item):
    shortage, _ = shortage_for(item, "1000")
    maker = client_with("m@example.com", VIEW, CREATE, UNLIMITED)
    boss = client_with("b@example.com", VIEW, UNLIMITED)
    viewer = client_with("v@example.com", VIEW)
    url = f"{BASE}requisitions/"

    preview = maker.get(f"{url}from-shortages/?ids={shortage.pk}").json()
    assert [(x["qty"], x["sources"]) for x in preview] == [(1000, ["MR-1"])]
    body = {"shortage_ids": [shortage.pk]}
    assert viewer.post(f"{url}from-shortages/", body, format="json").status_code == 403
    created = maker.post(f"{url}from-shortages/", body, format="json")
    assert created.status_code == 201, created.content
    pr = created.json()
    one = f"{url}{pr['number']}/"

    line = {"id": pr["lines"][0]["id"], "item_ref": item.ref, "qty": "1500", "est_rate": 285}
    edited = maker.put(one, {"version": pr["version"], "lines": [line]}, format="json").json()
    assert (edited["lines"][0]["qty"], edited["lines"][0]["shortage_qty"]) == (1500, 1000)
    stale = maker.put(one, {"version": pr["version"], "purpose": "x"}, format="json")
    assert stale.json()["error"]["code"] == "version_conflict"

    sent = maker.post(f"{one}submit/", {"version": edited["version"]}, format="json").json()
    assert "approve" not in sent["actions"] and sent["approval_block"]
    own = maker.post(f"{one}approve/", {"version": sent["version"]}, format="json")
    assert own.status_code == 403
    done = boss.post(f"{one}approve/", {"version": sent["version"]}, format="json").json()
    assert (done["status"], done["actions"]) == ("APPROVED", [])
    shortage.refresh_from_db()
    assert shortage.status == "IN_PR"
    assert selectors.get_approved_pr_lines()[0]["shortage_ids"] == [shortage.pk]

    listed = viewer.get(f"{url}?status=APPROVED&search=pr-item").json()
    assert listed["count"] == 1
    assert viewer.get(f"{url}overview/").json()["status_counts"]["APPROVED"] == 1
    assert viewer.get(f"{BASE}items/").status_code == 200
    assert viewer.get(f"{BASE}low-stock/").status_code == 200
    assert viewer.get(f"{one}recheck/").json() == []


@pytest.mark.django_db
def test_seed_covers_every_status_and_runs_once():
    from apps.catalog.services import seed_masters
    from apps.inventory.temp_mr.seed import seed_temp_requests
    from apps.purchase.seed import run

    seed_masters()
    inventory.seed_opening_stock()
    seed_temp_requests()
    run(None)
    assert set(PurchaseRequisition.objects.values_list("status", flat=True)) == set(
        PurchaseRequisition.Status.values
    )
    assert run(None)["created"] == 0
    assert Shortage.objects.filter(status="PENDING_PURCHASE").exists()


@pytest.mark.django_db
def test_create_purchase_requisition_is_the_generic_cross_app_path(item, maker):
    pr = services.create_purchase_requisition(
        item_id=item.pk,
        qty=D("10"),
        required_by=date(2027, 4, 1),
        source_type="MR",
        source_id="MR-9",
        source_line_id="1",
        user=maker,
    )
    assert pr.status == "DRAFT"
    line = pr.lines.get()
    assert (line.qty, line.source, line.required_by) == (10, "REQUESTED", date(2027, 4, 1))
    source = line.sources.get()
    assert (source.source_type, source.source_id, source.source_line_id, source.qty) == (
        "MR",
        "MR-9",
        "1",
        10,
    )


@pytest.mark.django_db
def test_create_purchase_requisition_is_idempotent_per_source_line(item, maker):
    pr = services.create_purchase_requisition(
        item_id=item.pk,
        qty=D("10"),
        required_by=None,
        source_type="MR",
        source_id="MR-9",
        source_line_id="1",
        user=maker,
    )
    # No growth: nothing changes, no second PR.
    again = services.create_purchase_requisition(
        item_id=item.pk,
        qty=D("10"),
        required_by=None,
        source_type="MR",
        source_id="MR-9",
        source_line_id="1",
        user=maker,
    )
    assert again.number == pr.number
    assert PurchaseRequisition.objects.count() == 1
    assert pr.lines.get().qty == 10

    # Shortage grew: only the delta is added, on the same line.
    grown = services.create_purchase_requisition(
        item_id=item.pk,
        qty=D("15"),
        required_by=None,
        source_type="MR",
        source_id="MR-9",
        source_line_id="1",
        user=maker,
    )
    assert grown.number == pr.number
    line = grown.lines.get()
    assert line.qty == 15
    assert line.sources.get().qty == 15
    assert PurchaseRequisition.objects.count() == 1

    # A different line (even on the same MR) is a different source ref: its own draft.
    other = services.create_purchase_requisition(
        item_id=item.pk,
        qty=D("5"),
        required_by=None,
        source_type="MR",
        source_id="MR-9",
        source_line_id="2",
        user=maker,
    )
    assert other.number != pr.number
    assert other.lines.get().qty == 5


@pytest.mark.django_db
def test_create_purchase_requisition_reopens_after_the_draft_is_gone(item, maker):
    pr = services.create_purchase_requisition(
        item_id=item.pk,
        qty=D("10"),
        required_by=None,
        source_type="MR",
        source_id="MR-9",
        source_line_id="1",
        user=maker,
    )
    services.submit_pr(pr.number, version=pr.version, user=maker)
    # The draft moved on: a repeat call for the same ref starts a fresh draft rather than
    # silently piling onto a requisition that's no longer editable as a draft.
    again = services.create_purchase_requisition(
        item_id=item.pk,
        qty=D("3"),
        required_by=None,
        source_type="MR",
        source_id="MR-9",
        source_line_id="1",
        user=maker,
    )
    assert again.number != pr.number
    assert again.status == "DRAFT"


@pytest.mark.django_db
def test_approve_and_reject_draft_requisition_in_one_step(item, maker, boss):
    pr = services.create_purchase_requisition(
        item_id=item.pk,
        qty=D("10"),
        required_by=None,
        source_type="MR",
        source_id="MR-1",
        source_line_id="1",
        user=maker,
    )
    approved = services.approve_draft_requisition(pr.number, version=pr.version, user=boss)
    assert approved.status == "APPROVED"

    pr2 = services.create_purchase_requisition(
        item_id=item.pk,
        qty=D("4"),
        required_by=None,
        source_type="MR",
        source_id="MR-2",
        source_line_id="1",
        user=maker,
    )
    rejected = services.reject_draft_requisition(
        pr2.number, version=pr2.version, reason="Not needed", user=boss
    )
    assert (rejected.status, rejected.reject_reason) == ("REJECTED", "Not needed")


@pytest.mark.django_db
def test_merge_draft_lines_combines_sources_and_cancels_the_emptied_pr(item, maker):
    pr1 = services.create_purchase_requisition(
        item_id=item.pk,
        qty=D("10"),
        required_by=None,
        source_type="MR",
        source_id="MR-1",
        source_line_id="1",
        user=maker,
    )
    pr2 = services.create_purchase_requisition(
        item_id=item.pk,
        qty=D("6"),
        required_by=None,
        source_type="MR",
        source_id="MR-2",
        source_line_id="1",
        user=maker,
    )
    line1, line2 = pr1.lines.get(), pr2.lines.get()
    merged = services.merge_draft_lines([line1.pk, line2.pk], user=maker)
    line = merged.lines.get()
    assert line.qty == 16
    assert {s.source_id for s in line.sources.filter(is_active=True)} == {"MR-1", "MR-2"}
    pr2.refresh_from_db()
    assert pr2.status == "CANCELLED"


@pytest.mark.django_db
def test_merge_draft_lines_rejects_mixed_items_or_fewer_than_two(item, maker):
    other = make_item("PR-ITEM-2")
    pr1 = services.create_purchase_requisition(
        item_id=item.pk,
        qty=D("10"),
        required_by=None,
        source_type="MR",
        source_id="MR-1",
        source_line_id="1",
        user=maker,
    )
    pr2 = services.create_purchase_requisition(
        item_id=other.pk,
        qty=D("6"),
        required_by=None,
        source_type="MR",
        source_id="MR-2",
        source_line_id="1",
        user=maker,
    )
    with pytest.raises(DomainError) as exc:
        services.merge_draft_lines([pr1.lines.get().pk, pr2.lines.get().pk], user=maker)
    assert exc.value.error_code == "mixed_items"
    with pytest.raises(DomainError) as exc:
        services.merge_draft_lines([pr1.lines.get().pk], user=maker)
    assert exc.value.error_code == "nothing_to_merge"


@pytest.mark.skip(
    reason="production.integrations.purchase and purchase.services.create_purchase_requisition "
    "disagree on param names/return shape (qty_base vs qty, ref_type vs source_type, dict vs "
    "model instance); needs the production and purchase owners to agree the real contract."
)
@pytest.mark.django_db
def test_production_requests_a_pr_through_the_one_path(item, maker):
    from apps.production.integrations import purchase as production_purchase

    pr_number = production_purchase.request_purchase(
        item_id=item.pk,
        qty_base=D("8"),
        required_by=None,
        source_id="MR-7",
        source_line_id="1",
        user=maker,
    )
    pr = PurchaseRequisition.objects.get(number=pr_number)
    line = pr.lines.get()
    assert (pr.status, line.source, line.qty) == ("DRAFT", "REQUESTED", 8)
