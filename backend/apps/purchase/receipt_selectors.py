"""Reads for material receipts. See CONTRACT.md for what other modules may call."""

from apps.core.auth import has_permission
from apps.inventory.models import ItemStockSetting

from .models import MaterialReceipt, PurchaseOrder
from .po_selectors import _name

Status = MaterialReceipt.Status


def receipts():
    return MaterialReceipt.objects.select_related(
        "po", "supplier", "received_by", "location"
    ).prefetch_related("lines__item__base_uom", "lines__po_line")


def _live(receipt):
    return [x for x in receipt.lines.all() if x.is_active]


def _batch_tracked(item_ids) -> set:
    rows = ItemStockSetting.objects.filter(item_id__in=item_ids, batch_tracked=True)
    return set(rows.values_list("item_id", flat=True))


def get_receipts_pending_inspection() -> list[dict]:
    """Posted receipts whose goods are still in QC hold, oldest first."""
    rows = (
        receipts()
        .filter(status=Status.POSTED)
        .exclude(inspection_status=MaterialReceipt.Inspection.DONE)
        .order_by("received_at", "id")
    )
    return [
        {
            "receipt_number": r.number,
            "po_number": r.po.number,
            "supplier_code": r.supplier.code,
            "supplier_dn_no": r.supplier_dn_no,
            "received_at": r.received_at,
            "inspection_status": r.inspection_status,
            "location": r.location.code,
            "lines": [
                {
                    "line_id": x.pk,
                    "item_ref": x.item.ref,
                    "sku": x.item.code,
                    "qty": x.stock_qty,
                    "uom": x.item.base_uom.symbol,
                    "batch": x.batch,
                }
                for x in _live(r)
            ],
        }
        for r in rows
    ]


def tab_of(receipt) -> str:
    """Which list tab a receipt belongs to."""
    if receipt.status != Status.POSTED:
        return receipt.status
    return "INSPECTED" if receipt.inspection_status == "DONE" else "PENDING"


def row(receipt) -> dict:
    return {
        "number": receipt.number,
        "po_number": receipt.po.number,
        "supplier": receipt.supplier.name,
        "supplier_dn_no": receipt.supplier_dn_no,
        "status": receipt.status,
        "inspection_status": receipt.inspection_status,
        "tab": tab_of(receipt),
        "received_at": receipt.received_at,
        "received_by": _name(receipt.received_by),
        "items": sorted({x.item.code for x in _live(receipt)}),
        "version": receipt.version,
    }


def detail(receipt, user) -> dict:
    from . import inspection_selectors

    # Imported here: the services import chain reads `selectors`, which re-exports this module.
    from .receipt_services import duplicate_dn_warnings

    lines = _live(receipt)
    tracked = _batch_tracked([x.item_id for x in lines])
    actions = []
    if has_permission(user, "receiving.create"):
        if receipt.status == Status.DRAFT:
            actions = ["edit", "post", "cancel"]
        elif receipt.status == Status.POSTED and receipt.inspection_status == "PENDING":
            actions = ["cancel"]
    return {
        **row(receipt),
        "vehicle_no": receipt.vehicle_no,
        "driver": receipt.driver,
        "over_reason": receipt.over_reason,
        "cancel_reason": receipt.cancel_reason,
        "inspection": inspection_selectors.summary(receipt),
        "location": receipt.location.name if receipt.location else "",
        "lines": [
            {
                "id": x.pk,
                "po_line": x.po_line_id,
                "sku": x.item.code,
                "name": x.item.name,
                "qty": float(x.qty),
                "purchase_uom": x.purchase_uom,
                "stock_qty": float(x.stock_qty),
                "stock_uom": x.item.base_uom.symbol,
                "batch": x.batch,
                "batch_tracked": x.item_id in tracked,
                "packages": x.packages,
                "net_weight": None if x.net_weight is None else float(x.net_weight),
                "remarks": x.remarks,
            }
            for x in lines
        ],
        "events": [
            {"id": str(e.pk), "action": e.action, "note": e.note, "by": _name(e.by), "at": e.at}
            for e in receipt.events.select_related("by")
        ],
        "actions": actions,
        "warnings": [] if receipt.status == Status.CANCELLED else duplicate_dn_warnings(receipt),
    }


def open_orders() -> list[dict]:
    """Orders goods can arrive against, with what is still due on each line."""
    orders = (
        PurchaseOrder.objects.filter(status__in=PurchaseOrder.ON_ORDER)
        .select_related("supplier")
        .prefetch_related("lines__item__base_uom")
        .order_by("expected_delivery", "number")
    )
    result = []
    for po in orders:
        lines = [x for x in po.lines.all() if x.is_active]
        tracked = _batch_tracked([x.item_id for x in lines])
        result.append(
            {
                "number": po.number,
                "supplier": po.supplier.name,
                "expected_delivery": po.expected_delivery,
                "lines": [
                    {
                        "po_line": x.pk,
                        "sku": x.item.code,
                        "name": x.item.name,
                        "purchase_uom": x.purchase_uom,
                        "conversion": float(x.conversion),
                        "stock_uom": x.item.base_uom.symbol,
                        "ordered": float(x.qty),
                        "balance": float(round(x.qty_balance / x.conversion, 3)),
                        "batch_tracked": x.item_id in tracked,
                    }
                    for x in lines
                ],
            }
        )
    return result
