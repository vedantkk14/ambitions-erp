import pytest

from apps.catalog.services import seed_masters
from apps.core.models import Currency
from apps.inventory.tests.test_ledger import client_with, make_item
from apps.purchase.models import ItemSupplier, Supplier
from apps.purchase.tests.test_rfq import sent_rfq, supplier  # noqa: F401

BASE = "/api/v1/purchase/"
ALL = ("supplier.view", "supplier.edit", "supplier.status", "mapping.edit", "price.view")


@pytest.fixture(autouse=True)
def money(db):
    seed_masters()
    for code, rate in (("AED", "1"), ("USD", "3.6725")):
        Currency.objects.get_or_create(code=code, defaults={"name": code, "rate_to_aed": rate})


@pytest.fixture
def item(db):
    return make_item("PVC-1")


def body(**changes):
    data = {
        "name": "Gulf Wire Co",
        "type": "Manufacturer",
        "categories": ["Mild Steel"],
        "country": "India",
        "currency": "AED",
        "payment_terms": "Net 30",
        "lead_time_days": 7,
        "status": "ACTIVE",
        "contacts": [
            {
                "name": "Ravi",
                "email": "ravi@gulf.example",
                "phone": "+971 50 123 4567",
                "primary": True,
            }
        ],
    }
    return {**data, **changes}


def make(client, **changes):
    return client.post(f"{BASE}suppliers/", body(**changes), format="json")


@pytest.mark.django_db
def test_create_rules_and_codes():
    client = client_with("a@example.com", *ALL, "supplier.bank")
    first = make(client)
    assert first.status_code == 201, first.content
    assert first.json()["code"] == "SUP-0001"
    assert Supplier.objects.get(code="SUP-0001").email == "ravi@gulf.example"
    assert make(client, name="Second Co").json()["code"] == "SUP-0002"

    uae = make(client, name="Local LLC", country="United Arab Emirates")
    assert uae.json()["error"]["details"]["fields"]["trn"] == "v.trnUae"
    made = make(client, name="Local LLC", country="United Arab Emirates", trn="100200300400001")
    assert made.status_code == 201
    again = make(client, name="Other LLC", country="United Arab Emirates", trn="100200300400001")
    assert again.json()["error"]["code"] == "duplicate_trn"

    held = make(client, name="Held Co", status="ON_HOLD")
    assert held.json()["error"]["code"] == "reason_required"
    black = make(client, name="Bad Co", status="BLACKLISTED", status_reason="Fraud")
    assert black.status_code == 201 and black.json()["status_reason"] == "Fraud"
    two = body(contacts=[{"name": "A B", "primary": True}, {"name": "C D", "primary": True}])
    assert (
        client.post(f"{BASE}suppliers/", two, format="json").json()["error"]["code"]
        == "one_primary"
    )
    assert make(client, trn="12345").status_code == 400
    assert make(client, payment_terms="Whenever").status_code == 400


@pytest.mark.django_db
def test_bank_status_and_versions_are_gated():
    full = client_with("f@example.com", *ALL, "supplier.bank")
    bank = {
        "bank_name": "ENBD",
        "account_name": "Gulf Wire",
        "iban": "AE070331234567890123456",
        "swift": "EBILAEAD",
    }
    made = full.post(f"{BASE}suppliers/", body(bank=bank), format="json").json()
    assert made["bank"]["iban"] == "AE070331234567890123456"

    editor = client_with("e@example.com", "supplier.view", "supplier.edit")
    seen = editor.get(f"{BASE}suppliers/{made['code']}/").json()
    assert seen["bank"] is None and seen["bank_hidden"] is True
    # Saving without the bank permission leaves the stored bank details alone.
    edit = {**body(name="Gulf Wire Co Ltd"), "version": seen["version"]}
    saved = editor.put(f"{BASE}suppliers/{made['code']}/", edit, format="json")
    assert saved.status_code == 200, saved.content
    assert full.get(f"{BASE}suppliers/{made['code']}/").json()["bank"]["iban"].startswith("AE07")
    stale = editor.put(f"{BASE}suppliers/{made['code']}/", edit, format="json")
    assert stale.json()["error"]["code"] == "version_conflict"
    hold = {**body(status="ON_HOLD", status_reason="x"), "version": saved.json()["version"]}
    assert editor.put(f"{BASE}suppliers/{made['code']}/", hold, format="json").status_code == 403
    assert (
        editor.post(
            f"{BASE}suppliers/{made['code']}/status/",
            {"status": "ON_HOLD", "reason": "Review", "version": 2},
            format="json",
        ).status_code
        == 403
    )

    changed = full.post(
        f"{BASE}suppliers/{made['code']}/status/",
        {"status": "ON_HOLD", "reason": "Review", "version": saved.json()["version"]},
        format="json",
    )
    assert changed.json()["status"] == "ON_HOLD"
    assert changed.json()["activity"][0]["action"] == "Status → On hold"
    no_reason = full.post(
        f"{BASE}suppliers/{made['code']}/status/",
        {"status": "BLACKLISTED", "reason": "", "version": changed.json()["version"]},
        format="json",
    )
    assert no_reason.json()["error"]["code"] == "reason_required"
    assert client_with("n@example.com").get(f"{BASE}suppliers/").status_code == 403


@pytest.mark.django_db
def test_list_filters_counts_duplicates_and_delete(item):
    client = client_with("a@example.com", *ALL)
    make(client)
    make(client, name="Second Co", categories=["Aluminium"], status="ON_HOLD", status_reason="Slow")
    listed = client.get(f"{BASE}suppliers/", {"category": "Aluminium"}).json()
    assert listed["count"] == 1 and listed["results"][0]["name"] == "Second Co"
    assert (
        client.get(f"{BASE}suppliers/", {"search": "gulf", "ordering": "-name"}).json()["count"]
        == 1
    )
    counts = client.get(f"{BASE}suppliers/counts/").json()
    assert (counts["all"], counts["ACTIVE"], counts["ON_HOLD"]) == (2, 1, 1)
    dupes = client.get(f"{BASE}suppliers/duplicates/", {"name": "Gulf Wire Co LLC"}).json()
    assert dupes[0]["code"] == "SUP-0001"

    used = supplier("USED")
    sent_rfq(item, used)
    gone = client.delete(f"{BASE}suppliers/USED/")
    assert gone.json()["error"]["code"] == "supplier_in_use"
    assert client.delete(f"{BASE}suppliers/SUP-0002/").status_code == 204
    assert client.get(f"{BASE}suppliers/SUP-0002/").status_code == 404
    assert client.get(f"{BASE}suppliers/").json()["count"] == 2  # SUP-0001 and USED


def mapped(client, supplier_code, item, **changes):
    data = {
        "item_id": item.ref,
        "supplier_id": supplier_code,
        "purchase_uom": "kg",
        "conversion": "1",
        "last_price": 500,
        "currency": "AED",
        "moq": "10",
        "lead_time_days": 5,
        "preferred": False,
        **changes,
    }
    return client.post(f"{BASE}item-suppliers/", data, format="json")


@pytest.mark.django_db
def test_mapping_rules(item):
    client = client_with("a@example.com", *ALL)
    a = supplier("A")
    supplier("B")
    black = supplier("X", status="BLACKLISTED")
    first = mapped(client, "A", item)
    assert first.status_code == 201, first.content
    assert first.json()["preferred"] is True  # the only supplier becomes the preferred one
    assert mapped(client, "A", item).json()["error"]["code"] == "duplicate_pair"
    assert mapped(client, black.code, item).json()["error"]["code"] == "blacklisted"
    assert mapped(client, "B", item, conversion="0").status_code == 400

    second = mapped(client, "B", item, preferred=True).json()
    assert second["preferred"] is True
    assert ItemSupplier.objects.filter(item=item, preferred=True).count() == 1
    assert ItemSupplier.objects.get(supplier=a).preferred is False

    edited = client.put(
        f"{BASE}item-suppliers/{second['id']}/",
        {**mapped_body(item, "B"), "version": 1},
        format="json",
    )
    assert edited.status_code == 200, edited.content
    stale = client.put(
        f"{BASE}item-suppliers/{second['id']}/",
        {**mapped_body(item, "B"), "version": 1},
        format="json",
    )
    assert stale.json()["error"]["code"] == "version_conflict"

    assert client.delete(f"{BASE}item-suppliers/{second['id']}/").status_code == 204
    assert ItemSupplier.objects.get(supplier=a, item=item).preferred is True  # next one takes over
    back = mapped(client, "B", item)
    assert back.status_code == 201 and back.json()["id"] == second["id"]  # the old row returns

    viewer = client_with("v@example.com", "supplier.view")
    assert viewer.get(f"{BASE}item-suppliers/").json()["results"][0]["last_price"] is None
    assert (
        viewer.post(f"{BASE}item-suppliers/", mapped_body(item, "A"), format="json").status_code
        == 403
    )
    noprice = client_with("p@example.com", "supplier.view", "mapping.edit")
    c = supplier("C")
    made = mapped(noprice, c.code, item).json()
    assert made["last_price"] is None
    assert ItemSupplier.objects.get(pk=made["id"]).last_price is None  # price needs price.view


def mapped_body(item, code):
    return {
        "item_id": item.ref, "supplier_id": code, "purchase_uom": "kg", "conversion": "1",
        "last_price": 600, "currency": "AED", "moq": "5", "lead_time_days": 4, "preferred": False,
    }  # fmt: skip


@pytest.mark.django_db
def test_bulk_validate_filters_items_and_dashboard(item):
    client = client_with("a@example.com", *ALL)
    supplier("A")
    supplier("B", status="BLACKLISTED")
    rows = [mapped_body(item, "A"), mapped_body(item, "A"), mapped_body(item, "B")]
    checked = client.post(f"{BASE}item-suppliers/validate/", {"rows": rows}, format="json").json()
    assert (
        checked[0] == {}
        and checked[1]["supplier_id"] == "v.duplicateInFile"
        and "supplier_id" in checked[2]
    )
    bad = client.post(f"{BASE}item-suppliers/bulk/", {"rows": rows}, format="json")
    assert bad.json()["error"]["code"] == "invalid_rows" and ItemSupplier.objects.count() == 0
    ok = client.post(f"{BASE}item-suppliers/bulk/", {"rows": rows[:1]}, format="json")
    assert ok.status_code == 201 and ok.json() == {"created": 1}

    mine = client.get(f"{BASE}catalog-items/", {"search": "PVC-1"}).json()
    assert "PVC-1" in [r["code"] for r in mine["results"]]
    open_items = client.get(f"{BASE}catalog-items/", {"unmapped": "true"}).json()
    assert "PVC-1" not in [r["code"] for r in open_items["results"]]
    assert client.get(f"{BASE}catalog-items/{item.ref}/").json()["id"] == item.ref
    counts = client.get(f"{BASE}item-suppliers/counts/").json()
    assert counts["all"] == 1 and counts["preferred"] == 1
    board = client.get(f"{BASE}dashboard/").json()
    assert board["kpis"]["mappings"] == 1
    assert board["kpis"]["unmapped_items"] == open_items["count"]
    look = client.get(f"{BASE}lookups/").json()
    assert {c["code"] for c in look["currencies"]} >= {"AED", "USD"} and "kg" in look["uoms"]
    assert client.get(f"{BASE}item-suppliers/lookups/").json()["suppliers"]
