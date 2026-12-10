"""Public write API of this module.

Other apps may ONLY call functions from here, never write to this app's tables directly.
Generic master operations live in core.services.
"""

from django.db import transaction

from apps.core.services import seed_lookups

from .models import (
    Customer,
    CustomerContact,
    EnquirySector,
    EnquirySource,
    EnquiryStatus,
    JobType,
    ScopeOfWork,
)


def _t(code, name, **extra):
    return {"code": code, "name": name, **extra}


_S = EnquiryStatus.Stage
ENQUIRY_STATUSES = [
    _t("NEW", "New", color="#3B82F6", stage=_S.OPEN, is_default=True),
    _t("CONTACTED", "Contacted", color="#06B6D4", stage=_S.OPEN),
    _t("SITE_VISIT", "Site Visit", color="#8B5CF6", stage=_S.OPEN),
    _t("ESTIMATION", "Under Estimation", color="#F59E0B", stage=_S.OPEN),
    _t("QUOTE_SENT", "Quotation Sent", color="#6366F1", stage=_S.OPEN),
    _t("NEGOTIATION", "Negotiation", color="#EC4899", stage=_S.OPEN),
    _t("ON_HOLD", "On Hold", color="#6B7280", stage=_S.ON_HOLD),
    _t("WON", "Won", color="#16A34A", stage=_S.WON, is_system=True),
    _t("LOST", "Lost", color="#DC2626", stage=_S.LOST, is_system=True),
]
SOURCES = [
    _t(c, n)
    for c, n in [
        ("WEBSITE", "Website"),
        ("REFERRAL", "Referral"),
        ("INSTAGRAM", "Instagram"),
        ("FACEBOOK", "Facebook"),
        ("GOOGLE_ADS", "Google Ads"),
        ("WALK_IN", "Walk-in"),
        ("COLD_CALL", "Cold call"),
        ("EVENT", "Event"),
        ("OTHER", "Other"),
    ]
]
SOURCES[0]["is_default"] = True
SECTORS = [
    _t(c, n)
    for c, n in [
        ("GOVERNMENT", "Government"),
        ("UTILITIES", "Utilities"),
        ("OIL_GAS", "Oil & Gas"),
        ("INFRASTRUCTURE", "Infrastructure"),
        ("RAILWAYS", "Railways"),
        ("REAL_ESTATE", "Real Estate"),
        ("INDUSTRIAL", "Industrial"),
        ("RESIDENTIAL", "Residential"),
        ("AGRICULTURE", "Agriculture"),
    ]
]
SECTORS[0]["is_default"] = True
SCOPES = [
    _t("SUPPLY", "Supply Only", includes_supply=True),
    _t("SUPPLY_DELIVERY", "Supply & Delivery", includes_supply=True, includes_delivery=True),
    _t(
        "SUPPLY_INSTALL",
        "Supply & Installation",
        includes_supply=True,
        includes_delivery=True,
        includes_installation=True,
        is_default=True,
    ),
    _t("INSTALL_ONLY", "Installation Only", includes_supply=False, includes_installation=True),
    _t("MAINTENANCE", "Repair / Maintenance", includes_supply=False, includes_installation=True),
]
JOB_TYPES = [
    _t(c, n)
    for c, n in [
        ("CHAIN_LINK", "Chain Link"),
        ("WELDED_MESH", "Welded Mesh"),
        ("PALISADE", "Palisade"),
        ("HIGH_SECURITY", "High-Security"),
        ("TEMPORARY", "Temporary Fencing"),
        ("GATES", "Gates"),
        ("GABIONS", "Gabions"),
        ("GUARD_RAILS", "Guard Rails"),
        ("GEOSYNTHETICS", "Geosynthetics"),
    ]
]
JOB_TYPES[0]["is_default"] = True


@transaction.atomic
def seed_masters() -> dict[str, int]:
    return {
        "customers": seed_customers(),
        "enquiry statuses": seed_lookups(EnquiryStatus, ENQUIRY_STATUSES),
        "enquiry sources": seed_lookups(EnquirySource, SOURCES),
        "enquiry sectors": seed_lookups(EnquirySector, SECTORS),
        "scopes of work": seed_lookups(ScopeOfWork, SCOPES),
        "job types": seed_lookups(JobType, JOB_TYPES),
    }


# code, name, country, city, trn, payment terms, status, contact (name, email, phone)
CUSTOMERS = [
    (
        "c-naboodah",
        "Al Naboodah Group Enterprises",
        "UAE",
        "Dubai",
        "100234567800003",
        "30 days from invoice",
        "active",
        ("Rashid Al Mansoori", "rashid@example.ae", "+971 50 123 4567"),
    ),
    (
        "c-asgc",
        "ASGC Construction",
        "UAE",
        "Dubai",
        "100345678900003",
        "50% advance, balance before delivery",
        "active",
        ("Imran Siddiqui", "imran@example.ae", "+971 52 222 3344"),
    ),
    (
        "c-dm",
        "Dubai Municipality - Projects Department",
        "UAE",
        "Dubai",
        "100456789000003",
        "60 days from invoice",
        "active",
        ("Eng. Mariam Al Falasi", "mariam@example.ae", "+971 4 221 5555"),
    ),
    (
        "c-khansaheb",
        "Khansaheb Civil Engineering",
        "UAE",
        "Dubai",
        "100567890100003",
        "30 days from invoice",
        "active",
        ("George Mathew", "george@example.ae", "+971 50 909 1122"),
    ),
    (
        "c-alec",
        "ALEC Engineering & Contracting",
        "UAE",
        "Dubai",
        "100678901200003",
        "45 days from invoice",
        "active",
        ("Sophie Turner", "sophie@example.ae", "+971 56 300 4500"),
    ),
    (
        "c-ghantoot",
        "Ghantoot Gulf Contracting",
        "UAE",
        "Abu Dhabi",
        "100789012300003",
        "30 days from invoice",
        "active",
        ("Khalid Al Hammadi", "khalid@example.ae", "+971 2 555 7788"),
    ),
    (
        "c-nesma",
        "Nesma & Partners Contracting",
        "KSA",
        "Riyadh",
        "300123456700003",
        "Letter of credit at sight",
        "active",
        ("Abdullah Al Qahtani", "abdullah@example.sa", "+966 11 456 7890"),
    ),
    (
        "c-desertline",
        "Desert Line Projects",
        "KSA",
        "Jeddah",
        "300234567800003",
        "30 days from invoice",
        "on_hold",
        ("Faris Al Harbi", "faris@example.sa", "+966 12 345 6789"),
    ),
    (
        "c-bawani",
        "Al Bawani Contracting",
        "KSA",
        "Tabuk",
        "",
        "50% advance, 50% on delivery",
        "active",
        ("Yousef Al Shehri", "yousef@example.sa", "+966 14 222 1100"),
    ),
    (
        "c-galfar",
        "Galfar Engineering & Contracting",
        "Oman",
        "Muscat",
        "OM1100012345",
        "60 days from invoice",
        "active",
        ("Salim Al Busaidi", "salim@example.om", "+968 24 123 456"),
    ),
    (
        "c-muscatfencing",
        "Muscat Fencing Trading LLC",
        "Oman",
        "Muscat",
        "OM1100067890",
        "Cash in advance",
        "blocked",
        ("Hamed Al Rawahi", "hamed@example.om", "+968 24 654 321"),
    ),
    (
        "c-gulfperimeter",
        "Gulf Perimeter Solutions LLC",
        "UAE",
        "Sharjah",
        "",
        "30 days from invoice",
        "active",
        ("Anil Kumar", "anil@example.ae", "+971 6 555 0101"),
    ),
]


@transaction.atomic
def seed_customers() -> int:
    created = 0
    for code, name, country, city, trn, terms, state, (person, email, phone) in CUSTOMERS:
        customer, made = Customer.objects.get_or_create(
            code=code,
            defaults={
                "name": name,
                "country": country,
                "city": city,
                "trn": trn,
                "payment_terms": terms,
                "status": state,
            },
        )
        if made:
            created += 1
            CustomerContact.objects.create(customer=customer, name=person, email=email, phone=phone)
    return created


@transaction.atomic
def seed_demo_quotations(*, user=None) -> int:
    """Create labelled demo documents once; never overwrite existing records or users."""
    from datetime import timedelta
    from decimal import Decimal

    from django.utils import timezone

    from apps.accounts.selectors import permission_codes, salespeople
    from apps.catalog.selectors import list_items
    from apps.core.models import Country, Location, StateCounty
    from apps.core.selectors import list_lookups

    from .models import Quotation, QuotationActivity
    from .quotation_services import save_quotation
    from .rules import Actor

    user = user or salespeople().first()
    if user is None:
        raise ValueError("Create a quotation-enabled user before seeding demo documents.")
    actor = Actor(str(user.pk), user.full_name or user.email, frozenset(permission_codes(user)))
    products = list(list_items(is_active=True, can_sell=True).order_by("code"))
    clients = list(Customer.objects.filter(status="active").order_by("code"))
    if not products or not clients:
        raise ValueError("Seed catalog and sales masters before demo documents.")
    country = list_lookups(Country).filter(code="AE").first()
    state = list_lookups(StateCounty).filter(country=country).first() if country else None
    location = list_lookups(Location, is_active=True).first()
    today = timezone.localdate()
    created = 0
    for index, status in enumerate(
        ["draft", "draft", "pending_approval", "approved", "sent", "won", "lost", "expired"]
    ):
        ref = f"DEMO-QT-{index + 1:03d}"
        if Quotation.objects.filter(enquiry_ref=ref).exists():
            continue
        item, customer = products[index % len(products)], clients[index % len(clients)]
        date = today - timedelta(days=45 if status == "expired" else index * 2)
        data = {
            "customer": customer,
            "contact_id": None,
            "salesperson_id": str(user.pk),
            "project_name": f"Demo — {item.name}",
            "enquiry_ref": ref,
            "date": date,
            "valid_until": date + timedelta(days=30),
            "currency": "AED",
            "exchange_rate": Decimal("1"),
            "price_basis": "Delivered",
            "site_country": country,
            "site_state": state,
            "issuing_location": location,
            "site_location": "Dubai",
            "payment_terms": "30 days from invoice",
            "delivery_period": "2–3 weeks",
            "notes": "Dummy data for development and training.",
            "sector": EnquirySector.objects.first(),
            "job_type": JobType.objects.first(),
            "scope_of_work": ScopeOfWork.objects.first(),
            "lines": [
                {
                    "itemId": item.ref,
                    "description": item.name,
                    "specification": item.specification,
                    "uom": item.sales_uom.symbol,
                    "uomId": item.sales_uom_id,
                    "qty": Decimal(10 + index * 5),
                    "unitPrice": item.unit_price,
                    "unitCost": item.unit_cost,
                    "discountPct": Decimal("20" if status == "pending_approval" else "0"),
                    "vatPct": Decimal("5"),
                }
            ],
        }
        quote = save_quotation(data, actor=actor)
        # Seed only the newly created row, without running global expiry or changing user data.
        quote.status = status
        if status == "lost":
            quote.lost_reason = "Timeline"
            quote.lost_note = "Demo customer selected an earlier delivery date."
        quote.version += 1
        quote.save()
        QuotationActivity.objects.create(
            quotation=quote,
            user_name=actor.name,
            action="Demo scenario prepared",
            note=f"Sample {status.replace('_', ' ')} quotation.",
        )
        created += 1
    return created
