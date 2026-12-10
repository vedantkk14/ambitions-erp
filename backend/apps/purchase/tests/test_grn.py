# ruff: noqa: F811 - pytest fixtures imported from other tests are re-declared as arguments
"""The loop: material request → requisition → RFQ → order → receipt → inspection → GRN."""

from datetime import timedelta
from decimal import Decimal

import pytest
from django.utils import timezone

from apps.core.exceptions import DomainError
from apps.inventory import selectors as stock
from apps.inventory import services as inventory
from apps.inventory.models import Shortage, StockMovement, TempMaterialRequest
from apps.inventory.tests.test_ledger import client_with, location, make_item, post
from apps.purchase import (
    grn_services,
    inspection_services,
    po_services,
    receipt_services,
    selectors,
    services,
)
from apps.purchase.models import PurchaseOrder, PurchaseReturn
from apps.purchase.tests.test_orders import MAKER, approve, person
from apps.purchase.tests.test_rfq import choose, fresh, media, quote, supplier  # noqa: F401

D = Decimal


@pytest.fixture
def people(db):
    return {
        "buyer": person("buy@example.com", *MAKER),
        "boss": person(
            "boss@example.com",
            "purchase_order.approve",
            "purchase_requisition.approve_unlimited",
        ),
        "keeper": person("keep@example.com", "receiving.create"),
        "qc": person("qc@example.com", "qc.inspect"),
    }


def material_request(item, qty):
    mr = TempMaterialRequest.objects.create(
        number="MR-LOOP-1",
        production_ref="PRQ-1",
        demand_type="MTO",
        demand_ref="SO-1",
        required_by=timezone.localdate() + timedelta(days=10),
    )
    mr.lines.create(item=item, qty=D(qty), uom="KG")
    inventory.process_material_request(stock.get_material_request(mr.number))
    return mr


def bought(item, shortage, people, qty="1500"):
    """Requisition → RFQ → approved order for the shortage."""
    pr = services.create_pr_from_shortages([shortage.pk], user=people["buyer"])
    line = pr.lines.get()
    pr = services.update_pr(
        pr.number,
        version=pr.version,
        lines=[{"id": line.pk, "qty": D(qty), "est_rate": 500}],
        user=people["buyer"],
    )
    pr = services.submit_pr(pr.number, version=pr.version, user=people["buyer"])
    services.approve_pr(pr.number, version=pr.version, user=people["boss"])
    seller = supplier("A")
    rfq = services.create_rfq([line.pk])
    services.send_rfq(rfq.number, [seller.pk], version=rfq.version)
    quote(rfq, seller, 520, 5)
    choose(rfq, (seller, D(qty), "only quote"), user=people["buyer"])
    po = po_services.create_pos_from_rfq(
        rfq.number, version=fresh(rfq).version, user=people["buyer"]
    )[0]
    return approve(po, people["boss"])


def received_and_inspected(po, people, qty="1500", rejected="0"):
    keeper, qc = people["keeper"], people["qc"]
    receipt = receipt_services.create_receipt(
        po.number, {"lines": [{"po_line": po.lines.get().pk, "qty": D(qty)}]}, user=keeper
    )
    receipt, _ = receipt_services.post_receipt(receipt.number, version=receipt.version, user=keeper)
    inspection = inspection_services.start_inspection(receipt.number, user=qc)
    line = inspection_services.lines_of(inspection)[0]
    row = {
        "id": line.pk,
        "qty_accepted": D(qty) - D(rejected),
        "qty_rejected": D(rejected),
        "reason": "Damaged bags" if D(rejected) else "",
    }
    inspection = inspection_services.update_inspection(
        inspection.number, [row], version=inspection.version, user=qc
    )
    return inspection_services.complete_inspection(
        inspection.number, version=inspection.version, user=qc
    )


def qc_stock(item):
    return stock.get_stock_summary(item.ref)["in_inspection"]


@pytest.mark.django_db
def test_the_whole_loop_locks_arriving_stock_for_the_request(people):
    item = make_item("PVC-1")
    location("QC")
    post(item, "3000", cost=600)
    mr = material_request(item, "4000")
    shortage = Shortage.objects.get(source_id=mr.number)
    before = stock.get_material_request(mr.number)
    assert shortage.qty == D("1000")
    assert stock.get_mr_material_status(before)["lines"][0]["reserved"] == D("3000")

    po = bought(item, shortage, people)
    inspection = received_and_inspected(po, people)
    assert qc_stock(item) == D("1500")
    assert stock.get_stock_summary(item.ref)["available"] == 0
    assert [r["inspection_number"] for r in selectors.get_inspections_ready_for_grn()] == [
        inspection.number
    ]

    store = person("grn@example.com", "grn.post", "grn.view")
    grn = grn_services.create_grn(inspection.number, user=store)
    assert grn.number.startswith("GRN-") and grn.invoice_match_status == "PENDING"
    from apps.purchase import grn_selectors

    plan = grn_selectors.preview(grn)[0]
    assert (plan["qty"], plan["free"], plan["locks"][0]["qty"]) == (1500, 500, 1000)
    # 3,000 kg at 6.00 plus 1,500 kg at 5.20
    assert plan["new_avg_cost"] == pytest.approx(573.33)

    posted = grn_services.post_grn(grn.number, version=grn.version, user=store)

    status = stock.get_mr_material_status(stock.get_material_request(mr.number))
    assert status["status"] == "MATERIAL_READY"
    assert status["lines"][0]["reserved"] == D("4000")
    shortage.refresh_from_db()
    assert shortage.status == "RECEIVED"
    summary = stock.get_stock_summary(item.ref)
    assert (summary["in_inspection"], summary["available"], summary["on_order"]) == (0, 500, 0)
    assert summary["on_hand"] == D("4500")
    line = po.lines.get()
    assert (line.qty_accepted, PurchaseOrder.objects.get(pk=po.pk).status) == (D("1500"), "CLOSED")
    assert [(x["mr"], x["qty"], x["mr_status"]) for x in posted.locks] == [
        (mr.number, 1000.0, "MATERIAL_READY")
    ]
    moves = StockMovement.objects.filter(source_id=grn.number)
    assert sorted((m.location.code, m.qty) for m in moves) == [
        ("QC", D("-1500")),
        (grn.location.code, D("1500")),
    ]
    assert selectors.get_inspections_ready_for_grn() == []

    # Posting twice is refused and changes nothing.
    for version in (grn.version, posted.version):
        with pytest.raises(DomainError) as exc:
            grn_services.post_grn(grn.number, version=version, user=store)
        assert exc.value.error_code == "already_posted"
    assert grn_services.create_grn(inspection.number, user=store).pk == grn.pk
    assert StockMovement.objects.filter(source_id=grn.number).count() == 2


@pytest.mark.django_db
def test_part_delivery_locks_what_arrived_and_returns_the_rejected(people):
    item = make_item("PVC-1")
    location("QC")
    post(item, "3000", cost=600)
    mr = material_request(item, "4000")
    shortage = Shortage.objects.get(source_id=mr.number)
    po = bought(item, shortage, people)
    inspection = received_and_inspected(po, people, qty="800", rejected="200")
    grn = grn_services.create_grn(inspection.number)
    grn_services.post_grn(grn.number, version=grn.version)

    shortage.refresh_from_db()
    assert (shortage.status, shortage.qty) == ("ORDERED", D("400"))  # 600 of 1,000 locked
    assert PurchaseOrder.objects.get(pk=po.pk).status == "PARTIALLY_RECEIVED"
    assert qc_stock(item) == D("200")  # the rejected goods are still there

    back = PurchaseReturn.objects.get()
    client = client_with("r@example.com", "purchase_return.view", "purchase_return.post")
    url = f"/api/v1/purchase/returns/{back.number}/"
    assert client.get(url).json()["actions"] == ["post"]
    done = client.post(f"{url}post/", {"version": back.version}, format="json")
    assert done.json()["status"] == "POSTED", done.content
    assert qc_stock(item) == 0
    move = StockMovement.objects.get(source_id=back.number)
    assert (move.movement_type, move.qty) == ("RETURN", D("-200"))
    again = client.post(f"{url}post/", {"version": back.version}, format="json")
    assert again.json()["error"]["code"] == "already_posted"


@pytest.mark.django_db
def test_grn_api(people):
    item = make_item("PVC-1")
    location("QC")
    mr = material_request(item, "1000")
    po = bought(item, Shortage.objects.get(source_id=mr.number), people)
    inspection = received_and_inspected(po, people)
    base = "/api/v1/purchase/grns/"
    client = client_with("g@example.com", "grn.view", "grn.post")
    assert client_with("n@example.com").get(base).status_code == 403
    assert client.get(base, {"tab": "READY"}).json()["count"] == 1
    made = client.post(base, {"inspection_number": inspection.number}, format="json")
    assert made.status_code == 201, made.content
    body = made.json()
    assert [s["kind"] for s in body["chain"]] == ["MR", "PR", "RFQ", "PO", "RCV", "QI", "GRN"]
    one = f"{base}{body['number']}/"
    bad = client.put(one, {"version": body["version"], "location": "QC"}, format="json")
    assert bad.json()["error"]["code"] == "bad_store"
    done = client.post(f"{one}post/", {"version": body["version"]}, format="json")
    assert done.json()["status"] == "POSTED" and done.json()["actions"] == []
    assert client.get(f"{base}counts/").json() == {"POSTED": 1}
