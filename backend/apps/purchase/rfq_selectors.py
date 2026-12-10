"""RFQ reads. Import these through `selectors`."""

from decimal import ROUND_HALF_UP, Decimal

from django.db.models import Prefetch
from django.utils import timezone

from .models import (
    RFQ,
    ItemSupplier,
    RFQLine,
    RFQQuoteLine,
    RFQSelection,
    RFQSupplier,
    Supplier,
)

ZERO = Decimal(0)


def rfqs():
    return RFQ.objects.select_related("created_by", "delivery_location").prefetch_related(
        Prefetch("lines", queryset=RFQLine.objects.select_related("item", "pr_line__requisition")),
        Prefetch("suppliers", queryset=RFQSupplier.objects.select_related("supplier", "currency")),
    )


def lines_of(rfq) -> list:
    """Lines still in play; a cancelled RFQ shows what it had."""
    qs = rfq.lines.select_related("item", "pr_line__requisition").order_by("id")
    return list(qs if rfq.status == RFQ.Status.CANCELLED else qs.filter(is_active=True))


def suppliers_of(rfq) -> list:
    return list(
        rfq.suppliers.filter(is_active=True)
        .select_related("supplier", "supplier__currency", "currency", "entered_by")
        .order_by("id")
    )


def line_total(qty: Decimal, price: Decimal) -> int:
    """Fils for `qty` stock units at `price` fils each."""
    return int((qty * price).quantize(Decimal(1), rounding=ROUND_HALF_UP))


def eligible(quote: RFQQuoteLine, entry: RFQSupplier, today=None) -> bool:
    """Whether this offer may be recommended or selected."""
    today = today or timezone.localdate()
    return bool(
        entry.status == RFQSupplier.Status.RECEIVED
        and entry.supplier.status != Supplier.Status.BLACKLISTED
        and quote.is_active
        and quote.can_supply
        and quote.price_aed_per_stock_uom is not None
        and (entry.valid_until is None or entry.valid_until >= today)
    )


def _recommended(offers):
    """Cheapest on-time offer; when none is on time, the earliest delivery."""
    on_time = [o for o in offers if o.late_by_days == 0]
    if on_time:
        return min(on_time, key=lambda o: (o.price_aed_per_stock_uom, o.expected_delivery, o.pk))
    if offers:
        return min(offers, key=lambda o: (o.expected_delivery, o.price_aed_per_stock_uom, o.pk))
    return None


def offers_by_line(rfq) -> dict:
    """`{rfq line id: [(quote line, supplier entry, eligible)]}`."""
    entries = {e.pk: e for e in suppliers_of(rfq)}
    result: dict = {}
    quotes = RFQQuoteLine.objects.filter(rfq_supplier_id__in=entries, is_active=True)
    for quote in quotes.order_by("rfq_supplier_id"):
        entry = entries[quote.rfq_supplier_id]
        result.setdefault(quote.rfq_line_id, []).append((quote, entry, eligible(quote, entry)))
    return result


def active_selections(rfq):
    return RFQSelection.objects.filter(rfq_line__rfq=rfq, is_active=True)


def compare_rfq(rfq) -> dict:
    """Every line against every supplier, with lowest / fastest / recommended flags."""
    offers = offers_by_line(rfq)
    entries = suppliers_of(rfq)
    chosen: dict = {}
    for s in active_selections(rfq):
        chosen.setdefault(s.rfq_line_id, []).append(
            {"rfq_supplier": s.rfq_supplier_id, "qty": s.qty, "reason": s.reason}
        )
    totals = {e.pk: {"total_aed": 0, "lines_quoted": 0} for e in entries}
    lines = []
    for line in lines_of(rfq):
        good = [q for q, _e, ok in offers.get(line.pk, []) if ok]
        low = min((q.price_aed_per_stock_uom for q in good), default=None)
        soonest = min((q.expected_delivery for q in good), default=None)
        best = _recommended(good)
        cells = []
        for quote, entry, ok in offers.get(line.pk, []):
            price = quote.price_aed_per_stock_uom
            total = line_total(line.qty, price) if quote.can_supply and price is not None else None
            if quote.can_supply and total is not None:
                totals[entry.pk]["total_aed"] += total
                totals[entry.pk]["lines_quoted"] += 1
            cells.append(
                {
                    "rfq_supplier": entry.pk,
                    "can_supply": quote.can_supply,
                    "eligible": ok,
                    "unit_price": quote.unit_price,
                    "currency": entry.currency.code if entry.currency else "",
                    "quoted_uom": quote.quoted_uom,
                    "price_aed": price,
                    "total_aed": total,
                    "lead_time_days": quote.lead_time_days,
                    "expected_delivery": quote.expected_delivery,
                    "late_by_days": quote.late_by_days,
                    "remarks": quote.remarks,
                    "lowest": ok and price == low,
                    "fastest": ok and quote.expected_delivery == soonest,
                    "recommended": bool(best and quote.pk == best.pk),
                }
            )
        lines.append(
            {
                "rfq_line": line.pk,
                "item_ref": line.item.ref,
                "sku": line.item.code,
                "name": line.item.name,
                "qty": line.qty,
                "uom": line.uom,
                "required_by": line.required_by,
                "offers": cells,
                "selections": chosen.get(line.pk, []),
            }
        )
    return {
        "suppliers": [
            {
                "rfq_supplier": e.pk,
                "name": e.supplier.name,
                "status": e.status,
                "supplier_status": e.supplier.status,
                "currency": e.currency.code if e.currency else e.supplier.currency.code,
                **totals[e.pk],
            }
            for e in entries
        ],
        "lines": lines,
    }


def get_selected_lines_for_po(rfq) -> list[dict]:
    """Winning quantities of an evaluated RFQ, grouped by supplier (for purchase orders)."""
    if rfq.status != RFQ.Status.EVALUATED:
        return []
    groups: dict = {}
    selections = (
        active_selections(rfq)
        .select_related(
            "rfq_line__item",
            "rfq_line__pr_line__requisition",
            "rfq_supplier__supplier",
            "rfq_supplier__currency",
        )
        .order_by("rfq_supplier_id", "rfq_line_id")
    )
    for s in selections:
        entry, line = s.rfq_supplier, s.rfq_line
        quote = RFQQuoteLine.objects.get(rfq_supplier=entry, rfq_line=line)
        group = groups.setdefault(
            entry.pk,
            {
                "supplier_code": entry.supplier.code,
                "supplier_name": entry.supplier.name,
                "currency": entry.currency.code,
                "fx_rate_to_aed": entry.fx_rate_to_aed,
                "payment_terms": entry.payment_terms,
                "delivery_terms": entry.delivery_terms,
                "quote_ref": entry.quote_ref,
                "lines": [],
            },
        )
        group["lines"].append(
            {
                "rfq_line": line.pk,
                "pr_line_ref": f"{line.pr_line.requisition.number}/{line.pr_line_id}",
                "item_ref": line.item.ref,
                "sku": line.item.code,
                "qty": s.qty,
                "uom": line.uom,
                "unit_price": quote.unit_price,
                "quoted_uom": quote.quoted_uom,
                "conversion": quote.conversion,
                "price_aed": quote.price_aed_per_stock_uom,
                "total_aed": line_total(s.qty, quote.price_aed_per_stock_uom),
                "expected_delivery": quote.expected_delivery,
                "required_by": line.required_by,
            }
        )
    return list(groups.values())


def suggest_suppliers(item_ids) -> list[dict]:
    """Suppliers mapped to any of these items: preferred first, never blacklisted."""
    mappings = (
        ItemSupplier.objects.filter(item_id__in=list(item_ids), is_active=True)
        .exclude(supplier__status=Supplier.Status.BLACKLISTED)
        .select_related("supplier", "supplier__currency", "item")
    )
    found: dict = {}
    for m in mappings:
        s = m.supplier
        row = found.setdefault(
            s.pk,
            {
                "id": s.pk,
                "code": s.code,
                "name": s.name,
                "country": s.country,
                "email": s.email,
                "currency": s.currency.code,
                "lead_time_days": s.lead_time_days,
                "status": s.status,
                "on_hold": s.status == Supplier.Status.ON_HOLD,
                "preferred": False,
                "items": [],
            },
        )
        row["preferred"] = row["preferred"] or m.preferred
        row["items"].append(m.item.code)
    return sorted(
        found.values(),
        key=lambda r: (not r["preferred"], r["on_hold"], -len(r["items"]), r["name"]),
    )
