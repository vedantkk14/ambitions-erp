# ruff: noqa: F811 - pytest fixtures imported from other tests are re-declared as arguments
"""One request for material, followed through every document until it is ready.

The stock summary is checked after every step.
"""

from datetime import timedelta
from decimal import Decimal

import pytest
from django.utils import timezone

from apps.core.exceptions import DomainError
from apps.inventory import selectors as stock
from apps.inventory import services as inventory
from apps.inventory.models import Reservation, Shortage, StockMovement, TempMaterialRequest
from apps.inventory.tests.test_ledger import client_with, location, make_item, post
from apps.purchase import (
    grn_services,
    inspection_services,
    po_services,
    receipt_services,
    rfq_selectors,
    services,
)
from apps.purchase.models import (
    RFQ,
    PurchaseOrder,
    PurchaseRequisition,
    PurchaseReturn,
)
from apps.purchase.tests.test_grn import (  # noqa: F401
    bought,
    material_request,
    people,
    received_and_inspected,
)
from apps.purchase.tests.test_rfq import entry, fresh, media, quote, supplier  # noqa: F401

D = Decimal
MRS = "/api/v1/inventory/temp-mrs/"


def expect(item, on_hand, locked, in_inspection, available, on_order, step):
    summary = stock.get_stock_summary(item.ref)
    keys = ("on_hand", "locked", "in_inspection", "available", "on_order")
    got = {k: summary[k] for k in keys}
    want = dict(zip(keys, (on_hand, locked, in_inspection, available, on_order), strict=True))
    assert got == want, f"after {step}: {got}"


def material(mr):
    return stock.get_mr_material_status(stock.get_material_request(mr.number))


def new_request(item, qty):
    mr = TempMaterialRequest.objects.create(
        number="MR-E2E-1",
        production_ref="PRQ-E2E",
        demand_type="MTO",
        demand_ref="SO-E2E",
        required_by=timezone.localdate() + timedelta(days=10),
    )
    mr.lines.create(item=item, qty=D(qty), uom="KG")
    return mr


def current(model, doc):
    return model.objects.get(pk=doc.pk)


@pytest.mark.django_db
def test_from_material_request_to_material_ready(people):
    buyer, boss = people["buyer"], people["boss"]
    keeper, qc = people["keeper"], people["qc"]
    item = make_item("PVC-1")
    location("QC")
    post(item, "3000", cost=600)
    expect(item, 3000, 0, 0, 3000, 0, "opening stock")

    # Check, then lock.
    mr = new_request(item, "4000")
    clerk = client_with("clerk@example.com", "inventory.view", "inventory.lock")
    checked = clerk.get(f"{MRS}{mr.number}/check/").json()[0]
    assert (checked["to_reserve"], checked["shortage"]) == (3000, 1000)
    expect(item, 3000, 0, 0, 3000, 0, "check (a preview)")
    locked = clerk.post(f"{MRS}{mr.number}/process/")
    assert locked.status_code == 200, locked.content
    assert locked.json()["status"] == "PARTIALLY_READY"
    lock = Reservation.objects.get(source_id=mr.number)
    assert lock.number.startswith("LCK-") and lock.qty_reserved == 3000
    shortage = Shortage.objects.get(source_id=mr.number)
    assert (shortage.qty, shortage.status) == (1000, "PENDING_PURCHASE")
    expect(item, 3000, 3000, 0, 0, 0, "lock")

    # Requisition.
    pr = services.create_pr_from_shortages([shortage.pk], user=buyer)
    line = pr.lines.get()
    pr = services.update_pr(
        pr.number,
        version=pr.version,
        lines=[{"id": line.pk, "qty": D("1500"), "est_rate": 500}],
        user=buyer,
    )
    assert current(Shortage, shortage).status == "IN_PR"
    expect(item, 3000, 3000, 0, 0, 0, "requisition")
    pr = services.submit_pr(pr.number, version=pr.version, user=buyer)
    expect(item, 3000, 3000, 0, 0, 0, "submit")
    with pytest.raises(DomainError):
        services.approve_pr(pr.number, version=pr.version, user=buyer)
    pr = services.approve_pr(pr.number, version=pr.version, user=boss)
    assert pr.status == "APPROVED"
    expect(item, 3000, 3000, 0, 0, 0, "requisition approval")

    # RFQ to three suppliers.
    a, b, c = supplier("A"), supplier("B", "USD"), supplier("C")
    rfq = services.create_rfq([line.pk], user=buyer)
    services.send_rfq(rfq.number, [a.pk, b.pk, c.pk], version=rfq.version, user=buyer)
    assert fresh(rfq).status == "SENT"
    expect(item, 3000, 3000, 0, 0, 0, "RFQ sent")
    quote(rfq, a, 520, 5)  # AED 5.20/kg, on time
    quote(rfq, b, 125000, 30, uom="TON", conversion=D(1000))  # cheapest, far too late
    quote(rfq, c, 560, 5)
    assert fresh(rfq).status == "ALL_RECEIVED"
    expect(item, 3000, 3000, 0, 0, 0, "quotes")
    services.select_recommended(
        rfq.number, version=fresh(rfq).version, reason="Cheapest on time", user=buyer
    )
    assert fresh(rfq).status == "EVALUATED"
    assert rfq_selectors.active_selections(rfq).get().rfq_supplier_id == entry(rfq, a).pk
    expect(item, 3000, 3000, 0, 0, 0, "selection")

    # Purchase order.
    (po,) = po_services.create_pos_from_rfq(rfq.number, version=fresh(rfq).version, user=buyer)
    assert fresh(rfq).status == "CLOSED"
    expect(item, 3000, 3000, 0, 0, 0, "draft order")
    po = po_services.submit_po(po.number, version=po.version, user=buyer)
    expect(item, 3000, 3000, 0, 0, 0, "order submitted")
    po = po_services.approve_po(po.number, version=po.version, user=boss)
    assert current(PurchaseRequisition, pr).status == "ORDERED"
    assert current(Shortage, shortage).status == "ORDERED"
    expect(item, 3000, 3000, 0, 0, 1500, "order approved")
    po, _ = po_services.send_po(po.number, version=po.version, user=buyer)
    assert po.status == "SENT"
    expect(item, 3000, 3000, 0, 0, 1500, "order sent")

    # Receive.
    receipt = receipt_services.create_receipt(
        po.number, {"lines": [{"po_line": po.lines.get().pk, "qty": D("1500")}]}, user=keeper
    )
    expect(item, 3000, 3000, 0, 0, 1500, "draft receipt")
    receipt, _ = receipt_services.post_receipt(receipt.number, version=receipt.version, user=keeper)
    assert current(PurchaseOrder, po).status == "RECEIVED"
    expect(item, 4500, 3000, 1500, 0, 0, "receipt")

    # Inspect: someone other than the receiver.
    inspection = inspection_services.start_inspection(receipt.number, user=qc)
    row = inspection_services.lines_of(inspection)[0]
    inspection = inspection_services.update_inspection(
        inspection.number,
        [{"id": row.pk, "qty_accepted": D("1500"), "qty_rejected": D(0), "reason": ""}],
        version=inspection.version,
        user=qc,
    )
    inspection = inspection_services.complete_inspection(
        inspection.number, version=inspection.version, user=qc
    )
    assert inspection.result == "PASS"
    expect(item, 4500, 3000, 1500, 0, 0, "inspection")

    # GRN.
    grn = grn_services.create_grn(inspection.number, user=keeper)
    expect(item, 4500, 3000, 1500, 0, 0, "draft GRN")
    grn_services.post_grn(grn.number, version=grn.version, user=keeper)
    expect(item, 4500, 4000, 0, 500, 0, "GRN posted")

    status = material(mr)
    assert status["status"] == "MATERIAL_READY"
    assert status["lines"][0]["reserved"] == 4000
    assert current(Shortage, shortage).status == "RECEIVED"
    assert current(PurchaseOrder, po).status == "CLOSED"
    assert current(PurchaseRequisition, pr).status == "ORDERED"
    assert current(RFQ, rfq).status == "CLOSED"


def ordered_for(item, people, need="4000", have="3000"):
    location("QC")
    post(item, have, cost=600)
    mr = material_request(item, need)
    shortage = Shortage.objects.get(source_id=mr.number)
    return mr, shortage, bought(item, shortage, people)


@pytest.mark.django_db
def test_partial_reject_drafts_a_return_and_reopens_the_order(people):
    item = make_item("PVC-1")
    _, _, po = ordered_for(item, people)
    received_and_inspected(po, people, rejected="300")
    back = PurchaseReturn.objects.get()
    assert (back.status, back.stock_qty) == ("DRAFT", 300)
    po = current(PurchaseOrder, po)
    assert (po.status, po.lines.get().qty_balance) == ("PARTIALLY_RECEIVED", 300)
    expect(item, 4500, 3000, 1500, 0, 300, "partial reject")


@pytest.mark.django_db
def test_cancelling_the_request_releases_its_locks(people):
    item = make_item("PVC-1")
    mr, shortage, po = ordered_for(item, people)
    clerk = client_with("clerk@example.com", "inventory.view", "inventory.lock")
    done = clerk.post(f"{MRS}{mr.number}/cancel/")
    assert done.status_code == 200, done.content
    assert done.json()["warnings"]  # the order is already placed
    expect(item, 3000, 0, 0, 3000, 1500, "cancel")
    # The goods still arrive, and nothing is locked for the cancelled request.
    inspection = received_and_inspected(po, people)
    grn = grn_services.create_grn(inspection.number)
    grn_services.post_grn(grn.number, version=grn.version)
    expect(item, 4500, 0, 0, 4500, 0, "GRN after cancel")
    assert current(Shortage, shortage).status == "CANCELLED"


@pytest.mark.django_db
def test_a_grn_cannot_be_posted_twice(people):
    item = make_item("PVC-1")
    _, _, po = ordered_for(item, people)
    grn = grn_services.create_grn(received_and_inspected(po, people).number)
    posted = grn_services.post_grn(grn.number, version=grn.version)
    with pytest.raises(DomainError) as exc:
        grn_services.post_grn(grn.number, version=posted.version)
    assert exc.value.error_code == "already_posted"
    assert StockMovement.objects.filter(source_id=grn.number).count() == 2
    expect(item, 4500, 4000, 0, 500, 0, "second post")


@pytest.mark.django_db
def test_receiving_more_than_the_tolerance_is_blocked(people):
    item = make_item("PVC-1")
    _, _, po = ordered_for(item, people)
    keeper = people["keeper"]
    with pytest.raises(DomainError) as exc:
        receipt = receipt_services.create_receipt(
            po.number, {"lines": [{"po_line": po.lines.get().pk, "qty": D("1531")}]}, user=keeper
        )
        receipt_services.post_receipt(receipt.number, version=receipt.version, user=keeper)
    assert exc.value.error_code == "over_tolerance"
    expect(item, 3000, 3000, 0, 0, 1500, "blocked receipt")


@pytest.mark.django_db
def test_a_request_covered_from_other_stock_is_not_locked_twice(people):
    """Free stock turns up after ordering; the GRN must lock only what is still needed."""
    item = make_item("PVC-1")
    mr, shortage, po = ordered_for(item, people)
    post(item, "600")
    inventory.process_material_request(stock.get_material_request(mr.number))
    assert material(mr)["lines"][0]["reserved"] == 3600

    grn = grn_services.create_grn(received_and_inspected(po, people).number)
    from apps.purchase import grn_selectors

    plan = grn_selectors.preview(grn)[0]
    assert (plan["locks"][0]["qty"], plan["free"]) == (400, 1100)
    grn_services.post_grn(grn.number, version=grn.version)

    assert material(mr)["lines"][0]["reserved"] == 4000
    assert current(Shortage, shortage).status == "RECEIVED"
    expect(item, 5100, 4000, 0, 1100, 0, "GRN")
