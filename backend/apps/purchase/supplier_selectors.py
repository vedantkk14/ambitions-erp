"""Reads for the supplier and mapping screens."""

from datetime import date

from django.apps import apps
from django.utils import timezone

from apps.catalog.models import MaterialType, UnitOfMeasure
from apps.catalog.selectors import stocked_items
from apps.core.models import Currency
from apps.inventory import selectors as stock

from .models import ItemSupplier, Supplier

Status = Supplier.Status


def _name(user):
    return (getattr(user, "full_name", "") or user.email) if user else "System"


def _days(value) -> int:
    day = value if isinstance(value, date) else date.fromisoformat(value)
    return (day - timezone.localdate()).days


def doc_alert(supplier) -> str | None:
    """`expired` or `expiring` (30 days) from the earliest licence or certificate date."""
    expiries = [d["expiry"] for d in supplier.documents if d.get("expiry")]
    if supplier.trade_licence_expiry:
        expiries.append(supplier.trade_licence_expiry)
    if not expiries:
        return None
    earliest = min(_days(e) for e in expiries)
    return "expired" if earliest < 0 else "expiring" if earliest <= 30 else None


def po_history(supplier) -> list[dict]:
    try:
        orders = apps.get_model("purchase", "PurchaseOrder")
    except LookupError:
        return []
    rows = orders.objects.filter(supplier=supplier).exclude(status="DRAFT").order_by("-id")[:20]
    return [
        {
            "code": po.number,
            "date": po.created_at.date().isoformat(),
            "value": po.total,
            "currency": po.currency.code,
            "status": po.status,
        }
        for po in rows
    ]


def supplier_payload(s, *, can_bank, can_price) -> dict:
    history = po_history(s)
    return {
        "id": s.code,
        "code": s.code,
        "name": s.name,
        "type": s.type,
        "categories": s.categories,
        "country": s.country,
        "city": s.city,
        "address": s.address,
        "trn": s.trn,
        "trade_licence_no": s.trade_licence_no,
        "trade_licence_expiry": s.trade_licence_expiry,
        "currency": s.currency.code,
        "payment_terms": s.payment_terms,
        "lead_time_days": s.lead_time_days,
        "status": s.status,
        "status_reason": s.status_reason,
        "contacts": s.contacts,
        "documents": s.documents,
        "bank": {
            "bank_name": s.bank_name,
            "account_name": s.bank_account_name,
            "iban": s.bank_iban,
            "swift": s.bank_swift,
        }
        if can_bank
        else None,
        "bank_hidden": not can_bank,
        "version": s.version,
        "created_at": s.created_at,
        "created_by": _name(s.created_by),
        "updated_at": s.updated_at,
        "doc_alert": doc_alert(s),
        "performance": {
            "on_time_pct": 0,
            "rejection_pct": 0,
            "avg_lead_days": s.lead_time_days,
            "po_history": [{**h, "value": h["value"] if can_price else 0} for h in history],
        },
        "activity": [
            {"id": str(e.pk), "at": e.at, "by": _name(e.by), "action": e.action, "note": e.note}
            for e in reversed(list(s.events.select_related("by")))
        ],
    }


def suppliers():
    return Supplier.objects.filter(is_active=True).select_related("currency", "created_by")


def _matches(search, *fields) -> bool:
    if not search:
        return True
    needle = search.strip().lower()
    return any(needle in (f or "").lower() for f in fields)


def filter_suppliers(q) -> list:
    """Every filter except `status`, so the tabs can count."""
    rows = []
    for s in suppliers():
        if not _matches(q.get("search"), s.code, s.name, s.trn, s.city, s.country):
            continue
        if q.get("category") and q["category"] not in s.categories:
            continue
        if q.get("country") and s.country != q["country"]:
            continue
        if q.get("exclude_status") and s.status == q["exclude_status"]:
            continue
        if q.get("doc_alert") in ("true", "1") and doc_alert(s) is None:
            continue
        rows.append(s)
    return rows


def supplier_counts(q) -> dict:
    rows = filter_suppliers(q)
    counts = {"all": len(rows)}
    for s in rows:
        counts[s.status] = counts.get(s.status, 0) + 1
    counts["doc_alert"] = sum(1 for s in rows if doc_alert(s))
    return counts


def duplicates(name, trn, exclude=None) -> list[dict]:
    def norm(value):
        text = "".join(ch for ch in value.lower() if ch.isalnum())
        for suffix in ("llc", "fze", "fzco", "ltd", "co", "pvt", "gmbh"):
            if text.endswith(suffix):
                text = text[: -len(suffix)]
        return text

    found = []
    for s in suppliers().exclude(code=exclude or ""):
        if trn and s.trn == trn:
            found.append({"id": s.code, "code": s.code, "name": s.name, "reason": "trn"})
        elif len(name) > 3 and norm(s.name) == norm(name):
            found.append({"id": s.code, "code": s.code, "name": s.name, "reason": "name"})
    return found


# ---------- mapping ----------


def mappings():
    return ItemSupplier.objects.filter(is_active=True, supplier__is_active=True).select_related(
        "item", "item__base_uom", "supplier", "currency", "supplier__currency", "created_by"
    )


def mapping_payload(m, *, can_price) -> dict:
    activity = [
        {
            "id": f"{m.pk}-c",
            "at": m.created_at,
            "by": _name(m.created_by),
            "action": "Created",
            "note": "",
        }
    ]
    if m.updated_at and (m.updated_at - m.created_at).total_seconds() > 1:
        activity.insert(
            0,
            {
                "id": f"{m.pk}-u",
                "at": m.updated_at,
                "by": _name(m.updated_by),
                "action": "Updated",
                "note": "",
            },
        )
    return {
        "id": str(m.pk),
        "version": m.version,
        "item_id": m.item.ref,
        "item_code": m.item.code,
        "item_name": m.item.name,
        "base_uom": m.item.base_uom.symbol,
        "supplier_id": m.supplier.code,
        "supplier_code": m.supplier.code,
        "supplier_name": m.supplier.name,
        "supplier_status": m.supplier.status,
        "supplier_item_code": m.supplier_item_code,
        "purchase_uom": m.purchase_uom,
        "conversion": float(m.conversion),
        "last_price": m.last_price if can_price else None,
        "currency": (m.currency or m.supplier.currency).code,
        "moq": float(m.moq or 0),
        "lead_time_days": m.lead_time_days or 0,
        "valid_till": m.valid_till,
        "preferred": m.preferred,
        "expired": bool(m.valid_till and _days(m.valid_till) < 0),
        "updated_at": m.updated_at,
        "activity": activity,
    }


def filter_mappings(q) -> list:
    rows = []
    for m in mappings():
        if not _matches(
            q.get("search"),
            m.item.code,
            m.item.name,
            m.supplier.name,
            m.supplier.code,
            m.supplier_item_code,
        ):
            continue
        if q.get("item") and m.item.ref != q["item"]:
            continue
        if q.get("supplier") and m.supplier.code != q["supplier"]:
            continue
        if q.get("currency") and (m.currency or m.supplier.currency).code != q["currency"]:
            continue
        rows.append(m)
    return rows


def mapping_counts(q) -> dict:
    rows = filter_mappings({"search": q.get("search")})
    expired = [m for m in rows if m.valid_till and _days(m.valid_till) < 0]
    mapped = set(ItemSupplier.objects.filter(is_active=True).values_list("item_id", flat=True))
    return {
        "all": len(rows),
        "preferred": sum(1 for m in rows if m.preferred),
        "expired": len(expired),
        "on_hold": sum(1 for m in rows if m.supplier.status != Status.ACTIVE),
        "unmapped": sum(1 for i in stocked_items() if i.pk not in mapped),
    }


# ---------- items for the pickers ----------


def item_rows(q) -> list[dict]:
    items = list(stocked_items().select_related("material_type", "item_type", "base_uom"))
    ids = [i.pk for i in items]
    mapped = set(ItemSupplier.objects.filter(is_active=True).values_list("item_id", flat=True))
    lots: dict = {}
    for balance in stock.balances(ids):
        lots.setdefault(balance.item_id, []).append(balance)
    locks, costs = stock.locked_by_lot(ids), stock.average_costs(ids)
    levels = {s.item_id: s for s in stock.stock_levels()}
    rows = []
    for item in items:
        category = (item.material_type or item.item_type).name
        if not _matches(q.get("search"), item.code, item.name, item.specification):
            continue
        if q.get("category") and q["category"] != category:
            continue
        if q.get("unmapped") in ("true", "1") and item.pk in mapped:
            continue
        totals = stock.summarise(lots.get(item.pk, []), costs.get(item.pk, 0), locks)
        level = levels.get(item.pk)
        rows.append(
            {
                "id": item.ref,
                "code": item.code,
                "name": item.name,
                "spec": item.specification,
                "category": category,
                "base_uom": item.base_uom.symbol,
                "on_hand": totals["on_hand"],
                "available": totals["available"],
                "on_order": stock.get_on_order(item.ref) if hasattr(stock, "get_on_order") else 0,
                "min_stock": level.reorder_level if level and level.reorder_level else 0,
            }
        )
    return rows


def lookups() -> dict:
    return {
        "currencies": [
            {"code": c.code, "rate_to_aed": float(c.rate_to_aed)}
            for c in Currency.objects.filter(is_active=True).order_by("code")
        ],
        "uoms": [u.symbol for u in UnitOfMeasure.objects.filter(is_active=True).order_by("code")],
        "categories": [
            m.name for m in MaterialType.objects.filter(is_active=True).order_by("name")
        ],
    }


def dashboard() -> dict:
    live = [s for s in suppliers() if s.status != Status.BLACKLISTED]
    expiring = []
    for s in live:
        pairs = [(d["type"], d["expiry"]) for d in s.documents if d.get("expiry")]
        if s.trade_licence_expiry:
            pairs.append(("Trade licence", s.trade_licence_expiry))
        seen = set()
        for kind, expiry in pairs:
            days = _days(expiry)
            if days <= 30 and kind not in seen:
                seen.add(kind)
                expiring.append(
                    {
                        "supplier_id": s.code,
                        "supplier": s.name,
                        "doc_type": kind,
                        "expiry": str(expiry),
                        "days": days,
                    }
                )
    expired_prices = sorted(
        (
            {
                "id": str(m.pk), "item_code": m.item.code, "item_name": m.item.name,
                "supplier_name": m.supplier.name, "valid_till": str(m.valid_till), "days": -_days(m.valid_till),  # noqa: E501
            }
            for m in mappings()
            if m.valid_till and _days(m.valid_till) < 0
        ),
        key=lambda r: -r["days"],
    )  # fmt: skip
    unmapped = item_rows({"unmapped": "true"})
    everyone = list(suppliers())
    categories = sorted({c for s in everyone for c in s.categories})
    return {
        "kpis": {
            "active_suppliers": sum(1 for s in everyone if s.status == Status.ACTIVE),
            "inactive_suppliers": sum(1 for s in everyone if s.status != Status.ACTIVE),
            "doc_alerts": sum(1 for s in live if doc_alert(s)),
            "mappings": mappings().count(),
            "expired_prices": len(expired_prices),
            "unmapped_items": len(unmapped),
        },
        "expiring_docs": sorted(expiring, key=lambda r: r["days"]),
        "expired_prices": expired_prices,
        "unmapped_items": [
            {k: r[k] for k in ("id", "code", "name", "available", "base_uom")} for r in unmapped
        ],
        "suppliers_by_category": sorted(
            (
                {"category": c, "count": sum(1 for s in live if c in s.categories)}
                for c in categories
            ),
            key=lambda r: -r["count"],
        ),
    }
