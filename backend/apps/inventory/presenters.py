"""Shapes ledger data into the rows the inventory screens show."""

from decimal import Decimal

from django.db.models import Max

from apps.catalog.selectors import stocked_items

from . import selectors
from .models import ItemStockSetting, StockImport, StockMovement

# Screen labels for catalog unit and item-type codes; unknown codes pass through.
UOM_LABELS = {
    "KG": "kg",
    "TON": "MT",
    "NOS": "pcs",
    "ROLL": "roll",
    "COIL": "coil",
    "BUNDLE": "bundle",
    "M": "m",
    "SQM": "sqm",
    "SET": "set",
    "LTR": "L",
}
TYPE_LABELS = {
    "RAW_MATERIAL": "RM",
    "FINISHED_GOOD": "FG",
    "CONSUMABLE": "Consumable",
    "SPARE_PART": "Spare",
}


def uom_label(uom):
    return UOM_LABELS.get(uom.code, uom.symbol)


def _status(qty, reorder):
    if qty < 0:
        return "check"
    if qty == 0:
        return "out"
    return "low" if reorder is not None and qty <= reorder else "available"


def stock_rows(params, include_empty=False):
    """One row per item. `location` scopes the quantities; status covers the whole item.

    Unless `include_empty`, items with neither a stock setting nor a movement are left out.
    """
    location = (params.get("location") or "").upper()
    items = list(stocked_items())
    ids = [i.pk for i in items]
    settings = {s.item_id: s for s in ItemStockSetting.objects.filter(item_id__in=ids)}
    lots = {}
    for balance in selectors.balances(ids):
        lots.setdefault(balance.item_id, []).append(balance)
    costs = selectors.average_costs(ids)
    locks = selectors.locked_by_lot(ids)
    ordering = selectors.on_order_by_item(ids)
    updated = dict(
        StockMovement.objects.filter(item_id__in=ids)
        .values_list("item_id")
        .annotate(last=Max("created_at"))
        .order_by()
    )
    rows = []
    for item in items:
        setting = settings.get(item.pk)
        if not include_empty and setting is None and item.pk not in updated:
            continue
        every = lots.get(item.pk, [])
        scoped = [b for b in every if not location or b.location.code == location]
        avg = costs.get(item.pk, Decimal(0))
        totals = selectors.summarise(scoped, avg, locks)
        reorder = setting.reorder_level if setting else None
        by_location = {}
        for b in scoped:
            by_location[b.location.code] = by_location.get(b.location.code, 0) + b.on_hand
        rows.append(
            {
                "id": item.ref,
                "sku": item.code,
                "name": item.name,
                "type": TYPE_LABELS.get(item.item_type.code, item.item_type.name),
                "spec": item.specification,
                "uom": uom_label(item.base_uom),
                "batch_tracked": bool(setting and setting.batch_tracked),
                "reorder_level": reorder,
                "location": location or max(by_location, key=by_location.get, default=""),
                "stock": [
                    {
                        "location": b.location.code,
                        "batch": b.batch,
                        "qty": float(b.on_hand),
                        "locked": float(locks.get((item.pk, b.location_id, b.batch), 0)),
                    }
                    for b in every
                ],
                "on_hand": float(totals["on_hand"]),
                "locked": float(totals["locked"]),
                "in_inspection": float(totals["in_inspection"]),
                "available": float(totals["available"]),
                "on_order": float(ordering.get(item.pk, 0)),
                "status": _status(selectors.summarise(every, avg, locks)["available"], reorder),
                "unit_cost": int(avg.quantize(Decimal(1))),
                "value": totals["value"],
                "updated_at": updated.get(item.pk),
            }
        )
        if reorder is not None:
            rows[-1]["reorder_level"] = float(reorder)
    return rows


def filter_stock(rows, params):
    search = (params.get("search") or "").strip().lower()
    location = (params.get("location") or "").upper()
    only = None
    if str(params.get("import") or "").isdigit():
        record = StockImport.objects.filter(pk=params["import"]).first()
        only = {s.upper() for s in record.skus} if record else set()
    return [
        r
        for r in rows
        if (not search or any(search in r[k].lower() for k in ("sku", "name", "spec")))
        and (not params.get("type") or r["type"] == params["type"])
        and (not location or any(s["location"] == location for s in r["stock"]))
        and (not params.get("status") or r["status"] == params["status"])
        and (not params.get("inspection") or r["in_inspection"] > 0)
        and (only is None or r["sku"].upper() in only)
    ]


ORDERING = {
    "sku": "sku",
    "name": "name",
    "location": "location",
    "onHand": "on_hand",
    "locked": "locked",
    "inInspection": "in_inspection",
    "available": "available",
    "valueFils": "value",
}


def order_rows(rows, ordering, show_value):
    key = ORDERING.get(ordering.lstrip("-"), "sku")
    if key == "value" and not show_value:
        key = "sku"
    return sorted(rows, key=lambda r: r[key], reverse=ordering.startswith("-"))


def gate(row, show_value):
    return row if show_value else {**row, "unit_cost": None, "value": None}


def overview(every, scoped, show_value):
    counts = {"all": len(scoped)}
    for r in scoped:
        counts[r["type"]] = counts.get(r["type"], 0) + 1
    return {
        "value": sum(r["value"] for r in every) if show_value else None,
        "locations": len({s["location"] for r in every for s in r["stock"]}),
        "low": sum(r["status"] == "low" for r in every),
        "out": sum(r["status"] == "out" for r in every),
        "in_inspection": sum(r["in_inspection"] > 0 for r in every),
        "total": len(every),
        "last_updated": max((r["updated_at"] for r in every if r["updated_at"]), default=None),
        "type_counts": counts,
    }


def movement(m, show_value, balance=None):
    user = m.created_by
    return {
        "id": str(m.pk),
        "item_id": m.item.ref,
        "sku": m.item.code,
        "name": m.item.name,
        "uom": uom_label(m.item.base_uom),
        "location": m.location.code,
        "batch": m.batch,
        "qty": float(m.qty),
        "unit_cost": m.unit_cost if show_value else None,
        "type": m.movement_type,
        "source_type": m.source_type,
        "source_id": m.source_id,
        "source_line_id": m.source_line_id,
        "created_at": m.created_at,
        "created_by": (getattr(user, "full_name", "") or user.email) if user else "System",
        "balance": None if balance is None else float(balance),
    }
