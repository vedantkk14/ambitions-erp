"""TODO(purchase owner): agree the requisition contract for real.

`open_requisition_for` lets production avoid raising a duplicate PR for a
shortage line that already has one open; the fake tracks this with a small
in-memory dict, keyed by (ref_type, ref_id, ref_line_id).
"""

from apps.production.exceptions import IntegrationUnavailable

from ._fake_support import fakes_allowed, next_ref, real

FAKE_OPEN_REQUISITIONS: dict[tuple, dict] = {}


def require_purchase():
    raise IntegrationUnavailable("Purchase requisition service is not implemented yet.")


def open_requisition_for(*, ref_type, ref_id, ref_line_id):
    call = real("purchase", "open_requisition_for")
    if call is not None:
        return call(ref_type=ref_type, ref_id=ref_id, ref_line_id=ref_line_id)
    if fakes_allowed():
        return FAKE_OPEN_REQUISITIONS.get((ref_type, ref_id, ref_line_id))
    require_purchase()


def create_purchase_requisition(
    *, item_id, qty_base, required_by, ref_type, ref_id, ref_line_id, user
):
    call = real("purchase", "create_purchase_requisition")
    if call is not None:
        return call(
            item_id=item_id,
            qty_base=qty_base,
            required_by=required_by,
            ref_type=ref_type,
            ref_id=ref_id,
            ref_line_id=ref_line_id,
            user=user,
        )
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
    call = real("purchase", "close_requisition_for")
    if call is not None:
        return call(ref_type=ref_type, ref_id=ref_id, ref_line_id=ref_line_id)
    if fakes_allowed():
        FAKE_OPEN_REQUISITIONS.pop((ref_type, ref_id, ref_line_id), None)
        return None
    require_purchase()
