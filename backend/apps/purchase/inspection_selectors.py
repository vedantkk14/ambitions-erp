"""Reads for inspections. See CONTRACT.md for what other modules may call."""

from decimal import ROUND_HALF_UP, Decimal

from .models import Inspection, MaterialReceipt
from .po_selectors import _name


def _live(rows):
    return [x for x in rows.all() if x.is_active]


def receipts():
    """Every posted receipt: each one needs, or has, an inspection."""
    return (
        MaterialReceipt.objects.filter(status=MaterialReceipt.Status.POSTED)
        .select_related("po", "supplier", "received_by", "inspection")
        .prefetch_related("lines__item", "inspection__lines")
        .order_by("-id")
    )


def inspections():
    return Inspection.objects.select_related(
        "receipt", "receipt__po", "receipt__supplier", "receipt__received_by", "inspector"
    )


def tab_of(inspection) -> str:
    if inspection is None or inspection.status == Inspection.Status.DRAFT:
        return "PENDING"
    return "ON_HOLD" if any(x.qty_hold > 0 for x in _live(inspection.lines)) else "COMPLETED"


def row(receipt) -> dict:
    inspection = getattr(receipt, "inspection", None)
    return {
        "receipt_number": receipt.number,
        "number": inspection.number if inspection else "",
        "po_number": receipt.po.number,
        "supplier": receipt.supplier.name,
        "items": sorted({x.item.code for x in _live(receipt.lines)}),
        "received_at": receipt.received_at,
        "received_by": _name(receipt.received_by),
        "tab": tab_of(inspection),
        "result": inspection.result if inspection else "",
    }


def summary(receipt) -> dict | None:
    """What the receipt page shows about its inspection."""
    inspection = Inspection.objects.filter(receipt=receipt).first()
    if inspection is None:
        return None
    lines = _live(inspection.lines)
    return {
        "number": inspection.number,
        "status": inspection.status,
        "result": inspection.result,
        "accepted": float(sum(x.qty_accepted for x in lines)),
        "rejected": float(sum(x.qty_rejected for x in lines)),
        "hold": float(sum(x.qty_hold for x in lines)),
    }


def _checks(line, draft: bool) -> list[dict]:
    """While drafting, every check that applies; afterwards, what was measured."""
    from .inspection_services import parameters_for

    if not draft:
        return line.results
    measured = {r["parameter"]: r for r in line.results}
    return [
        {
            "parameter": p.pk,
            "name": p.name,
            "unit": p.unit,
            "min": None if p.min_value is None else float(p.min_value),
            "max": None if p.max_value is None else float(p.max_value),
            "value": measured.get(p.pk, {}).get("value"),
            "passed": measured.get(p.pk, {}).get("passed"),
        }
        for p in parameters_for(line.receipt_line.item)
    ]


def detail(inspection, user) -> dict:
    # Imported here: the services import chain reads `selectors`, which re-exports this module.
    from .inspection_services import inspector_block, lines_of

    receipt = inspection.receipt
    lines = lines_of(inspection)
    blocked = inspector_block(receipt, user)
    draft = inspection.status == Inspection.Status.DRAFT
    tab = tab_of(inspection)
    actions = []
    if not blocked:
        if draft:
            actions = ["edit", "complete"]
        elif tab == "ON_HOLD":
            actions = ["resolve"]
    return {
        "number": inspection.number,
        "receipt_number": receipt.number,
        "po_number": receipt.po.number,
        "supplier": receipt.supplier.name,
        "received_by": _name(receipt.received_by),
        "status": inspection.status,
        "result": inspection.result,
        "tab": tab,
        "inspector": _name(inspection.inspector) if inspection.inspector else "",
        "inspected_at": inspection.inspected_at,
        "version": inspection.version,
        "lines": [
            {
                "id": x.pk,
                "sku": x.receipt_line.item.code,
                "name": x.receipt_line.item.name,
                "received": float(x.receipt_line.qty),
                "uom": x.receipt_line.purchase_uom,
                "batch": x.receipt_line.batch,
                "qty_accepted": float(x.qty_accepted),
                "qty_rejected": float(x.qty_rejected),
                "qty_hold": float(x.qty_hold),
                "mtc_attached": x.mtc_attached,
                "reason": x.reason,
                "checks": _checks(x, draft),
                "returns": [r.number for r in x.returns.filter(is_active=True).order_by("id")],
            }
            for x in lines
        ],
        "events": [
            {"id": str(e.pk), "action": e.action, "note": e.note, "by": _name(e.by), "at": e.at}
            for e in inspection.events.select_related("by")
        ],
        "actions": actions,
        "blocked": blocked,
    }


def get_inspections_ready_for_grn() -> list[dict]:
    """Completed inspections with accepted goods and no GRN posted yet, oldest first.

    Held goods must be decided first. Quantities are in base units.
    """
    found = (
        inspections()
        .filter(status=Inspection.Status.COMPLETED)
        .exclude(grn__status="POSTED")
        .exclude(lines__qty_hold__gt=0)
        .prefetch_related("lines__receipt_line__item__base_uom", "lines__receipt_line__po_line")
        .order_by("inspected_at", "id")
    )
    result = []
    for inspection in found:
        lines = []
        for x in _live(inspection.lines):
            if x.qty_accepted <= 0:
                continue
            received = x.receipt_line
            accepted = (x.qty_accepted * received.po_line.conversion).quantize(
                Decimal("0.001"), rounding=ROUND_HALF_UP
            )
            lines.append(
                {
                    "inspection_line_id": x.pk,
                    "receipt_line_id": received.pk,
                    "po_line_id": received.po_line_id,
                    "item_ref": received.item.ref,
                    "sku": received.item.code,
                    "qty_accepted": accepted,
                    "uom": received.item.base_uom.symbol,
                    "batch": received.batch,
                }
            )
        if lines:
            result.append(
                {
                    "inspection_number": inspection.number,
                    "receipt_number": inspection.receipt.number,
                    "po_number": inspection.receipt.po.number,
                    "supplier_code": inspection.receipt.supplier.code,
                    "inspected_at": inspection.inspected_at,
                    "lines": lines,
                }
            )
    return result
