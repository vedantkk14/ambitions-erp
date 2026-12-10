"""TODO(inventory owner): agree these contracts for real; nothing here is final.

Until a real inventory service exists, `PRODUCTION_USE_INTEGRATION_FAKES=True`
(dev/test only) switches every function below to a small in-memory fake stock
ledger keyed by item id, so milestone C/D flows and tests have something
deterministic to run against with the same return shape a real call would give.
`apps/production/tests/conftest.py` clears the fake state before each test.
"""

from decimal import Decimal

from apps.production.exceptions import IntegrationUnavailable

from ._fake_support import fakes_allowed, next_ref, real

FAKE_STOCK: dict[int, Decimal] = {}


def require_inventory():
    raise IntegrationUnavailable("Inventory services are not implemented yet.")


def get_available(*, item_id, location=None):
    call = real("inventory", "get_available")
    if call is not None:
        return call(item_id=item_id, location=location)
    if fakes_allowed():
        return FAKE_STOCK.get(item_id, Decimal(0))
    require_inventory()


def reserve(*, item_id, qty_base, ref_type, ref_id, ref_line_id, user):
    call = real("inventory", "reserve")
    if call is not None:
        return call(
            item_id=item_id,
            qty_base=qty_base,
            ref_type=ref_type,
            ref_id=ref_id,
            ref_line_id=ref_line_id,
            user=user,
        )
    if fakes_allowed():
        available = FAKE_STOCK.get(item_id, Decimal(0))
        taken = min(available, qty_base)
        FAKE_STOCK[item_id] = available - taken
        return {"ref": next_ref("RSV"), "item_id": item_id, "qty_base": taken}
    require_inventory()


def release_reservations(*, work_order_id, reservation_refs, user):
    if not reservation_refs:
        return {"released": []}
    call = real("inventory", "release_reservations")
    if call is not None:
        return call(work_order_id=work_order_id, reservation_refs=reservation_refs, user=user)
    if fakes_allowed():
        for entry in reservation_refs:
            item_id, qty_base = entry["item_id"], Decimal(str(entry["qty_base"]))
            FAKE_STOCK[item_id] = FAKE_STOCK.get(item_id, Decimal(0)) + qty_base
        return {"released": list(reservation_refs)}
    require_inventory()


def issue_material(*, item_id, qty_base, from_location, reservation_ref, user):
    call = real("inventory", "issue_material")
    if call is not None:
        return call(
            item_id=item_id,
            qty_base=qty_base,
            from_location=from_location,
            reservation_ref=reservation_ref,
            user=user,
        )
    if fakes_allowed():
        return {"ref": next_ref("ISS")}
    require_inventory()


def return_material(*, item_id, qty_base, to_location, user, reason):
    call = real("inventory", "return_material")
    if call is not None:
        return call(
            item_id=item_id, qty_base=qty_base, to_location=to_location, user=user, reason=reason
        )
    if fakes_allowed():
        FAKE_STOCK[item_id] = FAKE_STOCK.get(item_id, Decimal(0)) + qty_base
        return {"ref": next_ref("RET")}
    require_inventory()


def record_scrap(*, item_id, qty_base, from_location, user, reason):
    call = real("inventory", "record_scrap")
    if call is not None:
        return call(
            item_id=item_id,
            qty_base=qty_base,
            from_location=from_location,
            user=user,
            reason=reason,
        )
    if fakes_allowed():
        return {"ref": next_ref("SCR")}
    require_inventory()


def receive_finished_goods(*, item_id, qty_base, location, batch_number, user):
    call = real("inventory", "receive_finished_goods")
    if call is not None:
        return call(
            item_id=item_id,
            qty_base=qty_base,
            location=location,
            batch_number=batch_number,
            user=user,
        )
    if fakes_allowed():
        return {"ref": next_ref("FG"), "batch_number": batch_number}
    require_inventory()
