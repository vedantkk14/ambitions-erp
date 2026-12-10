"""Client enquiry writes. Every change goes through here so the rules hold server-side."""

from decimal import ROUND_HALF_UP, Decimal

from django.db import transaction
from django.db.models.functions import Upper
from django.utils import timezone
from django.utils.text import slugify

from apps.accounts.selectors import salespeople
from apps.core.exceptions import DomainError
from apps.core.models import Country

from . import enquiry_rules as rules
from . import rules as sales_rules
from .models import (
    Customer,
    CustomerContact,
    DocumentSequence,
    Enquiry,
    EnquirySource,
    EnquiryStatus,
    Quotation,
)

FIRST_NUMBER = 1000


def _error(message, code="invalid", status=400, details=None):
    return DomainError(message, code=code, status_code=status, details=details)


def _allow(actor, permission):
    action = {"create": "add", "edit": "change", "approve": "delete"}[permission]
    if f"sales.enquiry.{action}" not in actor.permissions:
        raise _error("Your role can't do this.", code="forbidden", status=403)


def dial_countries():
    return list(Country.objects.filter(is_active=True).exclude(dial_code=""))


def default_country():
    return Country.objects.filter(is_default=True).first() or next(iter(dial_countries()), None)


def read_mobile(raw, country=None):
    """(country, national) or a validation error on the `mobile` field."""
    try:
        return rules.normalize_mobile(raw, country or default_country(), dial_countries())
    except rules.MobileError as exc:
        raise _error(str(exc), code="validation_error", details={"mobile": [str(exc)]}) from None


def duplicates(country, national, exclude_pk=None):
    found = Enquiry.objects.filter(mobile_country=country, mobile=national).select_related("status")
    if exclude_pk:
        found = found.exclude(pk=exclude_pk)
    return list(found.order_by("-created_at")[:5])


def _next_number() -> str:
    row, _ = DocumentSequence.objects.select_for_update().get_or_create(
        key="EN", defaults={"last": FIRST_NUMBER}
    )
    row.last += 1
    row.save(update_fields=["last"])
    return f"EN-{row.last}"


def _clean(data: dict, *, current=None) -> dict:
    country, national = read_mobile(data["mobile"], data.get("mobile_country"))
    follow_up = data.get("follow_up_at")
    unchanged = current is not None and follow_up == current.follow_up_at
    if follow_up and not unchanged and follow_up <= timezone.now():
        raise _error(
            "Pick a follow-up time in the future.",
            code="validation_error",
            details={"followUpAt": ["Pick a time in the future."]},
        )
    return {
        "name": data["name"].strip(),
        "mobile_country": country,
        "mobile": national,
        "email": (data.get("email") or "").strip().lower(),
        "source": data["source"],
        "requirements": (data.get("requirements") or "").strip(),
        "follow_up_at": follow_up,
    }


def _duplicate_error(found):
    return _error(
        "This number already belongs to another enquiry.",
        code="duplicate_mobile",
        status=409,
        details={
            "duplicates": [
                {"id": e.pk, "number": e.number, "name": e.name, "status": e.status.name}
                for e in found
            ]
        },
    )


def get_enquiry(pk, *, lock=False) -> Enquiry:
    qs = Enquiry.objects.select_for_update(of=("self",)) if lock else Enquiry.objects
    row = qs.select_related("status", "source", "mobile_country", "customer").filter(pk=pk).first()
    if row is None:
        raise _error("This enquiry doesn't exist.", code="not_found", status=404)
    return row


@transaction.atomic
def create_enquiry(data: dict, *, actor, confirm_duplicate=False) -> Enquiry:
    _allow(actor, "create")
    fields = _clean(data)
    found = duplicates(fields["mobile_country"], fields["mobile"])
    if found and not confirm_duplicate:
        raise _duplicate_error(found)
    status = EnquiryStatus.objects.filter(is_default=True, is_active=True).first()
    if status is None:
        raise _error(
            "Set a default enquiry status under Master Data first.", code="no_default_status"
        )
    return Enquiry.objects.create(
        number=_next_number(), status=status, created_by=actor.id, **fields
    )


@transaction.atomic
def update_enquiry(pk, data: dict, *, actor, version=None, confirm_duplicate=False) -> Enquiry:
    _allow(actor, "edit")
    if version is None:
        raise _error(
            "version is required.",
            code="validation_error",
            status=400,
            details={"version": ["This field is required."]},
        )
    row = get_enquiry(pk, lock=True)
    if version is not None and row.version != version:
        raise _error(
            "This enquiry was changed by someone else. Reload to get the latest version.",
            code="version_conflict",
            status=409,
        )
    fields = _clean(data, current=row)
    moved = (fields["mobile_country"].pk, fields["mobile"]) != (row.mobile_country_id, row.mobile)
    found = (
        duplicates(fields["mobile_country"], fields["mobile"], exclude_pk=row.pk) if moved else []
    )
    if found and not confirm_duplicate:
        raise _duplicate_error(found)
    for key, value in fields.items():
        setattr(row, key, value)
    row.version += 1
    row.last_activity_at = timezone.now()
    row.save()
    return row


def _move(row, status):
    """Change status and keep follow-up and closed time consistent with its stage."""
    closed = status.stage in {EnquiryStatus.Stage.WON, EnquiryStatus.Stage.LOST}
    row.status = status
    if closed:
        row.follow_up_at = None
    row.closed_at = (row.closed_at or timezone.now()) if closed else None
    row.version += 1
    row.last_activity_at = timezone.now()
    row.save()


@transaction.atomic
def set_status(pk, status_id, *, actor) -> Enquiry:
    _allow(actor, "edit")
    row = get_enquiry(pk, lock=True)
    status = EnquiryStatus.objects.filter(pk=status_id, is_active=True).first()
    if status is None:
        raise _error(
            "Choose an active status.",
            code="validation_error",
            details={"statusId": ["Not available."]},
        )
    _move(row, status)
    return row


@transaction.atomic
def assign(pk, user_id, *, actor) -> Enquiry:
    _allow(actor, "edit")
    if user_id and (not str(user_id).isdigit() or not salespeople().filter(pk=user_id).exists()):
        raise _error(
            "Choose a salesperson.", code="validation_error", details={"userId": ["Unknown."]}
        )
    row = get_enquiry(pk, lock=True)
    row.assigned_to = user_id or ""
    row.version += 1
    row.last_activity_at = timezone.now()
    row.save()
    return row


@transaction.atomic
def delete_enquiry(pk, *, actor) -> None:
    _allow(actor, "approve")
    row = get_enquiry(pk, lock=True)
    linked = Quotation.objects.annotate(ref=Upper("enquiry_ref")).filter(ref=row.number)
    if linked.exists() or row.quotations.exists():
        raise _error(
            f"{row.number} is linked to a quotation. Mark it Lost instead of deleting.",
            code="in_use",
            status=409,
        )
    row.delete()


def proposed_values(numbers) -> dict[str, int]:
    """AED minor units of the live quotations whose enquiry ref is the enquiry number."""
    quotes = (
        Quotation.objects.annotate(ref=Upper("enquiry_ref"))
        .filter(ref__in=list(numbers), superseded_by__isnull=True)
        .exclude(status__in=["lost", "expired"])
        .prefetch_related("lines")
    )
    totals: dict[str, int] = {}
    for q in quotes:
        total = sales_rules.totals(q.lines.all())["total"]
        converted = (Decimal(total) * q.exchange_rate).quantize(
            Decimal("1"), rounding=ROUND_HALF_UP
        )
        totals[q.ref] = totals.get(q.ref, 0) + int(converted)
    return totals


def import_rows(rows: list[dict], *, actor) -> dict:
    """Create one enquiry per row; rows that can't be saved are reported, not fatal."""
    _allow(actor, "create")
    sources = list(EnquirySource.objects.filter(is_active=True))
    fallback = next((s for s in sources if s.is_default), None) or (sources[0] if sources else None)
    created, skipped, seen = 0, [], set()
    for position, row in enumerate(rows, start=2):  # row 1 is the header
        name = (row.get("name") or "").strip()
        label = (row.get("source") or "").strip().lower()
        source = (
            next((s for s in sources if label in {s.name.lower(), s.code.lower()}), None)
            if label
            else fallback
        )
        try:
            if not name:
                raise _error("Name is missing.")
            if source is None:
                raise _error(f'Source "{row.get("source")}" is not in the Enquiry Sources master.')
            country, national = read_mobile(str(row.get("mobile") or ""))
            if (country.pk, national) in seen or duplicates(country, national):
                raise _error("This number already belongs to an enquiry.")
            seen.add((country.pk, national))
            with transaction.atomic():
                create_enquiry(
                    {
                        "name": name,
                        "mobile": str(row.get("mobile")),
                        "email": row.get("email") or "",
                        "source": source,
                        "requirements": str(row.get("requirements") or "")[:500],
                    },
                    actor=actor,
                )
            created += 1
        except DomainError as exc:
            skipped.append({"row": position, "name": name, "reason": exc.message})
    return {"created": created, "skipped": skipped}


@transaction.atomic
def convert_to_customer(pk, *, actor) -> tuple[Enquiry, Customer]:
    """Turn the client of an enquiry into a customer with one contact. Idempotent."""
    _allow(actor, "create")
    row = get_enquiry(pk, lock=True)
    if row.customer_id:
        return row, row.customer
    clash = Customer.objects.filter(name__iexact=row.name).first()
    if clash:
        raise _error(
            f'A customer named "{clash.name}" already exists. '
            "Rename this enquiry or use that customer.",
            code="customer_exists",
            status=409,
            details={"customerId": clash.code},
        )
    base = f"c-{slugify(row.name)[:40] or 'enquiry'}"
    code, n = base, 1
    while Customer.objects.filter(code=code).exists():
        n += 1
        code = f"{base}-{n}"
    customer = Customer.objects.create(code=code, name=row.name, country=row.mobile_country.name)
    CustomerContact.objects.create(
        customer=customer,
        name=row.name,
        email=row.email,
        phone=rules.display(row.mobile_country, row.mobile),
    )
    row.customer = customer
    row.version += 1
    row.last_activity_at = timezone.now()
    row.save()
    return row, customer


# Statuses a quotation may move an enquiry forward through, in order. Matched by code.
PIPELINE = ["NEW", "CONTACTED", "SITE_VISIT", "ESTIMATION", "QUOTE_SENT", "NEGOTIATION"]
_LIVE = ["draft", "pending_approval", "approved", "sent", "won"]


def quotation_event(enquiry, event: str, *, customer=None) -> None:
    """Keep an enquiry in step with its quotations. Never moves it backwards.

    drafted -> Under Estimation; sent -> Quotation Sent; won -> Won;
    lost -> Lost, but only when no other live quotation remains for the enquiry.
    """
    row = get_enquiry(enquiry.pk, lock=True)
    stage = row.status.stage
    if event == "drafted" and customer is not None and row.customer_id is None:
        row.customer = customer
        row.save(update_fields=["customer", "updated_at"])
    target = None
    if event in {"drafted", "sent"}:
        code = "ESTIMATION" if event == "drafted" else "QUOTE_SENT"
        current = row.status.code
        if (
            stage == "open"
            and current in PIPELINE
            and PIPELINE.index(current) < PIPELINE.index(code)
        ):
            target = EnquiryStatus.objects.filter(code=code, is_active=True).first()
    elif event == "won" and stage != "won":
        target = (
            EnquiryStatus.objects.filter(stage="won", is_active=True).order_by("sort_order").first()
        )
    elif event == "lost" and stage in {"open", "on_hold"}:
        live = Quotation.objects.filter(
            enquiry=row, superseded_by__isnull=True, status__in=_LIVE
        ).exists()
        if not live:
            target = (
                EnquiryStatus.objects.filter(stage="lost", is_active=True)
                .order_by("sort_order")
                .first()
            )
    if target is not None:
        _move(row, target)


def seed_demo_enquiries(*, user) -> int:
    """Create a handful of labelled demo enquiries once; idempotent across reruns."""
    from apps.accounts.selectors import permission_codes

    from .rules import Actor

    actor = Actor(str(user.pk), user.full_name or user.email, frozenset(permission_codes(user)))
    sources = {row.code: row for row in EnquirySource.objects.all()}
    statuses = {row.code: row for row in EnquiryStatus.objects.all()}
    plan = [
        (
            "Khalid Al Marzouqi",
            "050 900 1001",
            "WEBSITE",
            "NEW",
            "Chain-link fencing for a warehouse yard.",
        ),
        (
            "Fatima Al Suwaidi",
            "050 900 1002",
            "REFERRAL",
            "CONTACTED",
            "Welded mesh panels, 500 sqm.",
        ),
        (
            "Omar Haddad",
            "050 900 1003",
            "GOOGLE_ADS",
            "SITE_VISIT",
            "Palisade fencing, site survey needed.",
        ),
        (
            "Mariam Yousef",
            "050 900 1004",
            "INSTAGRAM",
            "QUOTE_SENT",
            "Gabion boxes for a landscaping project.",
        ),
        ("Ahmed Rashid", "050 900 1005", "WALK_IN", "WON", "Chain-link fencing, repeat customer."),
        (
            "Sara Abdullah",
            "050 900 1006",
            "COLD_CALL",
            "LOST",
            "Welded mesh, went with another supplier.",
        ),
    ]
    created = 0
    for name, mobile, source_code, status_code, requirements in plan:
        tag = f"[DEMO] {requirements}"
        if Enquiry.objects.filter(requirements=tag).exists():
            continue
        source = sources.get(source_code)
        if source is None:
            continue
        row = create_enquiry(
            {"name": name, "mobile": mobile, "source": source, "requirements": tag},
            actor=actor,
        )
        created += 1
        target = statuses.get(status_code)
        if target is not None and target.pk != row.status_id:
            set_status(row.pk, target.pk, actor=actor)
    return created
