"""Purchase orders: every write goes through here. See CONTRACT.md.

Money is integer minor units of the order's currency (`total_aed` is fils). Every change to an
existing order takes its `version`. Approval, sending and cancelling are checked here.
"""

import logging
from datetime import timedelta
from decimal import ROUND_HALF_UP, Decimal

from django.conf import settings
from django.core.mail import EmailMessage
from django.db import transaction
from django.utils import timezone

from apps.core.auth import has_permission
from apps.core.exceptions import DomainError, VersionConflict
from apps.core.models import Currency, Location
from apps.core.services import next_number
from apps.inventory import services as inventory

from . import document_services as docs
from . import documents, rfq_services
from .models import (
    RFQ,
    ItemSupplier,
    PurchaseOrder,
    PurchaseOrderEvent,
    PurchaseOrderLine,
    PurchaseOrderRevision,
    PurchaseRequisition,
    PurchaseRequisitionEvent,
    PurchaseRequisitionLine,
    Supplier,
)
from .rfq_selectors import active_selections, get_selected_lines_for_po

logger = logging.getLogger(__name__)
ZERO = Decimal(0)
VAT_RATE = Decimal("0.05")
Status = PurchaseOrder.Status
Vat = PurchaseOrderLine.Vat
APPROVE, APPROVE_ANY = "purchase_order.approve", "purchase_order.approve_unlimited"


def approval_limit_fils() -> int:
    """Highest order total (AED) `purchase_order.approve` may approve."""
    return int(getattr(settings, "PURCHASE_ORDER_APPROVAL_LIMIT_AED", 50_000)) * 100


def _error(message, code, status_code=400, details=None):
    return DomainError(message, code=code, status_code=status_code, details=details)


def _event(po, action, user, note=""):
    PurchaseOrderEvent.objects.create(po=po, action=action[:160], note=note[:500], by=user)


def _locked(number, version=None) -> PurchaseOrder:
    po = PurchaseOrder.objects.select_for_update().filter(number=number).first()
    if po is None:
        raise _error("Unknown purchase order.", "not_found", 404)
    if version is not None and po.version != version:
        raise VersionConflict(po.version)
    return po


def lines_of(po) -> list[PurchaseOrderLine]:
    return list(
        po.lines.filter(is_active=True)
        .select_related("item", "item__base_uom", "pr_line", "pr_line__requisition")
        .order_by("id")
    )


def _require(po, statuses, verb):
    if po.status not in statuses:
        raise _error(
            f"{po.number} is {po.get_status_display().lower()} and cannot be {verb}.",
            "invalid_status",
            409,
        )


def _round(value) -> int:
    return int(Decimal(value).quantize(Decimal(1), rounding=ROUND_HALF_UP))


# ---------- amounts ----------


def price_line(line) -> None:
    """Fill a line's amounts from its quantity, price, discount and VAT code."""
    gross = line.qty * line.unit_price
    discount = gross * line.discount_pct / 100
    net = gross - discount
    vat = net * VAT_RATE if line.vat_code == Vat.VAT5 else ZERO
    line.discount_amount = _round(discount)
    line.net_amount = _round(net)
    line.vat_amount = _round(vat)
    line.line_total = line.net_amount + line.vat_amount


def price_order(po, lines) -> None:
    """Add up the lines. `total` is in the order's currency, `total_aed` in fils."""
    po.subtotal = sum(line.net_amount + line.discount_amount for line in lines)
    po.discount_total = sum(line.discount_amount for line in lines)
    po.vat_total = sum(line.vat_amount for line in lines)
    po.total = po.subtotal - po.discount_total + po.vat_total + po.other_charges
    po.total_aed = _round(po.total * po.fx_rate_to_aed)


def _late(expected, required_by) -> int:
    return max((expected - required_by).days, 0) if expected and required_by else 0


def _stock_qty(qty, conversion) -> Decimal:
    return (qty * conversion).quantize(Decimal("0.001"), rounding=ROUND_HALF_UP)


# ---------- creating ----------


def _mapping(item, supplier):
    return ItemSupplier.objects.filter(item=item, supplier=supplier, is_active=True).first()


def _new_order(supplier, *, user, **fields) -> PurchaseOrder:
    return PurchaseOrder.objects.create(
        number=next_number("PO"),
        supplier=supplier,
        buyer=user,
        created_by=user,
        updated_by=user,
        **fields,
    )


def _finish_new(po, lines, user, note):
    price_order(po, lines)
    expected = [x.expected_delivery for x in lines if x.expected_delivery]
    po.expected_delivery = max(expected) if expected else None
    po.save(user=user)
    _event(po, "Created", user, note)
    return po


def _check_supplier(supplier):
    if supplier is None:
        raise _error("Unknown supplier.", "unknown_supplier", 404)
    if supplier.status == Supplier.Status.BLACKLISTED:
        raise _error(f"{supplier.name} is blacklisted.", "blacklisted", 409)


@transaction.atomic
def create_pos_from_rfq(number, *, version, user=None) -> list[PurchaseOrder]:
    """One draft order per supplier that won lines; the RFQ closes once all are on orders."""
    rfq = RFQ.objects.select_for_update().filter(number=number).first()
    if rfq is None:
        raise _error("Unknown RFQ.", "not_found", 404)
    if rfq.version != version:
        raise VersionConflict(rfq.version)
    if rfq.status != RFQ.Status.EVALUATED:
        raise _error(f"{rfq.number} has no selected quotes to order.", "invalid_status", 409)
    groups = get_selected_lines_for_po(rfq)
    if not groups:
        raise _error("Nothing is selected on this RFQ.", "no_lines")
    picked = {
        (s.rfq_line_id, s.rfq_supplier.supplier.code): s
        for s in active_selections(rfq).select_related("rfq_supplier__supplier")
    }
    taken = PurchaseOrderLine.objects.filter(
        rfq_selection__in=list(picked.values()), is_active=True
    ).exclude(po__status=Status.CANCELLED)
    if taken.exists():
        raise _error("This RFQ already has purchase orders.", "already_ordered", 409)
    orders = []
    for group in groups:
        supplier = Supplier.objects.get(code=group["supplier_code"])
        _check_supplier(supplier)
        po = _new_order(
            supplier,
            user=user,
            rfq=rfq,
            currency=Currency.objects.get(code=group["currency"]),
            fx_rate_to_aed=group["fx_rate_to_aed"],
            payment_terms=group["payment_terms"] or supplier.payment_terms,
            delivery_terms=group["delivery_terms"],
            delivery_location=rfq.delivery_location,
            notes=rfq.terms,
        )
        lines = []
        for row in group["lines"]:
            selection = picked[(row["rfq_line"], group["supplier_code"])]
            pr_line = selection.rfq_line.pr_line
            conversion = Decimal(row["conversion"])
            mapped = _mapping(pr_line.item, supplier)
            line = PurchaseOrderLine(
                po=po,
                pr_line=pr_line,
                rfq_selection=selection,
                item=pr_line.item,
                supplier_item_code=mapped.supplier_item_code if mapped else "",
                qty=(row["qty"] / conversion).quantize(Decimal("0.001"), rounding=ROUND_HALF_UP),
                purchase_uom=row["quoted_uom"] or row["uom"],
                conversion=conversion,
                stock_qty=row["qty"],
                unit_price=row["unit_price"],
                required_by=row["required_by"],
                expected_delivery=row["expected_delivery"],
                late_by_days=_late(row["expected_delivery"], row["required_by"]),
                created_by=user,
            )
            price_line(line)
            line.save(user=user)
            lines.append(line)
        orders.append(_finish_new(po, lines, user, f"From {rfq.number}"))
    ordered = set(
        PurchaseOrderLine.objects.filter(rfq_selection__in=list(picked.values()), is_active=True)
        .exclude(po__status=Status.CANCELLED)
        .values_list("rfq_selection_id", flat=True)
    )
    if ordered >= {s.pk for s in picked.values()}:
        rfq.status = RFQ.Status.CLOSED
        rfq.save(user=user)
        rfq_services._event(rfq, "Closed", user, ", ".join(o.number for o in orders))
    return orders


@transaction.atomic
def create_po_direct(pr_line_ids, supplier_code, reason, *, user=None) -> PurchaseOrder:
    """Single-source or urgent buying, without an RFQ. The reason is kept on the order."""
    reason = (reason or "").strip()
    if len(reason) < 5:
        raise _error("Say why this order skips the RFQ.", "reason_required")
    supplier = (
        Supplier.objects.filter(code=supplier_code, is_active=True)
        .select_related("currency")
        .first()
    )
    _check_supplier(supplier)
    ids = set(pr_line_ids)
    rows = list(
        PurchaseRequisitionLine.objects.select_for_update(of=("self",))
        .select_related("requisition", "item", "item__base_uom")
        .filter(pk__in=ids, is_active=True)
        .order_by("required_by", "id")
    )
    if not ids or len(rows) != len(ids):
        raise _error("Unknown requisition line.", "unknown_line", 404)
    for row in rows:
        ref = f"{row.requisition.number} {row.item.code}"
        if row.requisition.status not in ("APPROVED", "PARTIALLY_ORDERED"):
            raise _error(f"{ref} is not approved.", "not_approved", 409)
        if row.rfq_lines.filter(is_active=True).exists():
            raise _error(f"{ref} is in an RFQ.", "already_in_rfq", 409)
        if row.po_lines.filter(is_active=True).exclude(po__status=Status.CANCELLED).exists():
            raise _error(f"{ref} is already on a purchase order.", "already_ordered", 409)
        if row.qty - row.qty_ordered <= 0:
            raise _error(f"{ref} is fully ordered.", "already_ordered", 409)
    po = _new_order(
        supplier,
        user=user,
        currency=supplier.currency,
        fx_rate_to_aed=supplier.currency.rate_to_aed,
        payment_terms=supplier.payment_terms,
        direct_reason=reason,
    )
    today = timezone.localdate()
    lines = []
    for row in rows:
        mapped = _mapping(row.item, supplier)
        conversion = mapped.conversion if mapped else Decimal(1)
        stock_qty = row.qty - row.qty_ordered
        known = (
            mapped
            and mapped.last_price
            and (mapped.currency or supplier.currency) == supplier.currency
        )
        lead = (
            mapped.lead_time_days
            if mapped and mapped.lead_time_days is not None
            else supplier.lead_time_days
        )
        expected = today + timedelta(days=lead)
        line = PurchaseOrderLine(
            po=po,
            pr_line=row,
            item=row.item,
            supplier_item_code=mapped.supplier_item_code if mapped else "",
            qty=(stock_qty / conversion).quantize(Decimal("0.001"), rounding=ROUND_HALF_UP),
            purchase_uom=mapped.purchase_uom if mapped else row.item.base_uom.symbol,
            conversion=conversion,
            stock_qty=stock_qty,
            unit_price=mapped.last_price if known else 0,
            required_by=row.required_by,
            expected_delivery=expected,
            late_by_days=_late(expected, row.required_by),
            created_by=user,
        )
        price_line(line)
        line.save(user=user)
        lines.append(line)
    return _finish_new(po, lines, user, f"Direct: {reason}")


# ---------- editing ----------


def _apply_header(po, data):
    for key in ("payment_terms", "delivery_terms", "notes"):
        if key in data:
            setattr(po, key, data[key])
    if "expected_delivery" in data:
        po.expected_delivery = data["expected_delivery"]
    if "other_charges" in data:
        if data["other_charges"] < 0:
            raise _error("Charges cannot be negative.", "invalid_amount")
        po.other_charges = data["other_charges"]
    if "delivery_location" in data:
        code = data["delivery_location"]
        place = Location.objects.filter(code=code, is_active=True).first() if code else None
        if code and place is None:
            raise _error("Unknown delivery location.", "unknown_location")
        po.delivery_location = place


def _apply_lines(po, rows, *, floor=False, user=None):
    """`rows`: `{id}` plus any of qty, unit_price, discount_pct, vat_code, expected_delivery."""
    by_id = {x.pk: x for x in lines_of(po)}
    for row in rows or []:
        line = by_id.get(row["id"])
        if line is None:
            raise _error("That line is not on this order.", "unknown_line")
        if "qty" in row:
            qty = Decimal(str(row["qty"]))
            if qty <= 0:
                raise _error(
                    f"{line.item.code}: quantity must be more than zero.", "invalid_quantity"
                )
            stock = _stock_qty(qty, line.conversion)
            if floor and stock < line.qty_received - line.qty_rejected + line.closed_qty:
                raise _error(
                    f"{line.item.code}: {line.qty_received:f} has already been received.",
                    "below_received",
                    409,
                )
            line.qty, line.stock_qty = qty, stock
        if "unit_price" in row:
            if row["unit_price"] < 0:
                raise _error(f"{line.item.code}: price cannot be negative.", "invalid_price")
            line.unit_price = row["unit_price"]
        if "discount_pct" in row:
            pct = Decimal(str(row["discount_pct"]))
            if not 0 <= pct <= 100:
                raise _error(f"{line.item.code}: discount must be 0-100%.", "invalid_discount")
            line.discount_pct = pct
        if "vat_code" in row:
            if row["vat_code"] not in Vat.values:
                raise _error("Unknown VAT code.", "invalid_vat")
            line.vat_code = row["vat_code"]
        if "expected_delivery" in row:
            line.expected_delivery = row["expected_delivery"]
        if "over_reason" in row:
            line.over_reason = row["over_reason"][:255]
        line.late_by_days = _late(line.expected_delivery, line.required_by)
        price_line(line)
        line.save(user=user)
    lines = lines_of(po)
    price_order(po, lines)
    return lines


@transaction.atomic
def update_po(number, data, *, version, user=None) -> PurchaseOrder:
    po = _locked(number, version)
    _require(po, PurchaseOrder.EDITABLE, "edited")
    _apply_header(po, data)
    _apply_lines(po, data.get("lines"), user=user)
    po.save(user=user)
    _event(po, "Edited", user)
    return po


def _check_over_orders(lines):
    for line in lines:
        elsewhere = line.pr_line.qty_ordered - line.ordered_applied
        if elsewhere + line.stock_qty > line.pr_line.qty and not line.over_reason.strip():
            raise _error(
                f"{line.item.code}: more than the requisition asked for. Say why.",
                "over_order",
                details={"line": line.pk},
            )


@transaction.atomic
def submit_po(number, *, version, user=None) -> PurchaseOrder:
    po = _locked(number, version)
    _require(po, (Status.DRAFT,), "submitted")
    _check_supplier(po.supplier)
    lines = lines_of(po)
    if not lines:
        raise _error("The order has no lines.", "no_lines")
    for line in lines:
        if line.unit_price <= 0:
            raise _error(f"{line.item.code}: enter a price.", "price_required")
    _check_over_orders(lines)
    po.status = Status.PENDING_APPROVAL
    po.submitted_by, po.submitted_at = user, timezone.now()
    po.reject_reason = ""
    po.save(user=user)
    _event(po, "Submitted", user)
    return po


def approval_block(po, user) -> str:
    """Why `user` may not approve this order, or an empty string."""
    if not (has_permission(user, APPROVE) or has_permission(user, APPROVE_ANY)):
        return "You cannot approve purchase orders."
    own = user.pk in (po.created_by_id, po.submitted_by_id)
    if own and not has_permission(user, "purchase_order.approve_own"):
        return "You created or submitted this order; someone else must approve it."
    if po.total_aed > approval_limit_fils() and not has_permission(user, APPROVE_ANY):
        return "The total is above your approval limit."
    return ""


@transaction.atomic
def approve_po(number, *, version, user=None) -> PurchaseOrder:
    po = _locked(number, version)
    _require(po, (Status.PENDING_APPROVAL,), "approved")
    blocked = approval_block(po, user)
    if blocked:
        raise _error(blocked, "approval_not_allowed", 403)
    _check_supplier(po.supplier)
    # An order amended after goods arrived goes back to part-received.
    po.status = Status.APPROVED if _nothing_received(po) else Status.PARTIALLY_RECEIVED
    po.approved_by, po.approved_at = user, timezone.now()
    po.save(user=user)
    if not po.revisions.exists():
        _revision(po, "Original order", user)
    _sync_orders(po, user)
    _learn_prices(po, user)
    _event(po, "Approved", user)
    return po


@transaction.atomic
def reject_po(number, reason, *, version, user=None) -> PurchaseOrder:
    po = _locked(number, version)
    _require(po, (Status.PENDING_APPROVAL,), "rejected")
    if not (has_permission(user, APPROVE) or has_permission(user, APPROVE_ANY)):
        raise _error("You cannot reject purchase orders.", "approval_not_allowed", 403)
    reason = (reason or "").strip()
    if len(reason) < 5:
        raise _error("Say why.", "reason_required")
    po.status = Status.DRAFT
    po.reject_reason = reason[:500]
    po.save(user=user)
    _event(po, "Rejected", user, reason)
    return po


# ---------- effects on requisitions, shortages and prices ----------


def _learn_prices(po, user):
    """The supplier's mapping remembers what we last paid, when currency and unit match."""
    for line in lines_of(po):
        mapped = _mapping(line.item, po.supplier)
        if mapped and (mapped.currency or po.supplier.currency) == po.currency:
            if mapped.purchase_uom == line.purchase_uom and line.unit_price:
                mapped.last_price = line.unit_price
                mapped.save(user=user)


def _sync_orders(po, user, *, release=False):
    """Make requisition lines and shortages agree with this order.

    While the order is on order each line counts as ordered, less what was short-closed; a
    cancelled order (`release`) counts for nothing.
    """
    touched = {}
    counted = (*PurchaseOrder.ON_ORDER, Status.SHORT_CLOSED)
    for line in lines_of(po):
        if release:
            want = ZERO
        elif po.status in counted:
            want = line.stock_qty - line.closed_qty
        else:
            continue
        delta = want - line.ordered_applied
        if delta:
            pr_line = line.pr_line
            pr_line.qty_ordered = max(pr_line.qty_ordered + delta, ZERO)
            pr_line.save(user=user)
            line.ordered_applied = want
            line.save(user=user)
        touched[line.pr_line_id] = line.pr_line
    _refresh_requisitions(touched.values(), po, user)


def _refresh_requisitions(pr_lines, po, user):
    requisitions = {}
    for pr_line in pr_lines:
        requisitions[pr_line.requisition_id] = pr_line.requisition
        _refresh_shortages(pr_line)
    for pr in requisitions.values():
        lines = list(pr.lines.filter(is_active=True))
        if all(x.qty_ordered >= x.qty for x in lines):
            new = PurchaseRequisition.Status.ORDERED
        elif any(x.qty_ordered > 0 for x in lines):
            new = PurchaseRequisition.Status.PARTIALLY_ORDERED
        else:
            new = PurchaseRequisition.Status.APPROVED
        if new != pr.status and pr.status in (
            PurchaseRequisition.Status.APPROVED,
            PurchaseRequisition.Status.PARTIALLY_ORDERED,
            PurchaseRequisition.Status.ORDERED,
        ):
            pr.status = new
            pr.save(user=user)
            PurchaseRequisitionEvent.objects.create(
                requisition=pr, action=f"{pr.get_status_display()} ({po.number})", by=user
            )


def _refresh_shortages(pr_line):
    ids = list(pr_line.shortages.filter(is_active=True).values_list("shortage_id", flat=True))
    if not ids:
        return
    live = (
        PurchaseOrderLine.objects.filter(
            pr_line=pr_line,
            is_active=True,
            ordered_applied__gt=0,
            po__status__in=(*PurchaseOrder.ON_ORDER, Status.RECEIVED),
        )
        .exclude(expected_delivery=None)
        .order_by("-expected_delivery")
        .first()
    )
    if pr_line.qty_ordered > 0 and live:
        inventory.mark_shortages_ordered({i: live.expected_delivery for i in ids})
    else:
        inventory.unmark_shortages_ordered(ids)


# ---------- sending ----------


def pdf_for(po) -> bytes:
    lines = lines_of(po)
    cur = po.currency.code

    def money(minor):
        return f"{minor / 100:,.2f}"

    rows = [
        "Ambitions Metal Products LLC",
        "Dubai, United Arab Emirates",
        "",
        f"Purchase order {po.number}"
        + (f"  (revision {po.revision_no})" if po.revision_no else ""),
        f"Date: {timezone.localtime(po.created_at):%d %b %Y}    Buyer: "
        f"{(getattr(po.buyer, 'full_name', '') or po.buyer.email) if po.buyer else '-'}",
        "",
        f"Supplier: {po.supplier.name} ({po.supplier.code})",
        f"TRN: {po.supplier.trn or '-'}",
        f"Currency: {cur}    Payment terms: {po.payment_terms or '-'}",
        f"Delivery terms: {po.delivery_terms or '-'}",
        f"Deliver to: {po.delivery_location.name if po.delivery_location else '-'}",
        f"Expected delivery: {po.expected_delivery:%d %b %Y}" if po.expected_delivery else "",
        "",
        f"{'#':<3}{'Item code':<16}{'Description':<28}{'Qty':>10} {'Unit':<5}"
        f"{'Price':>11}{'Disc%':>6} {'Total':>12}",
        "-" * 95,
    ]
    for n, line in enumerate(lines, start=1):
        rows.append(
            f"{n:<3}{line.item.code[:15]:<16}{line.item.name[:27]:<28}{line.qty:>10,.3f} "
            f"{line.purchase_uom[:4]:<5}{money(line.unit_price):>11}{line.discount_pct:>6.1f} "
            f"{money(line.net_amount):>12}"
        )
        if line.vat_code != Vat.VAT5:
            rows.append(f"   {line.get_vat_code_display()}")
    rows += [
        "-" * 95,
        f"{'Subtotal':>80} {money(po.subtotal):>12}",
        f"{'Discount':>80} {money(-po.discount_total):>12}",
        f"{'VAT 5%':>80} {money(po.vat_total):>12}",
    ]
    if po.other_charges:
        rows.append(f"{'Other charges':>80} {money(po.other_charges):>12}")
    rows.append(f"{'Total ' + cur:>80} {money(po.total):>12}")
    if cur != "AED":
        rows.append(f"{'Total AED':>80} {money(po.total_aed):>12}")
    rows += ["", "Terms and notes:", *(po.notes or "-").splitlines()]
    return documents.build_pdf(f"Purchase Order {po.number}", rows)


@transaction.atomic
def send_po(number, *, version, user=None, notify=True) -> tuple[PurchaseOrder, list[str]]:
    po = _locked(number, version)
    _require(po, (Status.APPROVED, Status.SENT, Status.PARTIALLY_RECEIVED), "sent")
    _check_supplier(po.supplier)
    pdf = pdf_for(po)
    name = f"{po.number}" + (f"-rev{po.revision_no}" if po.revision_no else "") + ".pdf"
    docs.save_document("PO", po.number, docs.Kind.PO_PDF, name, pdf, user=user, replace=True)
    warnings = []
    if not notify:
        pass
    elif not po.supplier.email:
        warnings.append(f"{po.supplier.name} has no email address; download the PDF and send it.")
    else:
        message = EmailMessage(
            f"Purchase order {po.number}",
            f"Please find purchase order {po.number} attached. Kindly confirm delivery dates.",
            to=[po.supplier.email],
        )
        message.attach(name, pdf, "application/pdf")
        try:
            message.send()
        except OSError:
            logger.warning("PO mail failed for %s", po.number, exc_info=True)
            warnings.append(f"The email to {po.supplier.name} could not be sent.")
    if po.status == Status.APPROVED:
        po.status = Status.SENT
    po.sent_by, po.sent_at = user, timezone.now()
    po.save(user=user)
    _event(po, "Sent", user, "; ".join(warnings))
    return po, warnings


# ---------- amending ----------


def snapshot(po, lines=None) -> dict:
    lines = lines if lines is not None else lines_of(po)
    return {
        "header": {
            "payment_terms": po.payment_terms,
            "delivery_terms": po.delivery_terms,
            "expected_delivery": po.expected_delivery.isoformat() if po.expected_delivery else "",
            "notes": po.notes,
            "other_charges": po.other_charges,
            "total": po.total,
            "total_aed": po.total_aed,
            "currency": po.currency.code,
        },
        "lines": [
            {
                "id": x.pk,
                "sku": x.item.code,
                "qty": f"{x.qty:f}",
                "purchase_uom": x.purchase_uom,
                "unit_price": x.unit_price,
                "discount_pct": f"{x.discount_pct:f}",
                "vat_code": x.vat_code,
                "expected_delivery": x.expected_delivery.isoformat() if x.expected_delivery else "",
                "line_total": x.line_total,
            }
            for x in lines
        ],
    }


def diff(before: dict, after: dict) -> list[str]:
    """Plain-language changes from one snapshot to the next."""
    changes = []
    for key, label in (
        ("payment_terms", "Payment terms"),
        ("delivery_terms", "Delivery terms"),
        ("expected_delivery", "Expected delivery"),
        ("notes", "Notes"),
        ("other_charges", "Other charges"),
    ):
        if before["header"][key] != after["header"][key]:
            changes.append(
                f"{label}: {before['header'][key] or '-'} → {after['header'][key] or '-'}"
            )
    old = {x["id"]: x for x in before["lines"]}
    for line in after["lines"]:
        was = old.get(line["id"])
        if was is None:
            continue
        for key, label in (
            ("qty", "quantity"),
            ("unit_price", "price"),
            ("discount_pct", "discount %"),
            ("vat_code", "VAT"),
            ("expected_delivery", "delivery date"),
        ):
            if was[key] != line[key]:
                changes.append(f"{line['sku']} {label}: {was[key] or '-'} → {line[key] or '-'}")
    if before["header"]["total"] != after["header"]["total"]:
        changes.append(f"Total: {before['header']['total']} → {after['header']['total']}")
    return changes


def _revision(po, summary, user):
    return PurchaseOrderRevision.objects.create(
        po=po,
        revision_no=po.revision_no,
        snapshot=snapshot(po),
        change_summary=summary[:2000],
        changed_by=user,
    )


@transaction.atomic
def amend_po(number, data, reason, *, version, user=None) -> PurchaseOrder:
    """Change an order after approval. A higher value sends it back for approval."""
    po = _locked(number, version)
    _require(po, (Status.APPROVED, Status.SENT, Status.PARTIALLY_RECEIVED), "amended")
    reason = (reason or "").strip()
    if len(reason) < 5:
        raise _error("Say why the order is being amended.", "reason_required")
    if not po.revisions.filter(revision_no=po.revision_no).exists():
        _revision(po, "Original order", po.approved_by)
    before = snapshot(po)
    old_total = po.total_aed
    _apply_header(po, data)
    lines = _apply_lines(po, data.get("lines"), floor=True, user=user)
    _check_over_orders(lines)
    after = snapshot(po, lines)
    changes = diff(before, after)
    if not changes:
        raise _error("Nothing was changed.", "no_change")
    po.revision_no += 1
    increased = po.total_aed > old_total
    if increased:
        po.status = Status.PENDING_APPROVAL
        po.submitted_by, po.submitted_at = user, timezone.now()
    po.save(user=user)
    PurchaseOrderRevision.objects.create(
        po=po,
        revision_no=po.revision_no,
        snapshot=after,
        change_summary=f"{reason}\n" + "\n".join(changes),
        changed_by=user,
    )
    if not increased:
        _sync_orders(po, user)
    _event(po, f"Amended to revision {po.revision_no}", user, reason)
    return po


# ---------- ending ----------


def _nothing_received(po):
    return not any(x.qty_received > 0 for x in lines_of(po))


@transaction.atomic
def cancel_po(number, reason, *, version, user=None) -> PurchaseOrder:
    po = _locked(number, version)
    _require(po, (Status.DRAFT, Status.PENDING_APPROVAL, Status.APPROVED, Status.SENT), "cancelled")
    reason = (reason or "").strip()
    if len(reason) < 5:
        raise _error("Say why.", "reason_required")
    if not _nothing_received(po):
        raise _error("Goods have been received; short-close the order instead.", "received", 409)
    po.status = Status.CANCELLED
    po.cancel_reason = reason[:500]
    po.cancelled_by, po.cancelled_at = user, timezone.now()
    po.save(user=user)
    _sync_orders(po, user, release=True)
    _event(po, "Cancelled", user, reason)
    return po


@transaction.atomic
def short_close_po(number, reason, *, version, user=None) -> PurchaseOrder:
    """Stop waiting for what has not arrived. The unreceived quantity returns to the requisition."""
    po = _locked(number, version)
    _require(po, (Status.APPROVED, Status.SENT, Status.PARTIALLY_RECEIVED), "short-closed")
    reason = (reason or "").strip()
    if len(reason) < 5:
        raise _error("Say why.", "reason_required")
    for line in lines_of(po):
        balance = line.qty_balance
        if balance > 0:
            line.closed_qty += balance
            line.closed_reason = reason[:255]
            line.save(user=user)
    po.status = Status.SHORT_CLOSED
    po.short_close_reason = reason[:500]
    po.save(user=user)
    _sync_orders(po, user, release=False)
    _event(po, "Short closed", user, reason)
    return po
