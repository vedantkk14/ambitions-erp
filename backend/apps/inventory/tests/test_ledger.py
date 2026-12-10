import threading
from decimal import Decimal

import pytest
from django.db import connection
from rest_framework.test import APIClient

from apps.accounts.models import Permission, Role, RolePermission, UserRole
from apps.accounts.services import sync_permissions
from apps.catalog import services as catalog_services
from apps.core.exceptions import DomainError
from apps.core.models import Location
from apps.inventory import selectors, services
from apps.inventory.models import ItemStockSetting, LedgerIsAppendOnly, StockBalance, StockMovement
from apps.inventory.mr_data import MaterialRequestData, MRLine

D = Decimal


def make_item(code="LEDGER-1", tracked=False):
    catalog_services.seed_masters()
    item = catalog_services.ensure_seed_item(
        ref=f"i-{code.lower()}", code=code, name=code, item_type="RAW_MATERIAL", uom="KG"
    )
    ItemStockSetting.objects.get_or_create(item=item, defaults={"batch_tracked": tracked})
    return item


def location(code):
    # Transactional tests flush the data migration's rows, so create on demand.
    kind = "QC_HOLD" if code == "QC" else "STORE"
    return Location.objects.get_or_create(
        code=code, defaults={"name": code, "location_type": kind}
    )[0]


def post(item, qty, where="YARD", cost=None, kind="ADJUSTMENT", **extra):
    return services.post_movement(
        item=item,
        location=location(where),
        qty=D(qty),
        unit_cost=cost,
        movement_type=kind,
        source_type="TEST",
        source_id="T",
        **extra,
    )


@pytest.fixture
def item(db):
    return make_item()


@pytest.mark.django_db
def test_balance_is_the_sum_of_movements(item):
    for qty in ("10", "-3.5", "2.25"):
        post(item, qty)
    total = sum(m.qty for m in StockMovement.objects.filter(item=item))
    assert total == StockBalance.objects.get(item=item).on_hand == D("8.750")


@pytest.mark.django_db
def test_negative_balance_is_blocked_and_nothing_is_written(item):
    post(item, "5")
    with pytest.raises(services.InsufficientStock):
        post(item, "-6")
    assert StockMovement.objects.count() == 1
    assert selectors.get_available(item.ref) == 5


@pytest.mark.django_db
def test_qc_hold_is_not_available(item):
    post(item, "10")
    post(item, "4", where="QC")
    summary = selectors.get_stock_summary(item.ref)
    assert (summary["on_hand"], summary["in_inspection"], summary["available"]) == (14, 4, 10)


@pytest.mark.django_db
def test_weighted_average_cost(item):
    post(item, "10", cost=100)
    post(item, "30", cost=200, where="STORE")
    assert selectors.average_costs([item.pk])[item.pk] == 175
    out = post(item, "-5", cost=999)
    assert out.unit_cost == 175
    post(item, "5", cost=500, where="STORE", kind="TRANSFER_IN")
    assert selectors.average_costs([item.pk])[item.pk] == 175
    assert {b.avg_cost for b in StockBalance.objects.filter(item=item)} == {D("175")}
    assert selectors.get_stock_summary(item.ref)["value"] == 40 * 175


@pytest.mark.django_db
def test_movements_cannot_be_changed(item):
    movement = post(item, "1")
    for change in (movement.save, movement.delete, StockMovement.objects.all().delete):
        with pytest.raises(LedgerIsAppendOnly):
            change()
    with pytest.raises(LedgerIsAppendOnly):
        StockMovement.objects.update(qty=2)


@pytest.mark.django_db(transaction=True)
def test_concurrent_posts_cannot_overspend():
    item = make_item("RACE-1")
    post(item, "10")
    barrier, results = threading.Barrier(2), []

    def take():
        try:
            barrier.wait(timeout=10)
            post(item, "-7")
            results.append("ok")
        except services.InsufficientStock:
            results.append("short")
        finally:
            connection.close()

    threads = [threading.Thread(target=take) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)
    assert sorted(results) == ["ok", "short"]
    assert StockBalance.objects.get(item=item).on_hand == 3


def issue(item, qty, where="YARD", source_id="MR-1", source_line_id="1"):
    return services.post_movement(
        item=item,
        location=location(where),
        qty=D(qty),
        movement_type="ISSUE",
        source_type="MR",
        source_id=source_id,
        source_line_id=source_line_id,
    )


def row(sku, qty, where="YARD", **extra):
    return {"sku": sku, "qty": D(qty), "location": where, "batch": "", **extra}


@pytest.mark.django_db
def test_import_is_all_or_nothing_with_a_row_report(item):
    location("YARD")
    with pytest.raises(DomainError) as exc:
        services.import_stock(
            rows=[row(item.code, "5"), row("NOPE", "1"), row(item.code, "2", "NOWHERE")],
            file_name="a.csv",
            size=1,
        )
    assert [r["row"] for r in exc.value.extra["rows"]] == [2, 3]
    assert not StockMovement.objects.exists()


@pytest.mark.django_db
def test_import_posts_the_difference_as_opening(item):
    post(item, "10")
    services.import_stock(rows=[row(item.code, "4")], file_name="a.csv", size=1)
    movement = StockMovement.objects.latest("id")
    assert (movement.movement_type, movement.qty) == ("OPENING", D("-6"))
    assert selectors.get_available(item.ref) == 4


@pytest.mark.django_db
def test_check_availability_shares_stock_between_lines(item):
    post(item, "10")
    lines = (MRLine("L1", item.ref, D("8")), MRLine("L2", item.ref, D("8")))
    preview = selectors.check_availability(MaterialRequestData("MR-1", lines))
    assert [r["shortage"] for r in preview] == [0, 6]


@pytest.mark.django_db
def test_seed_is_idempotent():
    catalog_services.seed_masters()
    assert services.seed_opening_stock() > 40
    before = StockMovement.objects.count()
    assert services.seed_opening_stock() == 0
    assert StockMovement.objects.count() == before
    assert selectors.get_stock_summary("inv_001")["in_inspection"] == 4000
    assert selectors.get_available("inv_001") == 18450


def client_with(user_factory_email, *codes):
    from django.contrib.auth import get_user_model

    sync_permissions()
    user = get_user_model().objects.create_user(email=user_factory_email, password="x-Long-pass-1")
    role = Role.objects.create(code=user_factory_email, name=user_factory_email)
    for code in codes:
        RolePermission.objects.create(role=role, permission=Permission.objects.get(code=code))
    UserRole.objects.create(user=user, role=role)
    client = APIClient()
    client.force_authenticate(user)
    return client


@pytest.mark.django_db
def test_api_gates_values_and_permissions(item):
    post(item, "10", cost=100)
    url = "/api/v1/inventory/stock/summary/"
    viewer = client_with("viewer@example.com", "inventory.view")
    result = viewer.get(url).json()
    assert result["count"] == 1
    assert result["results"][0]["value"] is None and result["results"][0]["available"] == 10
    assert viewer.get("/api/v1/inventory/stock/import/").status_code == 403
    assert client_with("none@example.com").get(url).status_code == 403
    full = client_with("full@example.com", "inventory.view", "inventory.value")
    assert full.get(url).json()["results"][0]["value"] == 1000
    detail = full.get(f"/api/v1/inventory/stock/items/{item.ref}/").json()
    assert detail["movements"][0]["balance"] == 10
    filtered = full.get(
        f"/api/v1/inventory/stock/movements/?item={item.ref}&location=YARD&type=GRN"
    ).json()
    assert filtered["count"] == 0
    assert full.get("/api/v1/inventory/stock/movements/?from=2026-13-40").status_code == 400
    assert full.get("/api/v1/inventory/stock/overview/").json()["type_counts"]["RM"] == 1


@pytest.mark.django_db
def test_return_material_credits_stock_as_return_from_production(item):
    yard = location("YARD")
    post(item, "5")
    issue(item, "-5")
    receipt = services.return_material(
        item=item,
        location=yard,
        qty=D("3"),
        source_type="MR",
        source_id="MR-1",
        source_line_id="1",
        reason="Excess cut off the job",
    )
    assert receipt.qty == D("3")
    movement = StockMovement.objects.get(pk=int(receipt.movement_ref))
    assert (movement.movement_type, movement.qty) == ("RETURN_FROM_PRODUCTION", D("3"))
    assert selectors.get_available(item.ref) == 3


@pytest.mark.django_db
def test_return_material_blocks_returning_more_than_was_issued(item):
    yard = location("YARD")
    post(item, "5")
    issue(item, "-5")
    with pytest.raises(services.InsufficientStock):
        services.return_material(
            item=item,
            location=yard,
            qty=D("6"),
            source_type="MR",
            source_id="MR-1",
            source_line_id="1",
            reason="Too much",
        )
    assert not StockMovement.objects.filter(movement_type="RETURN_FROM_PRODUCTION").exists()


@pytest.mark.django_db
def test_return_material_tracks_already_returned_amounts(item):
    yard = location("YARD")
    post(item, "5")
    issue(item, "-5")
    services.return_material(
        item=item,
        location=yard,
        qty=D("2"),
        source_type="MR",
        source_id="MR-1",
        source_line_id="1",
        reason="First return",
    )
    services.return_material(
        item=item,
        location=yard,
        qty=D("3"),
        source_type="MR",
        source_id="MR-1",
        source_line_id="1",
        reason="Second return",
    )
    with pytest.raises(services.InsufficientStock):
        services.return_material(
            item=item,
            location=yard,
            qty=D("0.001"),
            source_type="MR",
            source_id="MR-1",
            source_line_id="1",
            reason="Nothing left",
        )


@pytest.mark.django_db
def test_return_material_does_not_count_a_different_line(item):
    yard = location("YARD")
    post(item, "5")
    issue(item, "-5")
    with pytest.raises(services.InsufficientStock):
        services.return_material(
            item=item,
            location=yard,
            qty=D("1"),
            source_type="MR",
            source_id="MR-1",
            source_line_id="2",
            reason="Wrong line",
        )


@pytest.mark.django_db
@pytest.mark.parametrize("kind", ["WIP", "SCRAP", "QC_HOLD"])
def test_unusable_stock_is_excluded_from_available(item, kind):
    held = Location.objects.create(code=f"T-{kind}", name=kind, location_type=kind)
    post(item, "10")
    services.post_movement(
        item=item,
        location=held,
        qty=D("7"),
        movement_type="ADJUSTMENT",
        source_type="TEST",
        source_id="T",
    )
    assert selectors.get_available(item.ref) == 10
    assert selectors.get_stock_summary(item.ref)["on_hand"] == 17
