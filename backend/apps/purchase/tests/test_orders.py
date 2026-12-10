# ruff: noqa: F811 - pytest fixtures imported from test_rfq are re-declared as arguments
from datetime import timedelta

import pytest
from django.core import mail
from django.utils import timezone

from apps.core.exceptions import DomainError, VersionConflict
from apps.inventory import selectors as stock
from apps.inventory import services as inventory
from apps.inventory.models import Shortage
from apps.inventory.temp_mr.seed import seed_temp_requests
from apps.inventory.tests.test_ledger import client_with, make_item
from apps.purchase import po_seed, po_selectors, po_services, selectors
from apps.purchase.models import (
    RFQ,
    Document,
    ItemSupplier,
    PRLineShortage,
    PurchaseOrder,
    PurchaseRequisition,
)
from apps.purchase.seed import run as seed_purchase
from apps.purchase.tests.test_rfq import (  # noqa: F401
    D,
    approved_line,
    choose,
    currency,
    entry,
    fresh,
    media,
    quote,
    seed_masters,
    sent_rfq,
    supplier,
    trio,
)

BASE = "/api/v1/purchase/"
MAKER = (
    "purchase_order.view",
    "purchase_order.create",
    "purchase_order.send",
    "purchase_order.cancel",
)


@pytest.fixture
def item(db):
    return make_item("PVC-1")


def person(email, *codes):
    return client_with(email, *codes).handler._force_user


def with_shortage(line, qty="1500", days=8):
    """A material-request shortage that the requisition line covers."""
    shortage = Shortage.objects.create(
        item=line.item,
        qty=D(qty),
        uom="kg",
        source_type="MR",
        source_id="MR-2026-0001",
        source_line_id="L1",
        required_by=timezone.localdate() + timedelta(days=days),
        status=Shortage.Status.IN_PR,
    )
    PRLineShortage.objects.create(
        line=line, shortage_id=shortage.pk, qty=D(qty), source_id="MR-2026-0001"
    )
    return shortage


def ordered(trio, *picks, user=None):
    rfq, a, b, c = trio
    choose(rfq, *picks, user=user)
    return po_services.create_pos_from_rfq(fresh(rfq).number, version=fresh(rfq).version, user=user)


def approve(po, approver):
    po = PurchaseOrder.objects.get(pk=po.pk)
    po_services.submit_po(po.number, version=po.version, user=po.created_by)
    po = PurchaseOrder.objects.get(pk=po.pk)
    return po_services.approve_po(po.number, version=po.version, user=approver)


@pytest.mark.django_db
def test_pos_are_made_per_supplier_from_the_rfq(trio):
    rfq, a, b, c = trio
    maker = person("m@example.com", *MAKER)
    pos = ordered(trio, (a, D("1000"), "on time"), (c, D("500"), "cheaper"), user=maker)
    assert len(pos) == 2
    first = next(p for p in pos if p.supplier == a)
    line = first.lines.get()
    assert (first.status, first.buyer, first.rfq.number) == ("DRAFT", maker, rfq.number)
    assert first.number.startswith("PO-") and first.revision_no == 0
    assert (line.qty, line.purchase_uom, line.unit_price, line.stock_qty) == (
        D("1000"),
        "kg",
        520,
        D("1000"),
    )
    # 1,000 kg at AED 5.20 = 5,200.00; VAT 5% = 260.00 (fils below)
    assert (first.subtotal, first.vat_total, first.total, first.total_aed) == (
        520_000,
        26_000,
        546_000,
        546_000,
    )
    assert line.expected_delivery == timezone.localdate() + timedelta(days=5)
    assert line.late_by_days == 0
    late = next(p for p in pos if p.supplier == c).lines.get()
    assert late.late_by_days == 1 and late.rfq_selection.reason == "cheaper"
    assert fresh(rfq).status == "CLOSED"
    with pytest.raises(DomainError) as exc:
        po_services.create_pos_from_rfq(rfq.number, version=fresh(rfq).version, user=maker)
    assert exc.value.error_code == "invalid_status"


@pytest.mark.django_db
def test_foreign_currency_quote_keeps_its_rate(trio):
    pos = ordered(trio, (trio[2], D("1500"), "cheapest"))
    po = pos[0]
    line = po.lines.get()
    # USD 1,250 per tonne quoted per TON; 1.5 tonnes at the rate frozen on the quote.
    assert (line.purchase_uom, line.conversion, line.qty) == ("TON", D("1000"), D("1.500"))
    assert po.currency.code == "USD" and po.fx_rate_to_aed == D("3.672500")
    assert po.total == po.subtotal + po.vat_total
    assert po.total_aed == int((D(po.total) * D("3.6725")).quantize(D(1)))


@pytest.mark.django_db
def test_totals_discount_vat_and_charges(trio):
    maker = person("m@example.com", *MAKER)
    po = ordered(trio, (trio[1], D("1500"), "on time"), user=maker)[0]
    line = po.lines.get()
    changed = po_services.update_po(
        po.number,
        {
            "other_charges": 10_000,
            "lines": [
                {"id": line.pk, "discount_pct": D("10"), "unit_price": 500, "vat_code": "VAT5"}
            ],
        },
        version=po.version,
        user=maker,
    )
    # 1,500 kg x 5.00 = 7,500.00; 10% off = 750.00; net 6,750.00; VAT 337.50; + 100.00 charges
    assert (changed.subtotal, changed.discount_total, changed.vat_total) == (
        750_000,
        75_000,
        33_750,
    )
    assert changed.total == 750_000 - 75_000 + 33_750 + 10_000
    zero = po_services.update_po(
        po.number,
        {"lines": [{"id": line.pk, "vat_code": "REVERSE_CHARGE"}]},
        version=changed.version,
        user=maker,
    )
    assert zero.vat_total == 0
    with pytest.raises(DomainError):
        po_services.update_po(
            po.number, {"lines": [{"id": line.pk, "qty": D("0")}]}, version=zero.version, user=maker
        )
    with pytest.raises(VersionConflict):
        po_services.update_po(po.number, {}, version=1, user=maker)


@pytest.mark.django_db
def test_approval_updates_requisition_shortage_and_on_order(trio):
    rfq, a, b, c = trio
    maker = person("m@example.com", *MAKER)
    boss = person("b@example.com", "purchase_order.view", "purchase_order.approve")
    line = rfq.lines.get().pr_line
    shortage = with_shortage(line)
    ItemSupplier.objects.create(item=line.item, supplier=a, purchase_uom="kg", last_price=500)
    po = ordered(trio, (a, D("1500"), "on time"), user=maker)[0]
    assert selectors.get_on_order(line.item.ref) == 0  # a draft is not on order
    approved = approve(po, boss)
    assert approved.status == "APPROVED" and approved.approved_by == boss
    assert approved.revisions.get().revision_no == 0

    line.refresh_from_db()
    pr = PurchaseRequisition.objects.get(pk=line.requisition_id)
    assert (line.qty_ordered, pr.status) == (D("1500"), "ORDERED")
    shortage.refresh_from_db()
    assert shortage.status == "ORDERED"
    assert shortage.expected_arrival == timezone.localdate() + timedelta(days=5)
    assert shortage.will_be_late is False
    assert selectors.get_expected_arrival("MR-2026-0001/L1") == {
        "expected_arrival": shortage.expected_arrival,
        "will_be_late": False,
        "status": "ORDERED",
    }
    assert selectors.get_on_order(line.item.ref) == D("1500")
    assert stock.get_stock_summary(line.item.ref)["on_order"] == D("1500")
    assert [r["po_number"] for r in selectors.get_open_po_lines()] == [po.number]
    assert ItemSupplier.objects.get(item=line.item, supplier=a).last_price == 520

    # Goods arrive in part: the balance shrinks, the order stays open.
    received = approved.lines.get()
    received.qty_received = D("500")
    received.save()
    assert selectors.get_on_order(line.item.ref) == D("1000")
    assert selectors.get_open_po_lines(a.code)[0]["qty_balance"] == D("1000")
    assert selectors.get_open_po_lines("NOBODY") == []


@pytest.mark.django_db
def test_shortage_is_flagged_late_when_arrival_is_after_need(trio):
    rfq, a, b, c = trio
    line = rfq.lines.get().pr_line
    shortage = with_shortage(line, days=2)  # needed in 2 days; supplier A delivers in 5
    maker = person("m@example.com", *MAKER)
    boss = person("b@example.com", "purchase_order.approve")
    approve(ordered(trio, (a, D("1500"), "on time"), user=maker)[0], boss)
    shortage.refresh_from_db()
    assert shortage.will_be_late is True
    assert selectors.get_expected_arrival("MR-2026-0001/L1")["will_be_late"] is True
    assert selectors.get_expected_arrival("MR-9/L9")["expected_arrival"] is None


@pytest.mark.django_db
def test_approval_rules(trio, settings):
    settings.PURCHASE_ORDER_APPROVAL_LIMIT_AED = 100
    maker = person("m@example.com", *MAKER, "purchase_order.approve")
    po = ordered(trio, (trio[1], D("1500"), "on time"), user=maker)[0]
    po_services.submit_po(po.number, version=po.version, user=maker)
    po = PurchaseOrder.objects.get(pk=po.pk)
    for who, code in (
        (maker, "approval_not_allowed"),  # made it
        (person("n@example.com", "purchase_order.view"), "approval_not_allowed"),  # no right
        (person("l@example.com", "purchase_order.approve"), "approval_not_allowed"),  # over limit
    ):
        with pytest.raises(DomainError) as exc:
            po_services.approve_po(po.number, version=po.version, user=who)
        assert exc.value.error_code == code
    owner = person(
        "o@example.com", "purchase_order.approve_unlimited", "purchase_order.approve_own"
    )
    po.created_by = po.submitted_by = owner
    assert po_services.approval_block(po, owner) == ""
    po.refresh_from_db()
    top = person("t@example.com", "purchase_order.approve_unlimited")
    assert po_services.approve_po(po.number, version=po.version, user=top).status == "APPROVED"


@pytest.mark.django_db
def test_reject_and_submit_rules(trio):
    maker = person("m@example.com", *MAKER)
    boss = person("b@example.com", "purchase_order.approve")
    po = ordered(trio, (trio[1], D("1500"), "on time"), user=maker)[0]
    zero = po.lines.get()
    zero.unit_price = 0
    zero.save()
    with pytest.raises(DomainError) as exc:
        po_services.submit_po(po.number, version=po.version, user=maker)
    assert exc.value.error_code == "price_required"
    zero.unit_price = 500
    zero.save()
    po_services.submit_po(po.number, version=po.version, user=maker)
    po = PurchaseOrder.objects.get(pk=po.pk)
    with pytest.raises(DomainError):
        po_services.reject_po(po.number, "no", version=po.version, user=boss)
    back = po_services.reject_po(po.number, "Price is too high", version=po.version, user=boss)
    assert (back.status, back.reject_reason) == ("DRAFT", "Price is too high")


@pytest.mark.django_db
def test_amending_makes_revisions_and_reapproval_on_increase(trio):
    maker = person("m@example.com", *MAKER)
    boss = person("b@example.com", "purchase_order.approve")
    po = approve(ordered(trio, (trio[1], D("1500"), "on time"), user=maker)[0], boss)
    line = po.lines.get()
    with pytest.raises(DomainError) as exc:
        po_services.amend_po(
            po.number,
            {"lines": [{"id": line.pk, "unit_price": 480}]},
            "",
            version=po.version,
            user=maker,
        )
    assert exc.value.error_code == "reason_required"
    with pytest.raises(DomainError) as exc:
        po_services.amend_po(po.number, {}, "Nothing to change", version=po.version, user=maker)
    assert exc.value.error_code == "no_change"

    lower = po_services.amend_po(
        po.number, {"lines": [{"id": line.pk, "unit_price": 480}]}, "Supplier agreed a lower price",
        version=po.version, user=maker,
    )  # fmt: skip
    assert (lower.status, lower.revision_no) == ("APPROVED", 1)  # cheaper: no second approval
    revisions = po_selectors.revisions(lower)
    assert [r["revision_no"] for r in revisions] == [0, 1]
    assert any("price" in c and "520" in c and "480" in c for c in revisions[1]["changes"])
    assert "Supplier agreed a lower price" in revisions[1]["summary"]

    higher = po_services.amend_po(
        po.number, {"lines": [{"id": line.pk, "unit_price": 600}]}, "Raw material rose",
        version=lower.version, user=maker,
    )  # fmt: skip
    assert (higher.status, higher.revision_no, higher.submitted_by) == (
        "PENDING_APPROVAL",
        2,
        maker,
    )
    again = po_services.approve_po(higher.number, version=higher.version, user=boss)
    assert again.status == "APPROVED"


@pytest.mark.django_db
def test_quantity_amendments_follow_the_requisition_and_stop_at_received(trio):
    rfq, a, b, c = trio
    maker = person("m@example.com", *MAKER)
    boss = person("b@example.com", "purchase_order.approve")
    pr_line = rfq.lines.get().pr_line
    po = approve(ordered(trio, (a, D("1500"), "on time"), user=maker)[0], boss)
    line = po.lines.get()
    line.qty_received = D("400")
    line.save()
    with pytest.raises(DomainError) as exc:
        po_services.amend_po(
            po.number,
            {"lines": [{"id": line.pk, "qty": D("300")}]},
            "Cut the order",
            version=po.version,
            user=maker,
        )
    assert exc.value.error_code == "below_received"
    cut = po_services.amend_po(
        po.number,
        {"lines": [{"id": line.pk, "qty": D("1000")}]},
        "Cut the order",
        version=po.version,
        user=maker,
    )
    pr_line.refresh_from_db()
    assert cut.status == "APPROVED" and pr_line.qty_ordered == D("1000")
    assert PurchaseRequisition.objects.get(pk=pr_line.requisition_id).status == "PARTIALLY_ORDERED"
    assert selectors.get_on_order(pr_line.item.ref) == D("600")  # 1,000 ordered less 400 received


@pytest.mark.django_db
def test_cancel_and_short_close(trio):
    rfq, a, b, c = trio
    maker = person("m@example.com", *MAKER)
    boss = person("b@example.com", "purchase_order.approve")
    pr_line = rfq.lines.get().pr_line
    shortage = with_shortage(pr_line)
    po = approve(ordered(trio, (a, D("1500"), "on time"), user=maker)[0], boss)
    with pytest.raises(DomainError) as exc:
        po_services.cancel_po(po.number, "", version=po.version, user=maker)
    assert exc.value.error_code == "reason_required"

    line = po.lines.get()
    line.qty_received = D("200")
    line.save()
    with pytest.raises(DomainError) as exc:
        po_services.cancel_po(po.number, "Changed our mind", version=po.version, user=maker)
    assert exc.value.error_code == "received"
    closed = po_services.short_close_po(
        po.number, "Supplier cannot deliver the rest", version=po.version, user=maker
    )
    pr_line.refresh_from_db()
    shortage.refresh_from_db()
    assert closed.status == "SHORT_CLOSED"
    assert pr_line.qty_ordered == D("200")  # only what arrived stays ordered
    assert selectors.get_on_order(pr_line.item.ref) == 0
    assert shortage.status == "IN_PR" and shortage.expected_arrival is None

    # A fresh order for another line: cancelling it hands everything back.
    second = approved_line(pr_line.item, "300")
    po2 = po_services.create_po_direct(
        [second.pk], b.code, "Single source for urgent need", user=maker
    )
    po2_line = po2.lines.get()
    po_services.update_po(
        po2.number,
        {"lines": [{"id": po2_line.pk, "unit_price": 100}]},
        version=po2.version,
        user=maker,
    )
    final = approve(po2, boss)
    second.refresh_from_db()
    assert second.qty_ordered == D("300")
    gone = po_services.cancel_po(final.number, "Wrong supplier", version=final.version, user=maker)
    second.refresh_from_db()
    assert gone.status == "CANCELLED" and second.qty_ordered == 0
    assert PurchaseRequisition.objects.get(pk=second.requisition_id).status == "APPROVED"


@pytest.mark.django_db
def test_direct_po_rules(item):
    maker = person("m@example.com", *MAKER)
    sup = supplier("S1")
    black = supplier("S2", status="BLACKLISTED")
    ItemSupplier.objects.create(
        item=item, supplier=sup, purchase_uom="kg", last_price=450, lead_time_days=4, preferred=True
    )
    line = approved_line(item, "800")
    with pytest.raises(DomainError) as exc:
        po_services.create_po_direct([line.pk], sup.code, "  ", user=maker)
    assert exc.value.error_code == "reason_required"
    with pytest.raises(DomainError) as exc:
        po_services.create_po_direct([line.pk], black.code, "Urgent breakdown", user=maker)
    assert exc.value.error_code == "blacklisted"
    po = po_services.create_po_direct([line.pk], sup.code, "Urgent breakdown", user=maker)
    made = po.lines.get()
    assert (po.direct_reason, po.rfq, made.unit_price, made.stock_qty) == (
        "Urgent breakdown",
        None,
        450,
        D("800"),
    )
    assert made.expected_delivery == timezone.localdate() + timedelta(days=4)
    with pytest.raises(DomainError) as exc:
        po_services.create_po_direct([line.pk], sup.code, "Urgent breakdown", user=maker)
    assert exc.value.error_code == "already_ordered"
    rfq_line = approved_line(item, "100")
    from apps.purchase import services

    rfq = services.create_rfq([rfq_line.pk])
    assert rfq.number
    with pytest.raises(DomainError) as exc:
        po_services.create_po_direct([rfq_line.pk], sup.code, "Urgent breakdown", user=maker)
    assert exc.value.error_code == "already_in_rfq"


@pytest.mark.django_db
def test_ordering_beyond_the_requisition_needs_a_reason(item):
    maker = person("m@example.com", *MAKER)
    sup = supplier("S1")
    line = approved_line(item, "100")
    po = po_services.create_po_direct([line.pk], sup.code, "Single source supplier", user=maker)
    row = po.lines.get()
    po_services.update_po(
        po.number,
        {"lines": [{"id": row.pk, "qty": D("150"), "unit_price": 100}]},
        version=po.version,
        user=maker,
    )
    po = PurchaseOrder.objects.get(pk=po.pk)
    with pytest.raises(DomainError) as exc:
        po_services.submit_po(po.number, version=po.version, user=maker)
    assert exc.value.error_code == "over_order"
    po_services.update_po(
        po.number,
        {"lines": [{"id": row.pk, "over_reason": "Minimum order is 150"}]},
        version=po.version,
        user=maker,
    )
    po = PurchaseOrder.objects.get(pk=po.pk)
    assert (
        po_services.submit_po(po.number, version=po.version, user=maker).status
        == "PENDING_APPROVAL"
    )


@pytest.mark.django_db
def test_sending_keeps_the_pdf_and_mails_the_supplier(trio):
    rfq, a, b, c = trio
    maker = person("m@example.com", *MAKER)
    boss = person("b@example.com", "purchase_order.approve")
    po = ordered(trio, (a, D("1500"), "on time"), user=maker)[0]
    with pytest.raises(DomainError) as exc:
        po_services.send_po(po.number, version=po.version, user=maker)
    assert exc.value.error_code == "invalid_status"
    po = approve(po, boss)
    mail.outbox.clear()
    sent, warnings = po_services.send_po(po.number, version=po.version, user=maker)
    assert (sent.status, warnings) == ("SENT", [])
    assert mail.outbox[0].to == [a.email] and mail.outbox[0].attachments[0][1].startswith(b"%PDF")
    doc = Document.objects.get(
        owner_type="PO", owner_ref=po.number, doc_type="PO_PDF", is_active=True
    )
    assert doc.supplier is None and doc.original_name == f"{po.number}.pdf"
    again, _ = po_services.send_po(po.number, version=sent.version, user=maker)
    assert (
        Document.objects.filter(owner_ref=po.number, doc_type="PO_PDF", is_active=True).count() == 1
    )
    assert again.status == "SENT"


@pytest.mark.django_db
def test_overdue_and_overview(trio):
    maker = person("m@example.com", *MAKER)
    boss = person("b@example.com", "purchase_order.approve")
    rfq, a, b, c = trio
    po = approve(ordered(trio, (a, D("1500"), "on time"), user=maker)[0], boss)
    assert po_selectors.is_overdue(PurchaseOrder.objects.get(pk=po.pk)) is False
    PurchaseOrder.objects.filter(pk=po.pk).update(
        expected_delivery=timezone.localdate() - timedelta(days=2)
    )
    assert po_selectors.is_overdue(PurchaseOrder.objects.get(pk=po.pk)) is True
    board = po_selectors.overview()
    assert (board["overdue"], board["open_value_aed"]) == (1, po.total_aed)


@pytest.mark.django_db
def test_api_flow_and_permissions(trio):
    rfq, a, b, c = trio
    choose(rfq, (a, D("1500"), "on time"))
    maker = client_with("m@example.com", *MAKER, "rfq.view", "rfq.create")
    boss = client_with("b@example.com", "purchase_order.view", "purchase_order.approve")
    nobody = client_with("n@example.com")
    assert nobody.get(f"{BASE}purchase-orders/").status_code == 403
    preview = maker.get(f"{BASE}rfqs/{rfq.number}/po-preview/").json()
    assert preview[0]["supplier_code"] == "A" and preview[0]["lines"][0]["total_aed"] == 780_000

    made = maker.post(
        f"{BASE}rfqs/{rfq.number}/create-pos/", {"version": fresh(rfq).version}, format="json"
    )
    assert made.status_code == 201, made.content
    number = made.json()["orders"][0]["number"]
    one = f"{BASE}purchase-orders/{number}/"
    body = maker.get(one).json()
    assert body["status"] == "DRAFT" and body["actions"] == ["edit", "submit", "cancel"]
    assert body["lines"][0]["sources"] == [] and body["lines"][0]["pr_number"].startswith("PR-")
    line = body["lines"][0]

    edited = maker.put(
        one,
        {
            "version": body["version"],
            "notes": "Deliver to gate 2",
            "lines": [{"id": line["id"], "discount_pct": "5"}],
        },
        format="json",
    )
    assert edited.status_code == 200 and edited.json()["notes"] == "Deliver to gate 2"
    stale = maker.put(one, {"version": body["version"]}, format="json")
    assert stale.json()["error"]["code"] == "version_conflict"
    assert (
        maker.put(
            one, {"version": 1, "lines": [{"id": line["id"], "vat_code": "BAD"}]}, format="json"
        ).status_code
        == 400
    )

    sub = maker.post(f"{one}submit/", {"version": edited.json()["version"]}, format="json")
    assert sub.json()["status"] == "PENDING_APPROVAL" and sub.json()["actions"] == ["cancel"]
    deny = maker.post(f"{one}approve/", {"version": sub.json()["version"]}, format="json")
    assert deny.status_code == 403
    seen = boss.get(one).json()
    assert seen["actions"] == ["approve", "reject"] and seen["approval_block"] == ""
    ok = boss.post(f"{one}approve/", {"version": seen["version"]}, format="json")
    assert ok.json()["status"] == "APPROVED" and "send" not in boss.get(one).json()["actions"]

    sent = maker.post(f"{one}send/", {"version": ok.json()["version"]}, format="json")
    assert sent.json()["status"] == "SENT" and sent.json()["send_warnings"] == []
    pdf = maker.get(f"{one}pdf/")
    assert pdf["Content-Type"] == "application/pdf" and pdf.content.startswith(b"%PDF")
    files = maker.get(
        "/api/v1/purchase/documents/", {"owner_type": "PO", "owner_id": number}
    ).json()
    assert [f["doc_type"] for f in files] == ["PO_PDF"] and files[0]["can_delete"] is False
    assert maker.get(f"{one}revisions/").json()[0]["revision_no"] == 0

    listed = maker.get(f"{BASE}purchase-orders/", {"status": "SENT", "search": a.code}).json()
    assert listed["count"] == 1 and listed["results"][0]["number"] == number
    assert maker.get(f"{BASE}purchase-orders/", {"status": "DRAFT"}).json()["count"] == 0
    overview = maker.get(f"{BASE}purchase-orders/overview/").json()
    assert overview["awaiting_delivery"] == 1 and overview["status_counts"] == {"SENT": 1}
    assert maker.get(f"{BASE}purchase-orders/PO-0000/").status_code == 404

    cancelled = maker.post(
        f"{one}short-close/",
        {"version": sent.json()["version"], "reason": "Not needed"},
        format="json",
    )
    assert cancelled.json()["status"] == "SHORT_CLOSED"


@pytest.mark.django_db
def test_direct_po_endpoint(item):
    maker = client_with("m@example.com", *MAKER)
    sup = supplier("S1")
    line = approved_line(item, "50")
    bad = maker.post(
        f"{BASE}purchase-orders/direct/",
        {"pr_line_ids": [line.pk], "supplier": sup.code, "reason": ""},
        format="json",
    )
    assert bad.json()["error"]["code"] == "reason_required"
    ok = maker.post(
        f"{BASE}purchase-orders/direct/",
        {"pr_line_ids": [line.pk], "supplier": sup.code, "reason": "Only one supplier"},
        format="json",
    )
    assert ok.status_code == 201 and ok.json()["direct_reason"] == "Only one supplier"
    assert ok.json()["warnings"] == []


@pytest.mark.django_db
def test_demo_seed_makes_each_state_once_without_mail():
    seed_masters()
    currency("AED", "1")
    currency("USD", "3.6725")
    inventory.seed_opening_stock()
    seed_temp_requests()
    seed_purchase(None)  # no second person yet, so no orders
    boss = person("seed@example.com", "purchase_order.approve_unlimited")
    mail.outbox.clear()
    assert po_seed.run(boss) == 4
    states = sorted(PurchaseOrder.objects.values_list("status", flat=True))
    assert states == ["CANCELLED", "PENDING_APPROVAL", "SENT", "SENT"]
    assert PurchaseOrder.objects.filter(revision_no=1).get().status == "SENT"
    assert po_selectors.overview()["overdue"] == 1
    assert RFQ.objects.get(title="PVC compound 1.5 t").status == "EVALUATED"
    assert mail.outbox == []
    assert po_seed.run(boss) == 0
