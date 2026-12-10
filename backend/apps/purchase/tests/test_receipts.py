# ruff: noqa: F811 - pytest fixtures imported from other tests are re-declared as arguments
from decimal import Decimal

import pytest

from apps.core.exceptions import DomainError
from apps.inventory import selectors as stock
from apps.inventory.models import StockMovement
from apps.inventory.tests.test_ledger import client_with, location
from apps.purchase import receipt_services, selectors
from apps.purchase.models import PurchaseOrder
from apps.purchase.tests.test_orders import MAKER, approve, ordered, person
from apps.purchase.tests.test_rfq import item, media, trio  # noqa: F401

D = Decimal
BASE = "/api/v1/purchase/receipts/"


@pytest.fixture
def po(trio):
    """Approved order for 1,500 kg at AED 5.20."""
    location("QC")
    maker = person("m@example.com", *MAKER)
    boss = person("b@example.com", "purchase_order.approve")
    return approve(ordered(trio, (trio[1], D("1500"), "on time"), user=maker)[0], boss)


@pytest.fixture
def keeper(db):
    return person("k@example.com", "receiving.create")


def draft(po, qty, user, **header):
    line = po.lines.get()
    return receipt_services.create_receipt(
        po.number, {**header, "lines": [{"po_line": line.pk, "qty": D(qty)}]}, user=user
    )


def post(receipt, user):
    return receipt_services.post_receipt(receipt.number, version=receipt.version, user=user)


def now(po):
    return PurchaseOrder.objects.get(pk=po.pk)


@pytest.mark.django_db
def test_posting_puts_stock_in_qc_hold_and_counts_it_on_the_order(po, keeper):
    line = po.lines.get()
    receipt, warnings = post(draft(po, "500", keeper, supplier_dn_no="DN-1"), keeper)
    assert (receipt.status, receipt.inspection_status, warnings) == ("POSTED", "PENDING", [])
    assert receipt.number.startswith("RCV-")
    move = StockMovement.objects.get(source_id=receipt.number)
    assert (move.movement_type, move.location.code, move.qty, move.unit_cost) == (
        "RECEIPT",
        "QC",
        D("500"),
        520,
    )
    line.refresh_from_db()
    assert (line.qty_received, now(po).status) == (D("500"), "PARTIALLY_RECEIVED")
    summary = stock.get_stock_summary(line.item.ref)
    assert (summary["in_inspection"], summary["available"], summary["on_order"]) == (500, 0, 1000)
    pending = selectors.get_receipts_pending_inspection()
    assert [p["receipt_number"] for p in pending] == [receipt.number]
    assert pending[0]["lines"][0]["qty"] == D("500")

    rest, warnings = post(draft(po, "1000", keeper, supplier_dn_no="dn-1"), keeper)
    assert now(po).status == "RECEIVED" and selectors.get_on_order(line.item.ref) == 0
    assert receipt.number in warnings[0]  # same delivery note twice: warned, not blocked
    with pytest.raises(DomainError) as exc:
        draft(po, "1", keeper)
    assert exc.value.error_code == "po_not_open"


@pytest.mark.django_db
def test_more_than_two_percent_over_needs_permission_and_a_reason(po, keeper):
    with pytest.raises(DomainError) as exc:
        post(draft(po, "1531", keeper), keeper)
    assert exc.value.error_code == "over_tolerance"
    assert not StockMovement.objects.filter(source_type="RECEIPT").exists()

    boss = person("o@example.com", "receiving.create", "receiving.over_tolerance")
    receipt = draft(po, "1531", boss)
    with pytest.raises(DomainError) as exc:
        post(receipt, boss)
    assert exc.value.error_code == "over_reason_required"
    receipt = receipt_services.update_receipt(
        receipt.number, {"over_reason": "Full pallet sent"}, version=receipt.version, user=boss
    )
    post(receipt, boss)
    assert now(po).status == "RECEIVED"
    assert selectors.get_on_order(po.lines.get().item.ref) == 0


@pytest.mark.django_db
def test_two_percent_over_is_allowed(po, keeper):
    post(draft(po, "1530", keeper), keeper)
    assert now(po).status == "RECEIVED"


@pytest.mark.django_db
def test_cancel_reverses_stock_and_order_until_inspection_starts(po, keeper):
    line = po.lines.get()
    receipt, _ = post(draft(po, "1500", keeper), keeper)
    cancelled = receipt_services.cancel_receipt(
        receipt.number, "Wrong delivery", version=receipt.version, user=keeper
    )
    line.refresh_from_db()
    assert (cancelled.status, line.qty_received, now(po).status) == ("CANCELLED", 0, "APPROVED")
    summary = stock.get_stock_summary(line.item.ref)
    assert (summary["in_inspection"], summary["on_order"]) == (0, 1500)

    second, _ = post(draft(po, "100", keeper), keeper)
    second.inspection_status = "IN_PROGRESS"
    second.save()
    with pytest.raises(DomainError) as exc:
        receipt_services.cancel_receipt(
            second.number, "Too late", version=second.version, user=keeper
        )
    assert exc.value.error_code == "inspection_started"


@pytest.mark.django_db
def test_items_not_on_the_order_are_blocked(po, keeper):
    with pytest.raises(DomainError) as exc:
        receipt_services.create_receipt(
            po.number, {"lines": [{"po_line": 999999, "qty": D("1")}]}, user=keeper
        )
    assert exc.value.error_code == "not_on_po"


@pytest.mark.django_db
def test_api_flow(po):
    client = client_with("s@example.com", "receiving.view", "receiving.create")
    assert client_with("n@example.com").get(BASE).status_code == 403
    open_orders = client.get(f"{BASE}open-orders/").json()
    assert open_orders[0]["lines"][0]["balance"] == 1500
    made = client.post(
        BASE,
        {
            "po_number": po.number,
            "supplier_dn_no": "DN-9",
            "lines": [{"po_line": open_orders[0]["lines"][0]["po_line"], "qty": "1500"}],
        },
        format="json",
    )
    assert made.status_code == 201, made.content
    one = f"{BASE}{made.json()['number']}/"
    posted = client.post(f"{one}post/", {"version": made.json()["version"]}, format="json")
    assert posted.json()["status"] == "POSTED" and posted.json()["actions"] == ["cancel"]
    assert client.get(BASE, {"tab": "PENDING"}).json()["count"] == 1
    assert client.get(f"{BASE}counts/").json() == {"PENDING": 1}
