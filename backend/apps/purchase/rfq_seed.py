"""Demo suppliers, item mappings and RFQs. Sends no email; safe to run again."""

from datetime import timedelta
from decimal import Decimal

from django.utils import timezone

from apps.catalog.models import MaterialType
from apps.core.models import Currency
from apps.inventory import selectors as stock

from . import rfq_services, services
from .models import RFQ, ItemSupplier, PurchaseRequisitionLine, RFQSupplier, Supplier

PVC = "RM-PVC-CMP"

# code, name, country, city, currency, terms, lead days, status
SUPPLIERS = [
    ("SUP-0001", "Al Noor Wire Industries LLC", "United Arab Emirates", "Sharjah", "AED", "Net 60", 5, "ACTIVE"),  # noqa: E501
    ("SUP-0002", "Ningbo Polymer Compounds", "China", "Ningbo", "USD", "Advance", 30, "ACTIVE"),
    ("SUP-0003", "Malabar Polymers Pvt Ltd", "India", "Kochi", "AED", "LC at sight", 12, "ACTIVE"),
    ("SUP-0004", "Falcon Fasteners LLC", "United Arab Emirates", "Ajman", "AED", "Net 30", 3, "ON_HOLD"),  # noqa: E501
    ("SUP-0005", "Sahara Scrap & Metals LLC", "United Arab Emirates", "Sharjah", "AED", "Advance", 2, "BLACKLISTED"),  # noqa: E501
    ("SUP-0006", "Gulf Galvanizing Supplies FZE", "United Arab Emirates", "Jebel Ali", "AED", "Net 30", 5, "ACTIVE"),  # noqa: E501
]  # fmt: skip

# item code -> (supplier code, preferred, price per base unit in minor units)
MAPPINGS = {
    PVC: [("SUP-0001", True, 520), ("SUP-0002", False, 125), ("SUP-0003", False, 490)],
    "RM-COIL-CR12": [("SUP-0006", True, None), ("SUP-0005", False, None)],
    "CNS-STRETCH": [("SUP-0004", True, None), ("SUP-0006", False, None)],
}


# code -> (type, material types, trn, contact, bank iban, licence expiry in days, documents)
DETAIL = {
    "SUP-0001": ("Manufacturer", ["Galvanized Steel (GI)", "Mild Steel"], "100200300400001", "Omar Haddad", "AE070331234567890123456", 400, [("ISO 9001", 200)]),  # noqa: E501
    "SUP-0002": ("Manufacturer", ["PVC-coated Steel", "Polypropylene"], "", "Li Wei", "", 300, [("ISO 9001", 20)]),  # noqa: E501
    "SUP-0003": ("Trader", ["PVC-coated Steel", "HDPE"], "", "Anil Nair", "", 25, [("Mill certificate", -10)]),  # noqa: E501
    "SUP-0004": ("Distributor", ["Mild Steel"], "100200300400004", "Omar Haddad", "", 500, []),
    "SUP-0005": ("Trader", ["Mild Steel"], "100200300400005", "Sami Khan", "", -30, []),
    "SUP-0006": ("Manufacturer", ["Galvanized Steel (GI)"], "100200300400006", "Rashid Al Ali", "", 700, [("ISO 14001", 90)]),  # noqa: E501
}  # fmt: skip


def _fill(supplier):
    """Details the first seed lacked, for suppliers already in the database."""
    kind, categories, trn, contact, iban, licence, docs = DETAIL.get(
        supplier.code, DETAIL["SUP-0001"]
    )
    today = timezone.localdate()
    if supplier.country == "UAE":
        supplier.country = "United Arab Emirates"
    if not supplier.categories:
        known = set(MaterialType.objects.values_list("name", flat=True))
        supplier.categories = [c for c in categories if c in known] or categories[:1]
        supplier.type = kind
        supplier.trn = supplier.trn or trn
        supplier.address = supplier.address or f"{supplier.city} industrial area"
        supplier.trade_licence_no = supplier.trade_licence_no or f"TL-{supplier.code[-4:]}"
        supplier.trade_licence_expiry = today + timedelta(days=licence)
        supplier.contacts = [
            {
                "id": "c1",
                "name": contact,
                "role": "Sales",
                "email": supplier.email,
                "phone": "+971 4 000 0001",
                "primary": True,
            }
        ]
        supplier.documents = [
            {
                "id": f"d{i + 1}",
                "type": t,
                "number": f"{t[:3].upper()}-{i + 1}",
                "expiry": (today + timedelta(days=d)).isoformat(),
                "file_name": "",
            }
            for i, (t, d) in enumerate(docs)
        ]
        supplier.bank_iban = iban
        supplier.bank_name = "Emirates NBD" if iban else ""
        supplier.bank_account_name = supplier.name if iban else ""
    if supplier.status != "ACTIVE" and not supplier.status_reason:
        supplier.status_reason = (
            "Quality issues" if supplier.status == "BLACKLISTED" else "Under review"
        )
    supplier.save()


def _suppliers() -> dict:
    result = {}
    for code, name, country, city, currency, terms, lead, status in SUPPLIERS:
        supplier, _ = Supplier.objects.get_or_create(
            code=code,
            defaults={
                "name": name,
                "country": country,
                "city": city,
                "email": f"sales@{code.lower()}.example",
                "currency": Currency.objects.get(code=currency),
                "payment_terms": terms,
                "lead_time_days": lead,
                "status": status,
            },
        )
        _fill(supplier)
        result[code] = supplier
    return result


def _mappings(suppliers, items):
    for sku, rows in MAPPINGS.items():
        ref = items.get(sku)
        if ref is None:
            continue
        item = stock.get_item(ref)
        for code, preferred, price in rows:
            ItemSupplier.objects.get_or_create(
                item=item,
                supplier=suppliers[code],
                defaults={
                    "preferred": preferred,
                    "purchase_uom": item.base_uom.symbol,
                    "last_price": price,
                    "currency": suppliers[code].currency,
                    "valid_till": timezone.localdate()
                    + timedelta(days=-5 if code == "SUP-0003" else 120),
                },
            )


def _approved_line(ref, qty, required_by, purpose):
    """A requisition line ready for an RFQ; reuses the Stage 3 PVC requisition when free."""
    line = (
        PurchaseRequisitionLine.objects.filter(
            item=stock.get_item(ref),
            qty=Decimal(qty),
            is_active=True,
            requisition__status__in=["SUBMITTED", "APPROVED"],
        )
        .exclude(rfq_lines__is_active=True)
        .first()
    )
    if line is None:
        pr = services.create_pr(
            [{"item_ref": ref, "qty": Decimal(qty), "est_rate": 300}],
            purpose=purpose,
            department="Production",
        )
        line = pr.lines.get()
    pr = line.requisition
    pr.status, pr.approved_at = "APPROVED", timezone.now()
    pr.submitted_at = pr.submitted_at or timezone.now()
    line.required_by = required_by
    line.save()
    pr.required_by = required_by
    pr.save()
    return line


def _rfq(line, title, codes, suppliers, reply_by):
    rfq = rfq_services.create_rfq([line.pk], title=title, reply_by=reply_by)
    entries = {
        code: RFQSupplier.objects.create(
            rfq=rfq, supplier=suppliers[code], status="SENT", sent_at=timezone.now()
        )
        for code in codes
    }
    rfq.status = "SENT"
    rfq.save()
    return rfq, entries


def _quote(rfq, entry, *, currency, price, quote_date, valid_until):
    """Price per tonne in whole currency units, quoted per tonne."""
    rfq.refresh_from_db()
    rfq_services.record_quote(
        rfq.number,
        entry.pk,
        {
            "currency": currency,
            "quote_ref": f"Q-{entry.supplier.code}",
            "quote_date": quote_date,
            "valid_until": valid_until,
        },
        [{"rfq_line": rfq.lines.get().pk, "unit_price": price * 100, "quoted_uom": "t"}],
        version=rfq.version,
        attachment={"name": f"{entry.supplier.code}-quote.pdf", "content": b"%PDF-1.4 demo"},
    )


def run() -> int:
    if Currency.objects.filter(code__in=["AED", "USD"]).count() < 2:
        return 0  # the core seed loads the currencies first
    suppliers = _suppliers()
    items = {x["sku"]: x["item_ref"] for x in _item_options()}
    _mappings(suppliers, items)
    if RFQ.objects.exists() or PVC not in items:
        return 0
    today = timezone.localdate()
    later = today + timedelta(days=30)

    # 1.5 t of PVC, needed in 11 days: A on time, B 19 days late, C 1 day late.
    line = _approved_line(items[PVC], "1500", today + timedelta(days=11), "PVC for fence order")
    rfq, entries = _rfq(
        line,
        "PVC compound 1.5 t",
        ["SUP-0001", "SUP-0002", "SUP-0003"],
        suppliers,
        today + timedelta(days=2),
    )
    for code, currency, price in (
        ("SUP-0001", "AED", 5200),
        ("SUP-0002", "USD", 1250),
        ("SUP-0003", "AED", 4900),
    ):
        _quote(
            rfq, entries[code], currency=currency, price=price, quote_date=today, valid_until=later
        )

    # One silent supplier and one lapsed quote.
    line = _approved_line(items[PVC], "800", today + timedelta(days=20), "PVC buffer stock")
    rfq, entries = _rfq(
        line, "PVC buffer stock", ["SUP-0001", "SUP-0003"], suppliers, today - timedelta(days=2)
    )
    _quote(
        rfq,
        entries["SUP-0001"],
        currency="AED",
        price=5300,
        quote_date=today - timedelta(days=15),
        valid_until=today - timedelta(days=1),
    )
    rfq.refresh_from_db()
    rfq_services.mark_no_response(rfq.number, entries["SUP-0003"].pk, version=rfq.version)
    return 2


def _item_options():
    from .selectors import item_options

    return item_options()
