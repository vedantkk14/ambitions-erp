"""Reads for purchase orders. See CONTRACT.md for what other modules may call."""

from decimal import Decimal

from django.db.models import DecimalField, ExpressionWrapper, F, Sum, Value
from django.db.models.functions import Greatest
from django.utils import timezone

from apps.core.auth import has_permission
from apps.inventory import selectors as stock

from .models import (
    ItemSupplier,
    PurchaseOrder,
    PurchaseOrderLine,
    PurchaseOrderRevision,
    Supplier,
)

ZERO = Decimal(0)
Status = PurchaseOrder.Status
OPEN = (*PurchaseOrder.ON_ORDER, Status.PENDING_APPROVAL)
PRICE_JUMP = Decimal("0.10")


def _name(user):
    return (getattr(user, "full_name", "") or user.email) if user else "System"


def orders():
    return PurchaseOrder.objects.select_related(
        "supplier", "currency", "buyer", "rfq", "delivery_location", "created_by"
    ).prefetch_related("lines__item", "lines__pr_line__requisition")


def _live_lines(po):
    return [x for x in po.lines.all() if x.is_active]


def is_overdue(po) -> bool:
    return bool(
        po.status in PurchaseOrder.ON_ORDER
        and po.expected_delivery
        and po.expected_delivery < timezone.localdate()
        and any(x.qty_balance > 0 for x in _live_lines(po))
    )


# ---------- what other modules may call ----------


def on_order_by_item(item_ids) -> dict:
    """`{item pk: quantity}` still expected on approved, sent or part-received orders."""
    balance = ExpressionWrapper(
        F("stock_qty") - F("qty_received") + F("qty_rejected") - F("closed_qty"),
        output_field=DecimalField(max_digits=18, decimal_places=3),
    )
    rows = (
        PurchaseOrderLine.objects.filter(
            item_id__in=list(item_ids), is_active=True, po__status__in=PurchaseOrder.ON_ORDER
        )
        .values("item_id")
        .annotate(open=Sum(Greatest(balance, Value(ZERO))))
        .order_by()
    )
    return {r["item_id"]: max(r["open"] or ZERO, ZERO) for r in rows}


def get_on_order(item_ref: str) -> Decimal:
    """Quantity of one item (`Item.ref`) still to arrive, in its base unit."""
    item = stock.get_item(item_ref)
    return on_order_by_item([item.pk]).get(item.pk, ZERO)


def get_expected_arrival(mr_line_ref: str) -> dict:
    """When the stock for one material request line is due. `mr_line_ref` is `<MR no>/<line id>`.

    `{"expected_arrival": date | None, "will_be_late": bool | None, "status": str}`; the date is
    empty until a purchase order for the shortage is approved.
    """
    source_id, _, line_id = mr_line_ref.partition("/")
    found = stock.find_shortage(source_id, line_id)
    if found is None:
        return {"expected_arrival": None, "will_be_late": None, "status": ""}
    return {
        "expected_arrival": found.expected_arrival,
        "will_be_late": found.will_be_late,
        "status": found.status,
    }


def get_open_po_lines(supplier: str | None = None) -> list[dict]:
    """Lines still waiting for goods, for receiving. `supplier` is a supplier code."""
    rows = PurchaseOrderLine.objects.filter(
        is_active=True, po__status__in=PurchaseOrder.ON_ORDER
    ).select_related("po", "po__supplier", "item", "item__base_uom")
    if supplier:
        rows = rows.filter(po__supplier__code=supplier)
    return [
        {
            "po_number": x.po.number,
            "line_id": x.pk,
            "supplier_code": x.po.supplier.code,
            "item_ref": x.item.ref,
            "sku": x.item.code,
            "uom": x.item.base_uom.symbol,
            "qty_ordered": x.stock_qty,
            "qty_received": x.qty_received,
            "qty_balance": x.qty_balance,
            "purchase_uom": x.purchase_uom,
            "conversion": x.conversion,
            "expected_delivery": x.expected_delivery,
            "overdue": bool(x.expected_delivery and x.expected_delivery < timezone.localdate()),
        }
        for x in rows.order_by("po__expected_delivery", "id")
        if x.qty_balance > 0
    ]


# ---------- the screens ----------


def row(po) -> dict:
    lines = _live_lines(po)
    return {
        "number": po.number,
        "supplier": po.supplier.name,
        "supplier_code": po.supplier.code,
        "buyer": _name(po.buyer),
        "status": po.status,
        "currency": po.currency.code,
        "total": po.total,
        "total_aed": po.total_aed,
        "expected_delivery": po.expected_delivery,
        "overdue": is_overdue(po),
        "items": sorted({x.item.code for x in lines}),
        "rfq": po.rfq.number if po.rfq else "",
        "direct": bool(po.direct_reason),
        "revision_no": po.revision_no,
        "created_at": po.created_at,
        "version": po.version,
    }


def overview() -> dict:
    live = [p for p in orders() if p.status != Status.CANCELLED]
    counts: dict = {}
    for po in live:
        counts[po.status] = counts.get(po.status, 0) + 1
    on_order = [p for p in live if p.status in PurchaseOrder.ON_ORDER]
    return {
        "status_counts": counts,
        "pending_approval": counts.get(Status.PENDING_APPROVAL, 0),
        "awaiting_delivery": sum(1 for p in on_order if p.status == Status.SENT),
        "overdue": sum(1 for p in on_order if is_overdue(p)),
        "open_value_aed": sum(p.total_aed for p in on_order),
    }


def warnings(po) -> list[str]:
    found = []
    if po.supplier.status == Supplier.Status.ON_HOLD:
        found.append(f"{po.supplier.name} is on hold.")
    if po.supplier.status == Supplier.Status.BLACKLISTED:
        found.append(f"{po.supplier.name} is blacklisted.")
    for line in _live_lines(po):
        jump = price_jump(po, line)
        if jump:
            found.append(f"{line.item.code}: price is {jump * 100:.0f}% above the last price.")
    return found


def price_jump(po, line) -> Decimal:
    """How far above the supplier's last price this line is (0.12 = 12%), or zero."""
    mapped = ItemSupplier.objects.filter(
        item=line.item, supplier=po.supplier, is_active=True
    ).first()
    if (
        mapped is None
        or not mapped.last_price
        or (mapped.currency_id or po.supplier.currency_id) != po.currency_id
        or mapped.purchase_uom != line.purchase_uom
    ):
        return ZERO
    jump = Decimal(line.unit_price - mapped.last_price) / Decimal(mapped.last_price)
    return jump if jump > PRICE_JUMP else ZERO


def _actions(po, user) -> list[str]:
    can = lambda code: has_permission(user, code)  # noqa: E731
    found = []
    mine = can("purchase_order.create")
    if po.status == Status.DRAFT and mine:
        found += ["edit", "submit"]
    if po.status == Status.PENDING_APPROVAL and (
        can("purchase_order.approve") or can("purchase_order.approve_unlimited")
    ):
        found += ["approve", "reject"]
    if po.status in (Status.APPROVED, Status.SENT) and can("purchase_order.send"):
        found.append("send")
    if po.status in (Status.APPROVED, Status.SENT, Status.PARTIALLY_RECEIVED) and mine:
        found.append("amend")
    cancellable = (Status.DRAFT, Status.PENDING_APPROVAL, Status.APPROVED, Status.SENT)
    received = any(x.qty_received > 0 for x in _live_lines(po))
    if po.status in cancellable and not received and can("purchase_order.cancel"):
        found.append("cancel")
    if po.status in (Status.APPROVED, Status.SENT, Status.PARTIALLY_RECEIVED) and can(
        "purchase_order.cancel"
    ):
        found.append("short_close")
    return found


def detail(po, user) -> dict:
    from .po_services import approval_block

    lines = _live_lines(po)
    pr_lines = {x.pr_line_id: x.pr_line for x in lines}
    return {
        **row(po),
        "payment_terms": po.payment_terms,
        "delivery_terms": po.delivery_terms,
        "delivery_location": po.delivery_location.name if po.delivery_location else "",
        "delivery_location_code": po.delivery_location.code if po.delivery_location else "",
        "notes": po.notes,
        "other_charges": po.other_charges,
        "subtotal": po.subtotal,
        "discount_total": po.discount_total,
        "vat_total": po.vat_total,
        "fx_rate_to_aed": float(po.fx_rate_to_aed),
        "direct_reason": po.direct_reason,
        "reject_reason": po.reject_reason,
        "cancel_reason": po.cancel_reason,
        "short_close_reason": po.short_close_reason,
        "submitted_by": _name(po.submitted_by) if po.submitted_by else "",
        "approved_by": _name(po.approved_by) if po.approved_by else "",
        "approved_at": po.approved_at,
        "sent_at": po.sent_at,
        "approval_block": approval_block(po, user) if po.status == Status.PENDING_APPROVAL else "",
        "approval_limit_aed": None,
        "lines": [
            {
                "id": x.pk,
                "sku": x.item.code,
                "name": x.item.name,
                "item_ref": x.item.ref,
                "supplier_item_code": x.supplier_item_code,
                "qty": float(x.qty),
                "purchase_uom": x.purchase_uom,
                "conversion": float(x.conversion),
                "stock_qty": float(x.stock_qty),
                "stock_uom": x.item.base_uom.symbol,
                "unit_price": x.unit_price,
                "discount_pct": float(x.discount_pct),
                "vat_code": x.vat_code,
                "net_amount": x.net_amount,
                "vat_amount": x.vat_amount,
                "line_total": x.line_total,
                "required_by": x.required_by,
                "expected_delivery": x.expected_delivery,
                "late_by_days": x.late_by_days,
                "qty_received": float(x.qty_received),
                "qty_rejected": float(x.qty_rejected),
                "qty_closed": float(x.closed_qty),
                "qty_balance": float(x.qty_balance),
                "price_jump": float(price_jump(po, x)),
                "over_reason": x.over_reason,
                "pr_number": x.pr_line.requisition.number,
                "sources": sorted({s.source_id for s in pr_lines[x.pr_line_id].shortages.all()}),
            }
            for x in lines
        ],
        "events": [
            {"id": str(e.pk), "action": e.action, "note": e.note, "by": _name(e.by), "at": e.at}
            for e in po.events.select_related("by")
        ],
        "actions": _actions(po, user),
        "warnings": warnings(po),
    }


def revisions(po) -> list[dict]:
    """Each revision with what changed from the one before it."""
    from .po_services import diff

    found = list(PurchaseOrderRevision.objects.filter(po=po).select_related("changed_by"))
    result = []
    for n, rev in enumerate(found):
        result.append(
            {
                "revision_no": rev.revision_no,
                "changed_by": _name(rev.changed_by),
                "changed_at": rev.changed_at,
                "summary": rev.change_summary,
                "changes": diff(found[n - 1].snapshot, rev.snapshot) if n else [],
                "snapshot": rev.snapshot,
            }
        )
    return result
