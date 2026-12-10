"""Public write API of this module.

Other apps may ONLY call functions from here, never write to this app's tables directly.
See CONTRACT.md. Callers check their own permissions, except approval, which is checked here.

Quantities are `Decimal` in the item's base unit unless a `uom` code is given.
Money is integer fils. Every change to an existing requisition takes its `version`.
"""

from decimal import ROUND_HALF_UP, Decimal

from django.db import transaction
from django.db.models import F
from django.utils import timezone

from apps.catalog.models import Item
from apps.core.exceptions import DomainError, VersionConflict
from apps.core.services import next_number
from apps.inventory import selectors as stock
from apps.inventory import services as inventory

from .models import (
    PRLineShortage,
    PRLineSource,
    PurchaseRequisition,
    PurchaseRequisitionEvent,
    PurchaseRequisitionLine,
)
from .selectors import approval_block, covered_qty

Status = PurchaseRequisition.Status
Source = PurchaseRequisitionLine.Source
ZERO = Decimal(0)


def _error(message, code, status_code=400):
    return DomainError(message, code=code, status_code=status_code)


def _event(pr, action, user, note=""):
    PurchaseRequisitionEvent.objects.create(requisition=pr, action=action, note=note, by=user)


def _locked(number: str, version: int | None) -> PurchaseRequisition:
    pr = PurchaseRequisition.objects.select_for_update().filter(number=number).first()
    if pr is None:
        raise _error("Unknown requisition.", "not_found", 404)
    if version is not None and pr.version != version:
        raise VersionConflict(pr.version)
    return pr


def _require(pr, statuses, verb):
    if pr.status not in statuses:
        raise _error(
            f"{pr.number} is {pr.get_status_display().lower()} and cannot be {verb}.",
            "invalid_status",
            409,
        )


def _lines(pr):
    return list(pr.lines.filter(is_active=True).prefetch_related("shortages").order_by("id"))


def _amount(qty, rate):
    if rate is None:
        return None
    return int((qty * rate).quantize(Decimal(1), rounding=ROUND_HALF_UP))


def _quantity(item, data) -> Decimal:
    qty = Decimal(str(data["qty"]))
    if qty <= 0:
        raise _error("Quantity must be more than zero.", "invalid_quantity")
    return stock.to_base_qty(item, qty, data.get("uom")).quantize(Decimal("0.001"))


def _save(pr, user):
    """Recalculate the header from its lines and bump the version."""
    lines = _lines(pr)
    pr.est_total = sum(x.est_amount or 0 for x in lines)
    dates = [x.required_by for x in lines if x.required_by]
    pr.required_by = min(dates) if dates else None
    pr.save(user=user)
    return pr


def _new(user, *, department="", purpose="", priority="Normal"):
    return PurchaseRequisition.objects.create(
        number=next_number("PR"),
        requested_by=user,
        created_by=user,
        updated_by=user,
        department=department,
        purpose=purpose,
        priority=priority,
    )


def _add_line(pr, item, qty, user, *, source, required_by=None, est_rate=None, notes=""):
    return PurchaseRequisitionLine.objects.create(
        requisition=pr,
        item=item,
        qty=qty,
        uom=item.base_uom.symbol,
        required_by=required_by,
        est_rate=est_rate,
        est_amount=_amount(qty, est_rate),
        source=source,
        notes=notes,
        created_by=user,
    )


def _add_input_line(pr, data, user):
    item = stock.get_item(data["item_ref"])
    source = data.get("source") or Source.MANUAL
    if source == Source.SHORTAGE:
        raise _error("Shortage lines are created from Pending Purchase.", "invalid_source")
    return _add_line(
        pr,
        item,
        _quantity(item, data),
        user,
        source=source,
        required_by=data.get("required_by"),
        est_rate=data.get("est_rate"),
        notes=data.get("notes", ""),
    )


def group_shortages(rows) -> list[dict]:
    """One proposed line per item and unit: summed quantity, earliest required date."""
    groups: dict = {}
    for row in rows:
        group = groups.setdefault(
            (row.item_id, row.uom),
            {"item": row.item, "uom": row.uom, "qty": ZERO, "required_by": None, "shortages": []},
        )
        group["qty"] += row.qty
        if row.required_by and (
            group["required_by"] is None or row.required_by < group["required_by"]
        ):
            group["required_by"] = row.required_by
        group["shortages"].append(row)
    return list(groups.values())


@transaction.atomic
def create_pr_from_shortages(shortage_ids, *, user=None, **header) -> PurchaseRequisition:
    """Shortages must be PENDING_PURCHASE; they become IN_PR."""
    rows = inventory.claim_shortages(shortage_ids)
    if "priority" not in header:
        ranks = list(PurchaseRequisition.Priority.values)
        header["priority"] = max(
            (r.priority for r in rows), key=lambda p: ranks.index(p) if p in ranks else 0
        )
    pr = _new(user, **header)
    refs = {}
    for group in group_shortages(rows):
        line = _add_line(
            pr,
            group["item"],
            group["qty"],
            user,
            source=Source.SHORTAGE,
            required_by=group["required_by"],
        )
        for row in group["shortages"]:
            PRLineShortage.objects.create(
                line=line,
                shortage_id=row.pk,
                qty=row.qty,
                source_id=row.source_id,
                created_by=user,
            )
            refs[row.pk] = f"{pr.number}/{line.pk}"
    inventory.mark_shortages_in_pr(refs)
    _event(pr, "Created from shortages", user)
    return _save(pr, user)


@transaction.atomic
def create_purchase_requisition(
    *,
    item_id,
    qty: Decimal,
    required_by=None,
    source_type: str,
    source_id: str,
    source_line_id: str = "",
    user=None,
) -> PurchaseRequisition:
    """The only way another app may ask purchasing to buy something for it.

    Creates (or tops up) a DRAFT requisition line. Idempotent per
    (source_type, source_id, source_line_id): a repeat call with the same ref adds only
    the difference if the requested quantity grew, and does nothing if it didn't.
    """
    item = Item.objects.get(pk=item_id)
    quantity = Decimal(qty)
    if quantity <= 0:
        raise _error("Quantity must be more than zero.", "invalid_quantity")
    existing = (
        PRLineSource.objects.select_for_update()
        .filter(
            is_active=True,
            source_type=source_type,
            source_id=source_id,
            source_line_id=source_line_id,
            line__is_active=True,
            line__requisition__status=Status.DRAFT,
        )
        .first()
    )
    if existing is not None:
        pr = existing.line.requisition
        if quantity <= existing.qty:
            return pr
        delta = quantity - existing.qty
        existing.qty = quantity
        existing.save(user=user)
        line = existing.line
        line.qty += delta
        line.est_amount = _amount(line.qty, line.est_rate)
        line.save(user=user)
        _event(pr, "Requested quantity increased", user, f"{item.code} +{delta:f}")
        return _save(pr, user)

    # A ref whose earlier draft moved on (submitted/cancelled/etc.) is stale: free its key
    # so a fresh request for the same line doesn't collide with history.
    PRLineSource.objects.filter(
        is_active=True,
        source_type=source_type,
        source_id=source_id,
        source_line_id=source_line_id,
    ).exclude(line__requisition__status=Status.DRAFT).update(
        is_active=False, version=F("version") + 1
    )

    pr = _new(user, purpose=f"Requested by {source_type} {source_id}")
    line = _add_line(pr, item, quantity, user, source=Source.REQUESTED, required_by=required_by)
    PRLineSource.objects.create(
        line=line,
        source_type=source_type,
        source_id=source_id,
        source_line_id=source_line_id,
        qty=quantity,
        created_by=user,
    )
    _event(pr, "Created from a purchase request", user, f"{source_type} {source_id}")
    return _save(pr, user)


@transaction.atomic
def release_source_ref(source_type: str, source_id: str, source_line_id: str = "") -> None:
    """Stop tracking a cross-app source ref as open, once the caller no longer needs it
    (e.g. a production shortage that got covered another way). Leaves the drafted line
    and quantity alone; only `create_purchase_requisition` stops treating the ref as a
    top-up target."""
    PRLineSource.objects.filter(
        is_active=True,
        source_type=source_type,
        source_id=source_id,
        source_line_id=source_line_id,
    ).update(is_active=False, version=F("version") + 1)


@transaction.atomic
def approve_draft_requisition(number, *, version, user) -> PurchaseRequisition:
    """Submit then approve a draft in one step, for the Drafts tab's single Approve action.

    The submit step is attributed to no one (these drafts were auto-raised, not submitted
    by a person), so approving them isn't blocked as approving your own submission.
    """
    pr = submit_pr(number, version=version, user=None)
    return approve_pr(number, version=pr.version, user=user)


@transaction.atomic
def reject_draft_requisition(number, *, version, reason, user) -> PurchaseRequisition:
    """Submit then reject a draft in one step, for the Drafts tab's single Reject action."""
    pr = submit_pr(number, version=version, user=None)
    return reject_pr(number, version=pr.version, reason=reason, user=user)


@transaction.atomic
def merge_draft_lines(line_ids, *, user=None) -> PurchaseRequisition:
    """Combine several DRAFT, REQUESTED-sourced lines for the same item into one line on
    one requisition, keeping every source ref linked. A PR left with no lines is cancelled.
    """
    lines = list(
        PurchaseRequisitionLine.objects.select_for_update()
        .filter(
            pk__in=line_ids,
            is_active=True,
            source=Source.REQUESTED,
            requisition__status=Status.DRAFT,
        )
        .select_related("requisition", "item")
    )
    if len(lines) < 2:
        raise _error("Pick at least two draft lines to merge.", "nothing_to_merge")
    if len({x.item_id for x in lines}) > 1:
        raise _error("Only lines for the same item can be merged.", "mixed_items")
    target, rest = lines[0], lines[1:]
    for line in rest:
        PRLineSource.objects.filter(line=line, is_active=True).update(line=target)
        target.qty += line.qty
        line.is_active = False
        line.save(user=user)
        other_pr = line.requisition
        if not _lines(other_pr):
            other_pr.status = Status.CANCELLED
            _event(other_pr, "Cancelled", user, "Merged into another requisition.")
            _save(other_pr, user)
    target.est_amount = _amount(target.qty, target.est_rate)
    target.save(user=user)
    pr = target.requisition
    _event(pr, "Merged", user, f"{target.item.code}: {len(lines)} requests combined")
    return _save(pr, user)


@transaction.atomic
def create_pr(lines, *, user=None, **header) -> PurchaseRequisition:
    """Manual or low-stock lines: `{item_ref, qty, uom?, required_by?, est_rate?, source?}`."""
    if not lines:
        raise _error("Add at least one line.", "no_lines")
    pr = _new(user, **header)
    for data in lines:
        _add_input_line(pr, data, user)
    _event(pr, "Created", user)
    return _save(pr, user)


def _release_links(line, user):
    links = [x for x in line.shortages.all() if x.is_active]
    inventory.return_shortages([x.shortage_id for x in links])
    for link in links:
        link.is_active = False
        link.save(user=user)


@transaction.atomic
def update_pr(number, *, version, lines=None, user=None, **header) -> PurchaseRequisition:
    """Edit a draft or rejected requisition.

    `lines`, when given, is the whole list: entries with `id` change that line, entries
    without one are added, and missing lines are removed (their shortages go back).
    """
    pr = _locked(number, version)
    _require(pr, PurchaseRequisition.EDITABLE, "edited")
    for field in ("department", "purpose", "priority"):
        if field in header:
            setattr(pr, field, header[field])
    if lines is not None:
        if not lines:
            raise _error("Keep at least one line, or cancel the requisition.", "no_lines")
        current = {x.pk: x for x in _lines(pr)}
        for data in lines:
            if not data.get("id"):
                _add_input_line(pr, data, user)
                continue
            line = current.pop(data["id"], None)
            if line is None:
                raise _error("That line is not on this requisition.", "unknown_line")
            if data.get("item_ref") and data["item_ref"] != line.item.ref:
                raise _error("Remove the line to change its item.", "item_locked")
            qty = _quantity(line.item, data)
            if qty < covered_qty(line):
                raise _error(
                    f"{line.item.code}: the shortages need {covered_qty(line):f}. "
                    "Remove the line or lock stock instead.",
                    "below_shortage",
                )
            line.qty = qty
            for field in ("required_by", "est_rate", "notes"):
                if field in data:
                    setattr(line, field, data[field])
            line.est_amount = _amount(line.qty, line.est_rate)
            line.save(user=user)
        for line in current.values():
            _release_links(line, user)
            line.is_active = False
            line.save(user=user)
    _event(pr, "Edited", user)
    return _save(pr, user)


@transaction.atomic
def submit_pr(number, *, version, user=None) -> PurchaseRequisition:
    pr = _locked(number, version)
    _require(pr, PurchaseRequisition.EDITABLE, "submitted")
    if not _lines(pr):
        raise _error("Add at least one line.", "no_lines")
    pr.status = Status.SUBMITTED
    pr.submitted_by, pr.submitted_at = user, timezone.now()
    _event(pr, "Submitted", user)
    return _save(pr, user)


@transaction.atomic
def approve_pr(number, *, version, user) -> PurchaseRequisition:
    pr = _locked(number, version)
    _require(pr, (Status.SUBMITTED,), "approved")
    blocked = approval_block(pr, user)
    if blocked:
        raise _error(blocked, "approval_not_allowed", 403)
    pr.status = Status.APPROVED
    pr.approved_by, pr.approved_at = user, timezone.now()
    _event(pr, "Approved", user)
    return _save(pr, user)


@transaction.atomic
def reject_pr(number, *, version, reason, user=None) -> PurchaseRequisition:
    """The requisition becomes editable again; its shortages stay on it."""
    if not (reason or "").strip():
        raise _error("Give a reason.", "reason_required")
    pr = _locked(number, version)
    _require(pr, (Status.SUBMITTED,), "rejected")
    pr.status = Status.REJECTED
    pr.rejected_by, pr.rejected_at = user, timezone.now()
    pr.reject_reason = reason.strip()
    _event(pr, "Rejected", user, pr.reject_reason)
    return _save(pr, user)


@transaction.atomic
def cancel_pr(number, *, version, user=None) -> PurchaseRequisition:
    pr = _locked(number, version)
    if any(x.qty_ordered > 0 for x in _lines(pr)):
        raise _error("Lines already ordered: cancel the order first.", "already_ordered", 409)
    if any(x.rfq_lines.filter(is_active=True).exists() for x in _lines(pr)):
        raise _error("Lines are in an RFQ: cancel the RFQ first.", "in_rfq", 409)
    _require(pr, (Status.DRAFT, Status.SUBMITTED, Status.APPROVED, Status.REJECTED), "cancelled")
    for line in _lines(pr):
        _release_links(line, user)
    pr.status = Status.CANCELLED
    _event(pr, "Cancelled", user)
    return _save(pr, user)


def recheck_stock(pr: PurchaseRequisition) -> list[dict]:
    """Shortage lines for which stock is available now."""
    left: dict = {}
    result = []
    for line in _lines(pr):
        covered = covered_qty(line)
        if covered <= 0:
            continue
        ref = line.item.ref
        available = left.get(ref, max(stock.get_available(ref), ZERO))
        lockable = min(available, covered)
        left[ref] = available - lockable
        if lockable > 0:
            result.append(
                {
                    "line_id": line.pk,
                    "item_ref": ref,
                    "sku": line.item.code,
                    "uom": line.uom,
                    "qty": line.qty,
                    "shortage": covered,
                    "available": available,
                    "lockable": lockable,
                }
            )
    return result


@transaction.atomic
def lock_instead(number, line_id, *, version, user=None) -> PurchaseRequisition:
    """Reserve available stock for the line's shortages and buy that much less.

    A line left with nothing to buy is removed; a requisition left with no lines is cancelled.
    """
    pr = _locked(number, version)
    _require(pr, PurchaseRequisition.EDITABLE, "changed")
    line = next((x for x in _lines(pr) if x.pk == line_id), None)
    if line is None:
        raise _error("That line is not on this requisition.", "unknown_line", 404)
    taken, refs = ZERO, []
    for link in [x for x in line.shortages.all() if x.is_active]:
        if stock.get_available(line.item.ref) <= 0:
            break
        receipt = inventory.cover_shortage(link.shortage_id, user=user)
        refs.append(receipt.reservation_ref)
        taken += receipt.reserved_qty
        link.qty = max(link.qty - receipt.reserved_qty, ZERO)
        if link.qty == 0:
            link.is_active = False
        link.save(user=user)
    if not refs:
        raise _error("No stock is available for this line.", "nothing_to_lock", 409)
    line.qty = max(line.qty - taken, ZERO)
    line.est_amount = _amount(line.qty, line.est_rate)
    line.is_active = line.qty > 0
    line.save(user=user)
    _event(pr, "Locked stock instead", user, f"{line.item.code} {taken:f}: {', '.join(refs)}")
    if not _lines(pr):
        pr.status = Status.CANCELLED
        _event(pr, "Cancelled", user, "Everything was covered from stock.")
    return _save(pr, user)


# RFQ writes are part of this public API.
from .rfq_services import (  # noqa: E402, F401
    cancel_rfq,
    create_rfq,
    expire_quotes,
    import_quote_excel,
    mark_declined,
    mark_no_response,
    record_quote,
    select_recommended,
    select_winners,
    send_reminder,
    send_rfq,
)
