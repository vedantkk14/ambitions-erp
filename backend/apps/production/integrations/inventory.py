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
from .catalog import item

FAKE_STOCK: dict[int, Decimal] = {}


def require_inventory():
    raise IntegrationUnavailable("Inventory services are not implemented yet.")


def get_available(*, item_id, location=None):
    call = real("inventory", "get_available", boundary="selectors")
    if call is not None:
        if location is not None:
            raise IntegrationUnavailable(
                "The inventory selector cannot scope availability by location."
            )
        return call(item(item_id).ref)
    if fakes_allowed():
        return FAKE_STOCK.get(item_id, Decimal(0))
    require_inventory()


def reserve(*, item_id, qty_base, ref_type, ref_id, ref_line_id, user):
    call = real("inventory", "reserve")
    if call is not None:
        result = call(
            item_ref=item(item_id).ref,
            qty=qty_base,
            source_type=ref_type,
            source_ref=str(ref_id),
            source_line_ref=str(ref_line_id),
            user=user,
        )
        return {"ref": result.reservation_ref, "item_id": item_id, "qty_base": result.reserved_qty}
    if fakes_allowed():
        available = FAKE_STOCK.get(item_id, Decimal(0))
        taken = min(available, qty_base)
        FAKE_STOCK[item_id] = available - taken
        return {"ref": next_ref("RSV"), "item_id": item_id, "qty_base": taken}
    require_inventory()


def release_reservations(*, work_order_id, reservation_refs, user):
    if not reservation_refs:
        return {"released": []}
    call = real("inventory", "release")
    if call is not None:
        for entry in reservation_refs:
            call(
                reservation_ref=entry["ref"],
                qty=Decimal(str(entry["qty_base"])),
                reason=f"Unused reservation released for work order {work_order_id}",
                user=user,
            )
        return {"released": list(reservation_refs)}
    if fakes_allowed():
        for entry in reservation_refs:
            item_id, qty_base = entry["item_id"], Decimal(str(entry["qty_base"]))
            FAKE_STOCK[item_id] = FAKE_STOCK.get(item_id, Decimal(0)) + qty_base
        return {"released": list(reservation_refs)}
    require_inventory()


def issue_material(*, item_id, qty_base, from_location, reservation_ref, user):
    call = real("inventory", "issue_material")
    if call is not None:
        if reservation_ref is None:
            raise IntegrationUnavailable(
                "Unreserved material issue needs an inventory service contract."
            )
        result = call(
            reservation_ref=reservation_ref,
            qty=qty_base,
            user=user,
        )
        return {"ref": result.movement_ref}
    if fakes_allowed():
        return {"ref": next_ref("ISS")}
    require_inventory()


def _usable_location(code):
    from apps.inventory.selectors import stock_locations, usable

    places = [loc for loc in stock_locations() if usable(loc)]
    wanted = (code or "WH-B").upper()
    place = next((loc for loc in places if loc.code == wanted), None)
    if place is None and code is None:
        place = places[0] if places else None
    if place is None:
        raise IntegrationUnavailable(f"'{wanted}' is not a usable stock location.")
    return place


def return_material(*, item_id, qty_base, to_location, user, reason, ref_type, ref_id, ref_line_id):
    call = real("inventory", "return_material")
    if call is not None:
        result = call(
            item=item(item_id),
            location=_usable_location(to_location),
            qty=qty_base,
            source_type=ref_type,
            source_id=str(ref_id),
            source_line_id=str(ref_line_id),
            reason=reason,
            user=user,
        )
        return {"ref": result.movement_ref}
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


def receive_finished_goods(*, item_id, qty_base, location, batch_number, user, production_ref=None):
    call = real("inventory", "receive_finished_goods")
    if call is not None:
        result = call(
            item_ref=item(item_id).ref,
            qty=qty_base,
            production_ref=production_ref or batch_number,
            batch=batch_number,
            user=user,
        )
        return {"ref": result.movement_ref, "batch_number": batch_number}
    if fakes_allowed():
        FAKE_STOCK[item_id] = FAKE_STOCK.get(item_id, Decimal(0)) + qty_base
        return {"ref": next_ref("FG"), "batch_number": batch_number}
    require_inventory()
