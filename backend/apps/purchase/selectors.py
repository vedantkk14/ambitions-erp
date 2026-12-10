"""Public read API of this module. See CONTRACT.md."""

from decimal import Decimal

from django.conf import settings
from django.db.models import Prefetch, Sum

from apps.catalog.selectors import stocked_items
from apps.core.auth import has_permission
from apps.inventory import selectors as stock

from .models import PRLineShortage, PRLineSource, PurchaseRequisition, PurchaseRequisitionLine

ZERO = Decimal(0)
# Statuses whose quantities are still on the way.
OPEN_STATUSES = ("DRAFT", "SUBMITTED", "APPROVED", "REJECTED", "PARTIALLY_ORDERED", "ORDERED")


def open_source_ref(source_type: str, source_id: str, source_line_id: str = "") -> dict | None:
    """The active DRAFT requisition link for a cross-app source ref, if one is open.

    Lets a caller like production's material check avoid re-deriving its own notion of
    "already requested" when `create_purchase_requisition` already tracks it per ref.
    """
    src = (
        PRLineSource.objects.filter(
            is_active=True,
            source_type=source_type,
            source_id=source_id,
            source_line_id=source_line_id,
            line__is_active=True,
            line__requisition__status="DRAFT",
        )
        .select_related("line__requisition")
        .first()
    )
    if src is None:
        return None
    return {"ref": src.line.requisition.number, "qty": src.qty}


def approval_limit_fils() -> int:
    """Highest estimated total `purchase_requisition.approve` may approve."""
    return int(getattr(settings, "PURCHASE_APPROVAL_LIMIT_AED", 50_000)) * 100


def active_lines():
    return (
        PurchaseRequisitionLine.objects.filter(is_active=True)
        .select_related("item", "item__base_uom")
        .prefetch_related(Prefetch("shortages", queryset=PRLineShortage.objects.order_by("id")))
        .order_by("id")
    )


def requisitions():
    return PurchaseRequisition.objects.select_related(
        "requested_by", "submitted_by", "approved_by", "rejected_by"
    ).prefetch_related(Prefetch("lines", queryset=active_lines(), to_attr="current_lines"))


def draft_requests():
    """DRAFT, REQUESTED-sourced lines: what another module is waiting on purchasing for."""
    return (
        PurchaseRequisitionLine.objects.filter(
            is_active=True, source="REQUESTED", requisition__status="DRAFT"
        )
        .select_related("item", "requisition")
        .prefetch_related(Prefetch("sources", queryset=PRLineSource.objects.filter(is_active=True)))
        .order_by("id")
    )


def covered_qty(line) -> Decimal:
    """Part of a line that serves shortages; the rest goes to free stock."""
    return sum((x.qty for x in line.shortages.all() if x.is_active), ZERO)


def approval_block(requisition, user) -> str:
    """Why `user` may not approve this requisition; empty when they may."""
    if user is None:
        return "Sign in to approve."
    unlimited = has_permission(user, "purchase_requisition.approve_unlimited")
    if not unlimited and not has_permission(user, "purchase_requisition.approve"):
        return "You cannot approve requisitions."
    own = user.pk in (requisition.requested_by_id, requisition.submitted_by_id)
    if own and not has_permission(user, "purchase_requisition.approve_own"):
        return "Someone else must approve a requisition you raised or submitted."
    if unlimited:
        return ""
    if requisition.lines.filter(is_active=True, est_rate__isnull=True).exists():
        return "Lines without an estimated rate need an approver with no limit."
    if requisition.est_total > approval_limit_fils():
        return "The estimated total is above your approval limit."
    return ""


def free_qty_on_requisitions() -> dict:
    """`{item pk: quantity}` on open requisitions beyond what shortages already claim."""
    lines = PurchaseRequisitionLine.objects.filter(
        is_active=True, requisition__status__in=OPEN_STATUSES
    )
    total = dict(lines.values_list("item_id").annotate(q=Sum("qty") - Sum("qty_ordered")))
    claimed = (
        PRLineShortage.objects.filter(is_active=True, line__in=lines)
        .values_list("line__item_id")
        .annotate(q=Sum("qty"))
    )
    for item_id, qty in claimed:
        total[item_id] = max(total.get(item_id, ZERO) - qty, ZERO)
    return total


def suggest_low_stock_lines() -> list[dict]:
    """Items whose available + on order is below the reorder level.

    Quantity brings them back to the max level (the reorder level when no max is set).
    There are no purchase orders yet, so "on order" is the free quantity already on
    open requisitions. Minimum order quantities are unknown until Stage 4.
    """
    on_requisition = free_qty_on_requisitions()
    result = []
    for setting in stock.stock_levels():
        item = setting.item
        available = stock.get_available(item.ref)
        position = available + on_requisition.get(item.pk, ZERO)
        if position >= setting.reorder_level:
            continue
        target = max(setting.max_level or ZERO, setting.reorder_level)
        result.append(
            {
                "item_ref": item.ref,
                "sku": item.code,
                "name": item.name,
                "uom": item.base_uom.symbol,
                "available": available,
                "on_order": on_requisition.get(item.pk, ZERO),
                "reorder_level": setting.reorder_level,
                "max_level": setting.max_level,
                "qty": target - position,
            }
        )
    return sorted(result, key=lambda r: r["sku"])


def item_options() -> list[dict]:
    """Every stockable item with its stock position, for the line editor."""
    items = list(stocked_items())
    ids = [i.pk for i in items]
    lots: dict = {}
    for balance in stock.balances(ids):
        lots.setdefault(balance.item_id, []).append(balance)
    locks, costs = stock.locked_by_lot(ids), stock.average_costs(ids)
    result = []
    for item in items:
        totals = stock.summarise(lots.get(item.pk, []), costs.get(item.pk, ZERO), locks)
        result.append(
            {
                "item_ref": item.ref,
                "sku": item.code,
                "name": item.name,
                "uom": item.base_uom.symbol,
                "on_hand": totals["on_hand"],
                "locked": totals["locked"],
                "available": totals["available"],
            }
        )
    return result


def rfq_number_of(line) -> str:
    """The RFQ currently holding this requisition line, if any."""
    held = line.rfq_lines.filter(is_active=True).select_related("rfq").first()
    return held.rfq.number if held else ""


def get_approved_pr_lines() -> list[dict]:
    """Lines of approved requisitions still to be ordered, for RFQs and purchase orders."""
    lines = (
        active_lines()
        .filter(requisition__status__in=["APPROVED", "PARTIALLY_ORDERED"])
        .select_related("requisition")
        .order_by("required_by", "id")
    )
    return [
        {
            "pr_number": x.requisition.number,
            "line_id": x.pk,
            "line_ref": f"{x.requisition.number}/{x.pk}",
            "item_ref": x.item.ref,
            "sku": x.item.code,
            "qty": x.qty,
            "qty_open": x.qty - x.qty_ordered,
            "uom": x.uom,
            "required_by": x.required_by,
            "priority": x.requisition.priority,
            "est_rate": x.est_rate,
            "shortage_ids": [s.shortage_id for s in x.shortages.all() if s.is_active],
            "rfq_number": rfq_number_of(x),
        }
        for x in lines
        if x.qty > x.qty_ordered
    ]


# RFQ and purchase order reads are part of this public API.
from .inspection_selectors import get_inspections_ready_for_grn  # noqa: E402, F401
from .po_selectors import (  # noqa: E402, F401
    get_expected_arrival,
    get_on_order,
    get_open_po_lines,
    on_order_by_item,
)
from .receipt_selectors import get_receipts_pending_inspection  # noqa: E402, F401
from .rfq_selectors import (  # noqa: E402, F401
    compare_rfq,
    get_selected_lines_for_po,
    suggest_suppliers,
)
