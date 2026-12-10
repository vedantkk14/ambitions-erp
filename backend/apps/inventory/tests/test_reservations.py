import threading
from dataclasses import replace
from decimal import Decimal

import pytest
from django.db import connection

from apps.core.exceptions import DomainError
from apps.core.models import Location
from apps.inventory import selectors, services
from apps.inventory.models import Reservation, Shortage, StockMovement
from apps.inventory.mr_data import MaterialRequestData, MRLine

from .test_ledger import client_with, location, make_item, post, row

D = Decimal


def request_for(item, qty, number="MR-1", uom=None, **extra):
    line = MRLine(f"{number}-L1", item.ref, D(qty), uom)
    return MaterialRequestData(number=number, lines=(line,), **extra)


def with_qty(mr, qty):
    return replace(mr, lines=(replace(mr.lines[0], qty=D(qty)),))


def reserve(item, qty, line="L1"):
    return services.reserve(
        item_ref=item.ref, qty=D(qty), source_type="MR", source_ref="MR-1", source_line_ref=line
    )


@pytest.fixture
def item(db):
    item = make_item("RES-1")
    post(item, "3000")
    return item


def open_shortages():
    return list(Shortage.objects.exclude(status="CANCELLED").values_list("qty", flat=True))


@pytest.mark.django_db
def test_partial_request_reserves_what_there_is_and_is_idempotent(item):
    mr = request_for(item, "4", uom="TON")
    preview = selectors.check_availability(mr)[0]
    assert (preview["to_reserve"], preview["shortage"]) == (3000, 1000)
    assert not Reservation.objects.exists()

    first = services.process_material_request(mr)
    assert first["status"] == "PARTIALLY_READY"
    assert open_shortages() == [1000]
    summary = selectors.get_stock_summary(item.ref)
    assert (summary["on_hand"], summary["locked"], summary["available"]) == (3000, 3000, 0)

    again = services.process_material_request(mr)
    assert again["reservations"] == []
    assert Reservation.objects.count() == 1 and Shortage.objects.count() == 1


@pytest.mark.django_db
def test_reserve_refuses_more_than_available(item):
    with pytest.raises(services.InsufficientStock):
        reserve(item, "3001")
    assert not Reservation.objects.exists()


@pytest.mark.django_db
def test_release_frees_stock(item):
    ref = reserve(item, "100").reservation_ref
    assert ref.startswith("LCK-")
    services.release(reservation_ref=ref, qty=D("40"), reason="less needed")
    assert selectors.get_available(item.ref) == 2940
    assert services.release(reservation_ref=ref, reason="done").released_qty == 60
    assert Reservation.objects.get(number=ref).status == "RELEASED"
    with pytest.raises(DomainError):
        services.release(reservation_ref=ref, reason="again")


@pytest.mark.django_db
def test_issue_consumes_the_reservation_oldest_lot_first(item):
    post(item, "500", where="STORE")
    ref = reserve(item, "3200").reservation_ref
    lines = Reservation.objects.get(number=ref).lines.all()
    assert [(x.location.code, x.qty) for x in lines] == [("YARD", 3000), ("STORE", 200)]

    receipt = services.issue_material(reservation_ref=ref, qty=D("3100"))
    movements = StockMovement.objects.filter(movement_type="ISSUE")
    assert [m.qty for m in movements] == [-3000, -100]
    assert len(receipt.movement_ref.split(",")) == 2
    reservation = Reservation.objects.get(number=ref)
    assert (reservation.status, reservation.remaining) == ("PARTIALLY_ISSUED", 100)
    assert selectors.get_available(item.ref) == 300
    services.issue_material(reservation_ref=ref, qty=D("100"))
    assert Reservation.objects.get(number=ref).status == "ISSUED"


@pytest.mark.django_db
def test_other_outflows_cannot_take_reserved_stock(item):
    reserve(item, "2900")
    for kind in ("ADJUSTMENT", "TRANSFER_OUT", "DISPATCH", "ISSUE"):
        with pytest.raises(services.StockLocked):
            post(item, "-101", kind=kind)
    post(item, "-100")
    with pytest.raises(DomainError) as exc:
        services.import_stock(rows=[row(item.code, "10")], file_name="a.csv", size=1)
    assert "reserved" in exc.value.extra["rows"][0]["error"]


@pytest.mark.django_db
@pytest.mark.parametrize("kind", ["QC_HOLD", "WIP", "SCRAP"])
def test_unusable_locations_are_never_reserved(kind):
    item = make_item("HELD-1")
    held = Location.objects.create(code=f"H-{kind}", name=kind, location_type=kind)
    services.post_movement(
        item=item,
        location=held,
        qty=D("50"),
        movement_type="ADJUSTMENT",
        source_type="T",
        source_id="T",
    )
    with pytest.raises(services.InsufficientStock):
        reserve(item, "1")
    assert services.process_material_request(request_for(item, "5"))["status"] == "PENDING"


@pytest.mark.django_db
def test_quantity_changes_and_cancel(item):
    mr = request_for(item, "4000")
    services.process_material_request(mr)

    # Down to 3500: only the shortage shrinks. Down to 2000: release, no shortage left.
    services.handle_mr_change(with_qty(mr, "3500"))
    assert open_shortages() == [500]
    services.handle_mr_change(with_qty(mr, "2000"))
    assert open_shortages() == []
    assert selectors.get_stock_summary(item.ref)["locked"] == 2000

    services.handle_mr_change(with_qty(mr, "3200"))
    assert open_shortages() == [200]
    assert selectors.get_stock_summary(item.ref)["locked"] == 3000

    services.handle_mr_change(replace(mr, status="CANCELLED"))
    assert open_shortages() == []
    assert selectors.get_stock_summary(item.ref)["locked"] == 0


@pytest.mark.django_db
def test_cancel_warns_about_a_shortage_already_in_a_requisition(item):
    mr = request_for(item, "4000")
    services.process_material_request(mr)
    shortage = Shortage.objects.get()
    shortage.status = "IN_PR"
    shortage.save()
    warnings = services.handle_mr_change(replace(mr, status="CANCELLED"))
    assert "In PR" in warnings[0]
    shortage.refresh_from_db()
    assert shortage.status == "IN_PR"


@pytest.mark.django_db
def test_finished_goods_receipt(item):
    receipt = services.receive_finished_goods(
        item_ref=item.ref, qty=D("5"), production_ref="WO-1", location="STORE"
    )
    movement = StockMovement.objects.get(pk=int(receipt.movement_ref))
    assert (movement.movement_type, movement.location.code) == ("FG_RECEIPT", "STORE")
    location("QC")
    with pytest.raises(DomainError):
        services.receive_finished_goods(
            item_ref=item.ref, qty=D("1"), production_ref="WO-1", location="QC"
        )


@pytest.mark.django_db(transaction=True)
def test_concurrent_reservations_cannot_over_reserve():
    item = make_item("RACE-2")
    post(item, "10")
    barrier, results = threading.Barrier(2), []

    def take(line):
        try:
            barrier.wait(timeout=10)
            reserve(item, "7", line)
            results.append("ok")
        except services.InsufficientStock:
            results.append("short")
        finally:
            connection.close()

    threads = [threading.Thread(target=take, args=(f"L{n}",)) for n in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)
    assert sorted(results) == ["ok", "short"]
    assert selectors.get_available(item.ref) == 3


@pytest.mark.django_db
def test_api_flow_on_the_seed():
    from apps.catalog.services import seed_masters
    from apps.inventory.temp_mr.seed import seed_temp_requests

    seed_masters()
    services.seed_opening_stock()
    assert seed_temp_requests() == 6
    assert seed_temp_requests() == 0
    assert selectors.get_stock_summary("inv_032")["locked"] == 0  # cancelled request released

    viewer = client_with("v@example.com", "inventory.view")
    base = "/api/v1/inventory/"
    assert viewer.post(f"{base}temp-mrs/TEMP-MR-1002/process/").status_code == 403
    client = client_with("l@example.com", "inventory.view", "inventory.value", "inventory.lock")
    preview = client.get(f"{base}temp-mrs/TEMP-MR-1002/check/").json()[0]
    assert (preview["to_reserve"], preview["shortage"]) == (3000, 1000)
    done = client.post(f"{base}temp-mrs/TEMP-MR-1002/process/").json()
    assert done["status"] == "PARTIALLY_READY"

    rows = client.get(f"{base}reservations/?status=ACTIVE").json()["results"]
    assert [r["remaining"] for r in rows] == [3000]
    assert client.get(f"{base}reservations/{rows[0]['ref']}/").status_code == 200
    assert client.get(f"{base}reservations/overview/").json()["partially_ready"] == 1
    grouped = client.get(f"{base}shortages/?group=item").json()["results"]
    assert (grouped[0]["qty"], grouped[0]["request_count"]) == (1000, 1)
    listed = client.get(f"{base}temp-mrs/").json()[1]
    assert listed["material"]["status"] == "PARTIALLY_READY"
    assert (listed["lines"][0]["uom"], listed["lines"][0]["base_uom"]) == ("t", "kg")

    released = client.post(
        f"{base}reservations/release/",
        {"refs": [rows[0]["ref"]], "qty": "1000", "reason": "test"},
        format="json",
    )
    assert released.json()[0]["released_qty"] == 1000
    assert client.post(f"{base}temp-mrs/TEMP-MR-1002/cancel/").status_code == 200
    assert selectors.get_stock_summary("inv_016")["locked"] == 0
    assert client.get(f"{base}shortages/").json()["count"] == 0
