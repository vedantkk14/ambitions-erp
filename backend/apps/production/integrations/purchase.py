"""Bridge to `apps.purchase`'s real requisition contract (see CONTRACT.md there).

`open_requisition_for` lets production avoid raising a duplicate PR for a
shortage line that already has one open. When purchase isn't wired in yet
(or in a fakes-allowed test), a small in-memory dict stands in for it, keyed
by (ref_type, ref_id, ref_line_id).

Naming differs between the two apps: production's ref_type/ref_id/ref_line_id
is purchase's source_type/source_id/source_line_id, and purchase's `qty` is
the line's cumulative requested quantity (it tops up to it), not a delta.
"""

from apps.production.exceptions import IntegrationUnavailable

from ._fake_support import fakes_allowed, next_ref, real

FAKE_OPEN_REQUISITIONS: dict[tuple, dict] = {}


def require_purchase():
    raise IntegrationUnavailable("Purchase requisition service is not implemented yet.")


def open_requisition_for(*, ref_type, ref_id, ref_line_id):
    call = real("purchase", "open_source_ref", boundary="selectors")
    if call is not None:
        found = call(
            source_type=ref_type, source_id=str(ref_id), source_line_id=str(ref_line_id)
        )
        return {"ref": found["ref"], "qty_base": found["qty"]} if found else None
    if fakes_allowed():
        return FAKE_OPEN_REQUISITIONS.get((ref_type, ref_id, ref_line_id))
    require_purchase()


def create_purchase_requisition(
    *, item_id, qty_base, required_by, ref_type, ref_id, ref_line_id, user
):
    """`qty_base` is this line's cumulative required quantity, not a delta: purchase is
    idempotent per (ref_type, ref_id, ref_line_id) and tops up to it on its own."""
    call = real("purchase", "create_purchase_requisition")
    if call is not None:
        pr = call(
            item_id=item_id,
            qty=qty_base,
            required_by=required_by,
            source_type=ref_type,
            source_id=str(ref_id),
            source_line_id=str(ref_line_id),
            user=user,
        )
        return {"ref": pr.number, "qty_base": qty_base}
    if fakes_allowed():
        key = (ref_type, ref_id, ref_line_id)
        existing = FAKE_OPEN_REQUISITIONS.get(key)
        ref = existing["ref"] if existing else next_ref("PR")
        total = (existing["qty_base"] if existing else 0) + qty_base
        FAKE_OPEN_REQUISITIONS[key] = {"ref": ref, "qty_base": total}
        return {"ref": ref, "qty_base": total}
    require_purchase()


def close_requisition_for(*, ref_type, ref_id, ref_line_id):
    """Called once a line no longer has a shortage, so a later one can raise a fresh PR."""
    call = real("purchase", "release_source_ref")
    if call is not None:
        return call(
            source_type=ref_type, source_id=str(ref_id), source_line_id=str(ref_line_id)
        )
    if fakes_allowed():
        FAKE_OPEN_REQUISITIONS.pop((ref_type, ref_id, ref_line_id), None)
        return None
    require_purchase()
