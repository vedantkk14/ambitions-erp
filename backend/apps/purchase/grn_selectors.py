"""Reads for goods receipt notes and purchase returns."""

from decimal import Decimal

from apps.core.auth import has_permission
from apps.inventory import selectors as stock
from apps.inventory.models import StockBalance

from . import grn_services as svc
from .inspection_selectors import get_inspections_ready_for_grn
from .models import GoodsReceiptNote, Inspection, PRLineShortage, PurchaseReturn
from .po_selectors import _name

ZERO = Decimal(0)
Status = GoodsReceiptNote.Status


def grns():
    return GoodsReceiptNote.objects.select_related(
        "location",
        "posted_by",
        "inspection",
        "inspection__receipt",
        "inspection__receipt__po",
        "inspection__receipt__po__rfq",
        "inspection__receipt__supplier",
    )


def _row(inspection, grn) -> dict:
    receipt = inspection.receipt
    return {
        "number": grn.number if grn else "",
        "inspection_number": inspection.number,
        "receipt_number": receipt.number,
        "po_number": receipt.po.number,
        "supplier": receipt.supplier.name,
        "items": sorted({x.receipt_line.item.code for x in inspection.lines.all() if x.is_active}),
        "tab": "POSTED" if grn and grn.status == Status.POSTED else "READY",
        "posted_at": grn.posted_at if grn else None,
        "inspected_at": inspection.inspected_at,
    }


def queue() -> list[dict]:
    """Inspections waiting for a GRN, then the posted ones."""
    ready = [r["inspection_number"] for r in get_inspections_ready_for_grn()]
    waiting = (
        Inspection.objects.filter(number__in=ready)
        .select_related("receipt__po", "receipt__supplier", "grn")
        .prefetch_related("lines__receipt_line__item")
        .order_by("inspected_at", "id")
    )
    rows = [_row(i, getattr(i, "grn", None)) for i in waiting]
    posted = (
        grns()
        .filter(status=Status.POSTED)
        .prefetch_related("inspection__lines__receipt_line__item")
    )
    return rows + [_row(g.inspection, g) for g in posted]


def chain(grn) -> list[dict]:
    """MR → PR → RFQ → PO → receipt → inspection → GRN."""
    receipt = grn.inspection.receipt
    lines = svc.lines_of(grn)
    pr_lines = [svc.po_line_of(x).pr_line for x in lines]
    requests = PRLineShortage.objects.filter(line__in=pr_lines).values_list("source_id", flat=True)
    steps = [("MR", n) for n in sorted(set(requests))]
    steps += [("PR", n) for n in sorted({x.requisition.number for x in pr_lines})]
    if receipt.po.rfq:
        steps.append(("RFQ", receipt.po.rfq.number))
    steps += [
        ("PO", receipt.po.number),
        ("RCV", receipt.number),
        ("QI", grn.inspection.number),
        ("GRN", grn.number),
    ]
    return [{"kind": kind, "number": number} for kind, number in steps]


def preview(grn) -> list[dict]:
    """What posting would do, line by line, without doing it."""
    taken: dict = {}
    averages: dict = {}
    result = []
    for x in svc.lines_of(grn):
        po_line = svc.po_line_of(x)
        if x.item_id not in averages:
            balance = StockBalance.objects.filter(item=x.item).first()
            averages[x.item_id] = (
                stock.total_on_hand(x.item_id),
                balance.avg_cost if balance else ZERO,
            )
        on_hand, average = averages[x.item_id]
        # The goods are already on hand in QC hold: take them out, then add them at their cost.
        others = max(on_hand - x.qty, ZERO)
        new_average = (others * average + x.qty * x.unit_cost) / (others + x.qty)
        averages[x.item_id] = (on_hand, new_average)
        plan = stock.plan_shortage_cover(svc.shortage_ids(po_line), x.qty, taken)
        locked = sum((p["qty"] for p in plan), ZERO)
        result.append(
            {
                "line": x.pk,
                "sku": x.item.code,
                "uom": x.item.base_uom.symbol,
                "qty": float(x.qty),
                "avg_cost": float(round(average, 2)),
                "new_avg_cost": float(round(new_average, 2)),
                "po_balance": float(po_line.qty_balance),
                "locks": [
                    {"mr": p["source_id"], "qty": float(p["qty"]), "short": float(p["remaining"])}
                    for p in plan
                ],
                "free": float(x.qty - locked),
            }
        )
    return result


def detail(grn, user) -> dict:
    draft = grn.status == Status.DRAFT
    can = has_permission(user, "grn.post")
    returns = PurchaseReturn.objects.filter(
        inspection_line__inspection=grn.inspection, is_active=True
    ).order_by("id")
    return {
        **_row(grn.inspection, grn),
        "status": grn.status,
        "version": grn.version,
        "location": grn.location.code,
        "location_name": grn.location.name,
        "locations": [{"code": x.code, "name": x.name} for x in svc.store_locations()]
        if draft
        else [],
        "posted_by": _name(grn.posted_by) if grn.posted_by else "",
        "invoice_match_status": grn.invoice_match_status,
        "lines": [
            {
                "id": x.pk,
                "sku": x.item.code,
                "name": x.item.name,
                "qty": float(x.qty),
                "uom": x.item.base_uom.symbol,
                "batch": x.batch,
                "unit_cost": x.unit_cost,
            }
            for x in svc.lines_of(grn)
        ],
        "preview": preview(grn) if draft else [],
        "locks": grn.locks,
        "returns": [{"number": r.number, "status": r.status} for r in returns],
        "chain": chain(grn),
        "actions": ["post"] if draft and can else [],
    }


def returns():
    return PurchaseReturn.objects.select_related(
        "supplier",
        "posted_by",
        "po_line__po",
        "inspection_line__inspection",
        "inspection_line__receipt_line__item__base_uom",
        "inspection_line__receipt_line__receipt",
    )


def return_detail(found, user) -> dict:
    received = found.inspection_line.receipt_line
    draft = found.status == PurchaseReturn.Status.DRAFT
    return {
        "number": found.number,
        "status": found.status,
        "version": found.version,
        "supplier": found.supplier.name,
        "po_number": found.po_line.po.number,
        "receipt_number": received.receipt.number,
        "inspection_number": found.inspection_line.inspection.number,
        "sku": received.item.code,
        "name": received.item.name,
        "qty": float(found.qty),
        "uom": found.purchase_uom,
        "batch": received.batch,
        "reason": found.reason,
        "posted_at": found.posted_at,
        "posted_by": _name(found.posted_by) if found.posted_by else "",
        "actions": ["post"] if draft and has_permission(user, "purchase_return.post") else [],
    }
