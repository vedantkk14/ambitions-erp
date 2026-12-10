# ruff: noqa: F811 - pytest fixtures imported from other tests are re-declared as arguments
from decimal import Decimal

import pytest

from apps.catalog.models import MaterialType
from apps.core.exceptions import DomainError
from apps.inventory.models import StockMovement
from apps.inventory.tests.test_ledger import client_with
from apps.purchase import inspection_services as svc
from apps.purchase import receipt_services, selectors
from apps.purchase.models import InspectionParameter, PurchaseReturn
from apps.purchase.tests.test_orders import person
from apps.purchase.tests.test_receipts import draft, keeper, now, po, post  # noqa: F401
from apps.purchase.tests.test_rfq import item, media, trio  # noqa: F401

D = Decimal
BASE = "/api/v1/purchase/inspections/"


@pytest.fixture
def receipt(po, keeper):
    """1,000 kg of the 1,500 kg order, waiting in QC hold."""
    return post(draft(po, "1000", keeper), keeper)[0]


@pytest.fixture
def inspector(db):
    return person("q@example.com", "qc.inspect")


def fill(inspection, user, accepted=0, rejected=0, hold=0, **extra):
    line = svc.lines_of(inspection)[0]
    row = {
        "id": line.pk,
        "qty_accepted": D(accepted),
        "qty_rejected": D(rejected),
        "qty_hold": D(hold),
        **extra,
    }
    return svc.update_inspection(inspection.number, [row], version=inspection.version, user=user)


def complete(inspection, user):
    return svc.complete_inspection(inspection.number, version=inspection.version, user=user)


@pytest.mark.django_db
def test_quantities_must_add_up_to_what_was_received(receipt, inspector):
    inspection = svc.start_inspection(receipt.number, user=inspector)
    assert inspection.number.startswith("QI-")
    assert svc.start_inspection(receipt.number, user=inspector).pk == inspection.pk
    inspection = fill(inspection, inspector, accepted=900, rejected=50, reason="Damaged bags")
    with pytest.raises(DomainError) as exc:
        complete(inspection, inspector)
    assert exc.value.error_code == "qty_mismatch"
    inspection = fill(inspection, inspector, accepted=950, rejected=50, reason="")
    with pytest.raises(DomainError) as exc:
        complete(inspection, inspector)
    assert exc.value.error_code == "reason_required"
    inspection = fill(inspection, inspector, accepted=1000)
    done = complete(inspection, inspector)
    receipt.refresh_from_db()
    assert (done.status, done.result, receipt.inspection_status) == ("COMPLETED", "PASS", "DONE")
    assert not PurchaseReturn.objects.exists()


@pytest.mark.django_db
def test_the_receiver_cannot_inspect_their_own_delivery(po, receipt, inspector):
    receiver = receipt.received_by
    with pytest.raises(DomainError) as exc:
        svc.start_inspection(receipt.number, user=receiver)
    assert exc.value.error_code == "inspection_not_allowed"  # no qc.inspect

    both = person("both@example.com", "receiving.create", "qc.inspect")
    mine = post(draft(po, "100", both), both)[0]
    with pytest.raises(DomainError) as exc:
        svc.start_inspection(mine.number, user=both)
    assert "someone else" in exc.value.message
    inspection = fill(svc.start_inspection(mine.number, user=inspector), inspector, accepted=100)
    with pytest.raises(DomainError):
        complete(inspection, both)
    assert complete(inspection, inspector).status == "COMPLETED"

    allowed = person("own@example.com", "receiving.create", "qc.inspect", "qc.inspect_own")
    theirs = post(draft(po, "100", allowed), allowed)[0]
    assert svc.start_inspection(theirs.number, user=allowed).number


@pytest.mark.django_db
def test_rejection_drafts_a_return_and_reopens_the_order(po, receipt, inspector):
    line = po.lines.get()
    inspection = svc.start_inspection(receipt.number, user=inspector)
    inspection = fill(inspection, inspector, accepted=800, rejected=200, reason="Damp and torn")
    movements = StockMovement.objects.count()
    done = complete(inspection, inspector)
    assert done.result == "PARTIAL" and StockMovement.objects.count() == movements
    back = PurchaseReturn.objects.get()
    assert back.number.startswith("PRT-")
    assert (back.status, back.qty, back.po_line_id) == ("DRAFT", D("200"), line.pk)
    line.refresh_from_db()
    assert (line.qty_received, line.qty_rejected, line.qty_balance) == (1000, 200, 700)
    assert selectors.get_on_order(line.item.ref) == D("700")
    ready = selectors.get_inspections_ready_for_grn()
    assert [r["inspection_number"] for r in ready] == [done.number]
    assert ready[0]["lines"][0]["qty_accepted"] == D("800")


@pytest.mark.django_db
def test_rejecting_a_full_delivery_puts_a_received_order_back_on_order(po, keeper, inspector):
    receipt = post(draft(po, "1500", keeper), keeper)[0]
    assert now(po).status == "RECEIVED"
    inspection = svc.start_inspection(receipt.number, user=inspector)
    done = complete(fill(inspection, inspector, rejected=1500, reason="Wrong grade"), inspector)
    assert (done.result, now(po).status) == ("FAIL", "PARTIALLY_RECEIVED")
    assert selectors.get_inspections_ready_for_grn() == []


@pytest.mark.django_db
def test_held_goods_are_reinspected_later(po, receipt, inspector):
    inspection = svc.start_inspection(receipt.number, user=inspector)
    inspection = fill(inspection, inspector, accepted=700, hold=300, reason="Waiting for lab")
    done = complete(inspection, inspector)
    receipt.refresh_from_db()
    assert receipt.inspection_status == "IN_PROGRESS"
    with pytest.raises(DomainError):  # cannot cancel once inspection has started
        receipt_services.cancel_receipt(
            receipt.number, "Too late now", version=receipt.version, user=receipt.received_by
        )
    line = svc.lines_of(done)[0]
    with pytest.raises(DomainError) as exc:
        svc.resolve_hold(
            done.number,
            [{"id": line.pk, "qty_accepted": 301}],
            version=done.version,
            user=inspector,
        )
    assert exc.value.error_code == "qty_mismatch"
    after = svc.resolve_hold(
        done.number,
        [{"id": line.pk, "qty_accepted": 250, "qty_rejected": 50, "reason": "Lab failed it"}],
        version=done.version,
        user=inspector,
    )
    receipt.refresh_from_db()
    line = svc.lines_of(after)[0]
    assert (line.qty_accepted, line.qty_rejected, line.qty_hold) == (950, 50, 0)
    assert (receipt.inspection_status, after.result) == ("DONE", "PARTIAL")
    assert PurchaseReturn.objects.get().qty == 50


@pytest.mark.django_db
def test_api_flow_with_parameter_checks(receipt):
    material = MaterialType.objects.get_or_create(code="PVC_STEEL", defaults={"name": "PVC"})[0]
    item = receipt.lines.get().item
    item.material_type = material
    item.save()
    check = InspectionParameter.objects.create(
        code="PVC_COAT", name="Coating", material_type=material, min_value=1, max_value=2
    )
    client = client_with("a@example.com", "qc.view", "qc.inspect")
    assert client_with("n@example.com").get(BASE).status_code == 403
    assert client.get(BASE, {"tab": "PENDING"}).json()["count"] == 1
    made = client.post(BASE, {"receipt_number": receipt.number}, format="json")
    assert made.status_code == 201, made.content
    body = made.json()
    one = f"{BASE}{body['number']}/"
    line = body["lines"][0]
    assert line["checks"][0]["parameter"] == check.pk
    saved = client.put(
        one,
        {
            "version": body["version"],
            "lines": [
                {
                    "id": line["id"],
                    "qty_accepted": "700",
                    "qty_rejected": "0",
                    "qty_hold": "300",
                    "reason": "Out of range",
                    "mtc_attached": True,
                    "results": [{"parameter": check.pk, "value": "2.5"}],
                }
            ],
        },
        format="json",
    )
    assert saved.json()["lines"][0]["checks"][0]["passed"] is False
    done = client.post(f"{one}complete/", {"version": saved.json()["version"]}, format="json")
    assert done.json()["actions"] == ["resolve"]
    assert client.get(f"{BASE}counts/").json() == {"ON_HOLD": 1}
