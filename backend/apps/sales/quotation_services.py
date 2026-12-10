"""Quotation writes. Every state change goes through here so the rules hold server-side."""

from datetime import timedelta
from decimal import Decimal

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import NotFound

from apps.catalog.selectors import items_by_ref, uoms_by_id
from apps.core.exceptions import DomainError
from apps.core.selectors import currency_rates

from . import enquiry_services, rules, selectors
from .models import (
    CustomerContact,
    DocumentSequence,
    Enquiry,
    Quotation,
    QuotationActivity,
    QuotationLine,
)


def _today():
    return timezone.localdate()


def _error(message, code="invalid", status=400, details=None):
    return DomainError(message, code=code, status_code=status, details=details)


def _log(quote, user_name, action, note=""):
    QuotationActivity.objects.create(
        quotation=quote, user_name=user_name, action=action, note=note or ""
    )


def _touch(quote):
    quote.version += 1
    quote.save()


def _next_number() -> str:
    year = _today().year
    row, _ = DocumentSequence.objects.select_for_update().get_or_create(
        key=f"QT-{year}", defaults={"last": 100}
    )
    row.last += 1
    row.save(update_fields=["last"])
    return f"QT-{year}-{row.last:04d}"


@transaction.atomic
def expire_overdue() -> None:
    """Open quotes past their validity date become Expired."""
    overdue = Quotation.objects.select_for_update().filter(
        superseded_by__isnull=True,
        status__in=["pending_approval", "approved", "sent"],
        valid_until__lt=_today(),
    )
    for quote in overdue:
        quote.status = "expired"
        _touch(quote)
        _log(quote, "System", "Marked as expired", f"Valid until {quote.valid_until} has passed.")


def get_quotation(pk, *, lock=False) -> Quotation:
    qs = Quotation.objects.select_for_update() if lock else selectors.quotations()
    quote = qs.filter(pk=pk).first() if str(pk).isdigit() else None
    if quote is None:
        raise NotFound("This quotation doesn't exist.")
    return quote


def resolve_rate(currency: str, rate=None) -> Decimal:
    """AED per one unit: the given override, else the Currency master. AED is always 1."""
    rates = currency_rates()
    if currency not in rates:
        raise _error(
            f"Currency {currency} is not set up or is inactive.",
            details={"currency": ["Add or activate it under Master Data → Currency."]},
        )
    if currency == "AED":
        return Decimal(1)
    return rate or rates[currency]


def reprice(*, from_rate, to_currency: str, to_rate=None, lines: list[dict]) -> dict:
    """Move line prices into another currency.

    A price still equal to the catalogue price is recalculated from the AED catalogue,
    so switching back and forth doesn't drift; an edited price is converted as it stands.
    """
    rate = resolve_rate(to_currency, to_rate)
    items = items_by_ref([line.get("itemId") for line in lines])

    def moved(value, item, catalogue_field):
        if value is None:
            return None
        if item is not None:
            aed = getattr(item, catalogue_field)
            if value == rules.convert(aed, Decimal(1), from_rate):
                return rules.convert(aed, Decimal(1), rate)
        return rules.convert(value, from_rate, rate)

    return {
        "exchangeRate": rate,
        "lines": [
            {
                "unitPrice": moved(line["unitPrice"], items.get(line.get("itemId")), "unit_price"),
                "unitCost": moved(line["unitCost"], items.get(line.get("itemId")), "unit_cost"),
            }
            for line in lines
        ],
    }


def _build_lines(quote, lines: list[dict]) -> list[QuotationLine]:
    items = items_by_ref([line.get("itemId") for line in lines])
    uoms = uoms_by_id([line.get("uomId") for line in lines])
    built = []
    for position, line in enumerate(lines):
        ref, uom_id = line.get("itemId"), line.get("uomId")
        if ref and ref not in items:
            raise _error(f"Line {position + 1}: that item no longer exists.")
        if uom_id and uom_id not in uoms:
            raise _error(f"Line {position + 1}: that unit no longer exists.")
        built.append(
            QuotationLine(
                quotation=quote,
                position=position,
                item=items.get(ref),
                description=line["description"],
                specification=line.get("specification", ""),
                section=line.get("section") or "",
                uom=uoms.get(uom_id),
                uom_symbol=line["uom"],
                qty=line["qty"],
                unit_price=line["unitPrice"],
                discount_pct=line["discountPct"],
                vat_pct=line["vatPct"],
                unit_cost=line["unitCost"],
            )
        )
    return built


def _submit(quote, actor):
    customer = quote.customer
    if customer.status != "active":
        state = "blocked" if customer.status == "blocked" else "on hold"
        raise _error(
            f"{customer.name} is {state}. Quotations for this customer can't be submitted.",
            code="customer_blocked",
        )
    lines = list(QuotationLine.objects.filter(quotation=quote))
    if rules.totals(lines)["total"] <= 0:
        raise _error("Grand total must be more than 0 before submitting.")
    reasons = rules.approval_reasons(lines)
    quote.status = "pending_approval" if reasons else "approved"
    _log(
        quote,
        actor.name,
        "Submitted for approval" if reasons else "Submitted — approved automatically",
        " ".join(reasons),
    )


@transaction.atomic
def save_quotation(data: dict, *, actor, pk=None, version=None, submit=False) -> Quotation:
    permission = "edit" if pk else "create"
    if not actor.can(permission):
        raise _error("Your role can't do this.", code="forbidden", status=403)
    data = dict(data)
    lines = data.pop("lines")
    contact_id = data.pop("contact_id")
    # Picking an enquiry fixes the ref text; a typed ref that matches an enquiry links to it.
    ref = (data.get("enquiry_ref") or "").strip()
    if data.get("enquiry") is None and ref:
        data["enquiry"] = Enquiry.objects.filter(number__iexact=ref).first()
    data["enquiry_ref"] = data["enquiry"].number if data.get("enquiry") else ref
    data["contact"] = None
    if contact_id:
        contact = None
        if str(contact_id).isdigit():
            contact = CustomerContact.objects.filter(
                pk=contact_id, customer=data["customer"]
            ).first()
        if contact is None:
            raise _error("That contact doesn't belong to the customer.")
        data["contact"] = contact
    if pk:
        quote = get_quotation(pk, lock=True)
        if quote.version != version:
            raise _error(
                "This quote was changed by someone else. Reload to get the latest version.",
                code="version_conflict",
                status=409,
            )
        if quote.status != "draft" or quote.superseded_by_id:
            raise _error("Only draft quotations can be edited.", code="not_editable", status=409)
        for key, value in data.items():
            setattr(quote, key, value)
        quote.version += 1
        quote.save()
        quote.lines.all().delete()
        _log(quote, actor.name, "Edited draft")
    else:
        quote = Quotation.objects.create(number=_next_number(), created_by=actor.id, **data)
        _log(quote, actor.name, "Created quotation")
    QuotationLine.objects.bulk_create(_build_lines(quote, lines))
    if quote.enquiry_id:
        enquiry_services.quotation_event(quote.enquiry, "drafted", customer=quote.customer)
    if submit:
        _submit(quote, actor)
        quote.save(update_fields=["status", "updated_at"])
    return get_quotation(quote.pk)


_COPIED = [
    "customer",
    "contact",
    "project_name",
    "site_location",
    "enquiry_ref",
    "enquiry",
    "sector",
    "job_type",
    "scope_of_work",
    "salesperson_id",
    "currency",
    "exchange_rate",
    "site_country",
    "site_state",
    "issuing_location",
    "price_basis",
    "payment_terms",
    "delivery_period",
    "use_sections",
    "terms_template",
    "terms",
    "notes",
    "attachments",
]


def _copy(source, actor, *, number, revision):
    today = _today()
    new = Quotation.objects.create(
        number=number,
        revision=revision,
        created_by=actor.id,
        date=today,
        valid_until=today + timedelta(days=rules.VALIDITY_DAYS),
        **{field: getattr(source, field) for field in _COPIED},
    )
    lines = list(QuotationLine.objects.filter(quotation=source))
    for line in lines:
        line.pk = None
        line.quotation = new
    QuotationLine.objects.bulk_create(lines)
    return new


@transaction.atomic
def act(pk, action: str, *, actor, reason="", note="") -> Quotation:
    expire_overdue()
    quote = get_quotation(pk, lock=True)
    if action not in rules.allowed_actions(quote, actor, _today()):
        raise _error(
            "This action isn't available for the quotation's current status or your role.",
            code="forbidden",
            status=403,
        )
    note = (note or "").strip()
    result = quote
    event = None
    if action == "submit":
        _submit(quote, actor)
    elif action == "approve":
        quote.status = "approved"
        _log(quote, actor.name, "Approved", note)
    elif action == "reject":
        if not note:
            raise _error("Add a reason for rejecting.")
        quote.status = "draft"
        _log(quote, actor.name, "Rejected — returned to draft", note)
    elif action == "send":
        quote.status = "sent"
        event = "sent"
        _log(quote, actor.name, "Marked as sent")
    elif action == "won":
        quote.status = "won"
        event = "won"
        _log(quote, actor.name, "Marked as won")
    elif action == "lost":
        if reason not in rules.LOST_REASONS:
            raise _error("Choose a reason.")
        if reason == "Other" and not note:
            raise _error("Add a note for “Other”.")
        quote.status, quote.lost_reason, quote.lost_note = "lost", reason, note
        event = "lost"
        _log(quote, actor.name, "Marked as lost", " — ".join(x for x in [reason, note] if x))
    elif action == "revise":
        revision = selectors.latest_revision(quote).revision + 1
        result = _copy(quote, actor, number=quote.number, revision=revision)
        _log(result, actor.name, f"Revision {revision} created from Rev {quote.revision}")
        quote.superseded_by = result
        _log(quote, actor.name, f"Superseded by Rev {revision}")
    elif action == "duplicate":
        result = _copy(quote, actor, number=_next_number(), revision=0)
        _log(result, actor.name, f"Duplicated from {quote.number} Rev {quote.revision}")
    else:
        raise _error(
            "Convert quotations from Customer Orders → New order.", code="use_sales_orders"
        )
    if action != "duplicate":
        _touch(quote)
    if event and quote.enquiry_id:
        enquiry_services.quotation_event(quote.enquiry, event)
    return get_quotation(result.pk)


def convertible(pk) -> Quotation:
    """The latest revision, if it can become a sales order."""
    expire_overdue()
    quote = selectors.latest_revision(get_quotation(pk))
    name = f"{quote.number} Rev {quote.revision}"
    if quote.sales_order_id:
        raise _error(
            f"{name} was already converted to {quote.sales_order_ref}.",
            code="already_converted",
            status=409,
            details={
                "salesOrderId": quote.sales_order_id,
                "salesOrderRef": quote.sales_order_ref,
            },
        )
    if quote.status not in {"approved", "sent", "won"}:
        raise _error(
            "Only approved, sent or won quotations can be converted. "
            f"{name} is {quote.status.replace('_', ' ')}.",
            code="not_convertible",
        )
    if quote.status != "won" and quote.valid_until < _today():
        raise _error(f"{name} has expired. Revise it before converting.", code="not_convertible")
    return quote


@transaction.atomic
def link_sales_order(pk, *, order_id: str, order_number: str, actor) -> Quotation:
    if not actor.can("convert") or "sales_order.create" not in actor.permissions:
        raise _error("You cannot convert quotations.", code="forbidden", status=403)
    quote = get_quotation(convertible(pk).pk, lock=True)
    # Recheck after locking: another conversion may have won the race.
    if quote.sales_order_id:
        raise _error("This quotation was already converted.", code="already_converted", status=409)
    quote.sales_order_id, quote.sales_order_ref, quote.status = order_id, order_number, "won"
    _touch(quote)
    _log(quote, actor.name, f"Converted to sales order {order_number}")
    if quote.enquiry_id:
        enquiry_services.quotation_event(quote.enquiry, "won")
    return get_quotation(quote.pk)
