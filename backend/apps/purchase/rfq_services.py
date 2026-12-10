"""RFQ writes. Import these through `services`.

Callers check their own permissions; only the enterer/selector separation is enforced here.
Unit prices are minor units of the quote currency; AED figures are fils.
"""

import logging
from datetime import timedelta
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

from django.core.mail import EmailMessage
from django.db import transaction
from django.utils import timezone

from apps.core.auth import has_permission
from apps.core.exceptions import DomainError, VersionConflict
from apps.core.models import Currency, Location
from apps.core.services import next_number
from apps.inventory import selectors as stock

from . import document_services as docs
from . import documents
from .models import (
    RFQ,
    PurchaseRequisitionLine,
    RFQEvent,
    RFQLine,
    RFQQuoteLine,
    RFQSelection,
    RFQSupplier,
    Supplier,
)
from .rfq_selectors import (
    active_selections,
    compare_rfq,
    line_total,
    lines_of,
    offers_by_line,
    suppliers_of,
)
from .selectors import approval_limit_fils

logger = logging.getLogger(__name__)
ZERO = Decimal(0)
Status = RFQ.Status
Entry = RFQSupplier.Status
# Statuses in which quotes may still arrive or change.
LIVE = (Status.SENT, Status.PARTLY_RECEIVED, Status.ALL_RECEIVED, Status.EVALUATED)


def _error(message, code, status_code=400, details=None):
    return DomainError(message, code=code, status_code=status_code, details=details)


def _event(rfq, action, user, note=""):
    RFQEvent.objects.create(rfq=rfq, action=action[:160], note=note[:500], by=user)


def _locked(number, version=None) -> RFQ:
    rfq = RFQ.objects.select_for_update().filter(number=number).first()
    if rfq is None:
        raise _error("Unknown RFQ.", "not_found", 404)
    if version is not None and rfq.version != version:
        raise VersionConflict(rfq.version)
    return rfq


def _live(rfq):
    if rfq.status not in LIVE:
        raise _error(f"{rfq.number} is {rfq.get_status_display().lower()}.", "invalid_status", 409)


def _entry(rfq, entry_id) -> RFQSupplier:
    entry = next((e for e in suppliers_of(rfq) if e.pk == entry_id), None)
    if entry is None:
        raise _error("That supplier is not on this RFQ.", "unknown_supplier", 404)
    return entry


def _refresh_status(rfq, user):
    """Derive the status from replies and selections, and bump the version."""
    entries = suppliers_of(rfq)
    lines = lines_of(rfq)
    chosen = {}
    for s in active_selections(rfq):
        chosen[s.rfq_line_id] = chosen.get(s.rfq_line_id, ZERO) + s.qty
    if rfq.status not in (Status.CANCELLED, Status.CLOSED):
        waiting = [e for e in entries if e.status in (Entry.PENDING, Entry.SENT)]
        received = [e for e in entries if e.status == Entry.RECEIVED]
        if lines and all(chosen.get(x.pk) == x.qty for x in lines):
            rfq.status = Status.EVALUATED
        elif not any(e.sent_at for e in entries):
            rfq.status = Status.DRAFT
        elif received:
            rfq.status = Status.PARTLY_RECEIVED if waiting else Status.ALL_RECEIVED
        else:
            rfq.status = Status.SENT
    rfq.save(user=user)
    return rfq


@transaction.atomic
def create_rfq(
    pr_line_ids, *, user=None, title="", reply_by=None, delivery_location=None, terms=""
) -> RFQ:
    """Lines must belong to an approved requisition and not already be in an RFQ or order."""
    ids = set(pr_line_ids)
    lines = list(
        PurchaseRequisitionLine.objects.select_for_update(of=("self",))
        .select_related("requisition", "item")
        .filter(pk__in=ids, is_active=True)
        .order_by("required_by", "id")
    )
    if not ids or len(lines) != len(ids):
        raise _error("Unknown requisition line.", "unknown_line", 404)
    for line in lines:
        ref = f"{line.requisition.number} {line.item.code}"
        if line.requisition.status not in ("APPROVED", "PARTIALLY_ORDERED"):
            raise _error(f"{ref} is not approved.", "not_approved", 409)
        if line.qty_ordered > 0:
            raise _error(f"{ref} is already ordered.", "already_ordered", 409)
        if line.rfq_lines.filter(is_active=True).exists():
            raise _error(f"{ref} is already in an RFQ.", "already_in_rfq", 409)
    location = None
    if delivery_location:
        location = Location.objects.filter(code=delivery_location, is_active=True).first()
        if location is None:
            raise _error("Unknown delivery location.", "unknown_location")
    codes = sorted({x.item.code for x in lines})
    rfq = RFQ.objects.create(
        number=next_number("RFQ"),
        title=title.strip() or ", ".join(codes)[:160],
        reply_by=reply_by or timezone.localdate() + timedelta(days=3),
        delivery_location=location,
        terms=terms,
        created_by=user,
        updated_by=user,
    )
    for line in lines:
        RFQLine.objects.create(
            rfq=rfq,
            pr_line=line,
            item=line.item,
            qty=line.qty - line.qty_ordered,
            uom=line.uom,
            required_by=line.required_by,
            created_by=user,
        )
    _event(rfq, "Created", user)
    return rfq


def template_for(rfq, entry) -> bytes:
    supplier = entry.supplier
    currency = (entry.currency or supplier.currency).code
    return documents.build_template(
        rfq_number=rfq.number,
        supplier_name=supplier.name,
        rfq_supplier_id=entry.pk,
        header={
            "currency": currency,
            "payment_terms": entry.payment_terms or supplier.payment_terms,
        },
        lines=[
            {
                "id": line.pk,
                "sku": line.item.code,
                "name": line.item.name,
                "qty": float(line.qty),
                "uom": line.uom,
                "required_by": line.required_by.isoformat() if line.required_by else "",
                "can_supply": "Y",
                "quoted_uom": line.uom,
                "conversion": 1,
            }
            for line in lines_of(rfq)
        ],
    )


def pdf_for(rfq, entry) -> bytes:
    rows = [
        f"To: {entry.supplier.name}",
        f"Reply by: {rfq.reply_by:%d %b %Y}",
        f"Deliver to: {rfq.delivery_location.name if rfq.delivery_location else '-'}",
        "",
        f"{'Item code':<18}{'Description':<44}{'Qty':>12}  {'Unit':<6}{'Required by'}",
        "-" * 95,
    ]
    for line in lines_of(rfq):
        required = f"{line.required_by:%d %b %Y}" if line.required_by else "-"
        rows.append(
            f"{line.item.code[:17]:<18}{line.item.name[:43]:<44}{line.qty:>12,.3f}  "
            f"{line.uom:<6}{required}"
        )
    rows += ["", "Terms and notes:", *(rfq.terms or "-").splitlines()]
    rows += ["", "Please quote in the attached Excel template.", "Ambitions Metal Products LLC"]
    return documents.build_pdf(f"Request for Quotation {rfq.number}", rows)


def _keep_sent_files(rfq, entry, user) -> tuple[bytes, bytes]:
    """Build the files a supplier receives and keep them with the RFQ."""
    pdf, sheet = pdf_for(rfq, entry), template_for(rfq, entry)
    code = entry.supplier.code
    docs.save_document(
        "RFQ", rfq.number, docs.Kind.RFQ_SENT, f"{rfq.number}-{code}.pdf", pdf,
        user=user, supplier=entry.supplier, replace=True,
    )  # fmt: skip
    docs.save_document(
        "RFQ", rfq.number, docs.Kind.EXCEL_TEMPLATE, f"{rfq.number}-{code}-quote.xlsx", sheet,
        user=user, supplier=entry.supplier, replace=True,
    )  # fmt: skip
    return pdf, sheet


def _mail(rfq, entry, *, subject, body, files=None) -> str:
    """Send one supplier mail. Returns a warning when it could not be sent."""
    if not entry.supplier.email:
        return f"{entry.supplier.name} has no email address; download and send the files."
    pdf, sheet = files or (pdf_for(rfq, entry), template_for(rfq, entry))
    message = EmailMessage(subject, body, to=[entry.supplier.email])
    message.attach(f"{rfq.number}.pdf", pdf, "application/pdf")
    message.attach(
        f"{rfq.number}-quote.xlsx",
        sheet,
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )
    try:
        message.send()
    except OSError:  # SMTPException is an OSError
        logger.warning("RFQ mail failed for %s", rfq.number, exc_info=True)
        return f"The email to {entry.supplier.name} could not be sent."
    return ""


@transaction.atomic
def send_rfq(number, supplier_ids, *, version, user=None) -> list[str]:
    """Add suppliers and email them. Returns warnings."""
    rfq = _locked(number, version)
    if rfq.status != Status.DRAFT:
        _live(rfq)
    ids = set(supplier_ids)
    suppliers = list(Supplier.objects.filter(pk__in=ids, is_active=True))
    if not ids or len(suppliers) != len(ids):
        raise _error("Unknown supplier.", "unknown_supplier", 404)
    blocked = [s.name for s in suppliers if s.status == Supplier.Status.BLACKLISTED]
    if blocked:
        raise _error(f"{blocked[0]} is blacklisted.", "blacklisted", 409)
    existing = {e.supplier_id for e in rfq.suppliers.all()}
    warnings = []
    for supplier in suppliers:
        if supplier.pk in existing:
            continue
        entry = RFQSupplier.objects.create(
            rfq=rfq,
            supplier=supplier,
            status=Entry.SENT,
            sent_at=timezone.now(),
            created_by=user,
        )
        warning = _mail(
            rfq,
            entry,
            subject=f"Request for quotation {rfq.number}",
            body=f"Please quote for the attached items by {rfq.reply_by:%d %b %Y}.",
            files=_keep_sent_files(rfq, entry, user),
        )
        if warning:
            warnings.append(warning)
        _event(rfq, f"Sent to {supplier.name}", user, warning)
    _refresh_status(rfq, user)
    return warnings


@transaction.atomic
def send_reminder(number, entry_id, *, version, user=None) -> list[str]:
    rfq = _locked(number, version)
    _live(rfq)
    entry = _entry(rfq, entry_id)
    if entry.status not in (Entry.SENT, Entry.EXPIRED, Entry.NO_RESPONSE):
        raise _error("This supplier has already replied.", "already_replied", 409)
    warning = _mail(
        rfq,
        entry,
        subject=f"Reminder: request for quotation {rfq.number}",
        body=f"We are still waiting for your quote. Reply by {rfq.reply_by:%d %b %Y}.",
    )
    entry.reminders_sent += 1
    entry.save(user=user)
    _event(rfq, f"Reminder to {entry.supplier.name}", user, warning)
    _refresh_status(rfq, user)
    return [warning] if warning else []


def _reset_selections(rfq, lines, user, why):
    stale = active_selections(rfq).filter(rfq_line_id__in=lines)
    reset = sorted({s.rfq_line.item.code for s in stale.select_related("rfq_line__item")})
    for selection in stale:
        selection.is_active = False
        selection.save(user=user)
    if reset:
        _event(rfq, "Selection reset", user, f"{why}: {', '.join(reset)}")


def _close_entry(number, entry_id, status, label, version, user):
    rfq = _locked(number, version)
    _live(rfq)
    entry = _entry(rfq, entry_id)
    if entry.status == Entry.RECEIVED:
        raise _error("A quote has been received from this supplier.", "already_replied", 409)
    entry.status = status
    entry.save(user=user)
    _event(rfq, f"{label}: {entry.supplier.name}", user)
    _refresh_status(rfq, user)


@transaction.atomic
def mark_no_response(number, entry_id, *, version, user=None):
    _close_entry(number, entry_id, Entry.NO_RESPONSE, "No response", version, user)


@transaction.atomic
def mark_declined(number, entry_id, *, version, user=None):
    _close_entry(number, entry_id, Entry.DECLINED, "Declined", version, user)


def expire_quotes(rfq=None) -> int:
    """Quotes past their validity can no longer be chosen. Evaluated RFQs keep their result."""
    stale = RFQSupplier.objects.filter(
        status=Entry.RECEIVED,
        valid_until__lt=timezone.localdate(),
        rfq__status__in=[Status.SENT, Status.PARTLY_RECEIVED, Status.ALL_RECEIVED],
    )
    if rfq is not None:
        stale = stale.filter(rfq=rfq)
    count = 0
    for pk, rfq_id in list(stale.values_list("pk", "rfq_id")):
        with transaction.atomic():
            parent = RFQ.objects.select_for_update().get(pk=rfq_id)
            entry = RFQSupplier.objects.select_related("supplier").get(pk=pk)
            if entry.status != Entry.RECEIVED:
                continue
            entry.status = Entry.EXPIRED
            entry.save()
            _reset_selections(
                parent,
                list(entry.selections.values_list("rfq_line_id", flat=True)),
                None,
                "Quote expired",
            )
            _event(parent, f"Quote expired: {entry.supplier.name}", None)
            _refresh_status(parent, None)
            count += 1
    return count


def _conversion(line, uom: str, given) -> tuple[str, Decimal]:
    """Stock units in one quoted unit: given by the user, or from the unit master."""
    if not uom or uom.lower() == line.uom.lower():
        return line.uom, Decimal(1)
    if given not in (None, "") and Decimal(str(given)) > 0 and Decimal(str(given)) != 1:
        return uom, Decimal(str(given))
    code = {"t": "TON", "mt": "TON", "kg": "KG"}.get(uom.lower(), uom.upper())
    return uom, stock.to_base_qty(line.item, Decimal(1), code)


def _attachment(data) -> tuple[str, bytes]:
    docs.check_file(data["name"], data["content"])
    return data["name"], data["content"]


@transaction.atomic
def record_quote(
    number, entry_id, header, lines, *, version, attachment=None, method="MANUAL", user=None
) -> RFQSupplier:
    """Save (or replace) one supplier's quote.

    `lines`: `{rfq_line, can_supply, unit_price, quoted_uom?, conversion?, lead_time_days?,
    remarks?}`. Lines left out are "not quoted". Changed lines lose their selection.
    """
    rfq = _locked(number, version)
    _live(rfq)
    entry = _entry(rfq, entry_id)
    supplier = entry.supplier
    if supplier.status == Supplier.Status.BLACKLISTED:
        raise _error(f"{supplier.name} is blacklisted.", "blacklisted", 409)
    if attachment:
        name, content = _attachment(attachment)
    elif docs.quotation_for(rfq.number, supplier) is None:
        raise _error("Attach the supplier's quotation.", "attachment_required")
    if not lines:
        raise _error("Enter at least one line.", "no_lines")

    code = (header.get("currency") or "").upper() or supplier.currency.code
    currency = Currency.objects.filter(code__iexact=code, is_active=True).first()
    if currency is None:
        raise _error(f"Unknown currency {code}.", "unknown_currency")
    quote_date = header.get("quote_date") or timezone.localdate()
    valid_until = header.get("valid_until")
    if valid_until and valid_until < quote_date:
        raise _error("The quote expires before its own date.", "invalid_validity")
    # The rate is fixed when the quote is first taken in that currency.
    if entry.currency_id != currency.pk or entry.fx_rate_to_aed is None:
        entry.currency, entry.fx_rate_to_aed = currency, currency.rate_to_aed

    wanted = {x.pk: x for x in lines_of(rfq)}
    old = {q.rfq_line_id: q for q in entry.quote_lines.all()}
    seen, changed = set(), set()
    for data in lines:
        line = wanted.get(data["rfq_line"])
        if line is None or line.pk in seen:
            raise _error("That line is not on this RFQ.", "unknown_line")
        seen.add(line.pk)
        quote = old.get(line.pk) or RFQQuoteLine(rfq_supplier=entry, rfq_line=line, created_by=user)
        before = (quote.is_active, quote.can_supply, quote.price_aed_per_stock_uom,
                  quote.expected_delivery) if quote.pk else None  # fmt: skip
        quote.is_active = True
        quote.can_supply = data.get("can_supply", True)
        quote.remarks = data.get("remarks", "")
        if quote.can_supply:
            price = data.get("unit_price")
            if price is None or price <= 0:
                raise _error(f"{line.item.code}: enter a unit price.", "invalid_price")
            lead = data.get("lead_time_days")
            lead = supplier.lead_time_days if lead is None else lead
            uom, factor = _conversion(line, data.get("quoted_uom", ""), data.get("conversion"))
            quote.unit_price, quote.quoted_uom, quote.conversion = price, uom, factor
            quote.price_aed_per_stock_uom = (
                Decimal(price) * entry.fx_rate_to_aed / factor
            ).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)
            quote.lead_time_days = lead
            quote.expected_delivery = quote_date + timedelta(days=lead)
            quote.late_by_days = (
                max((quote.expected_delivery - line.required_by).days, 0) if line.required_by else 0
            )
        else:
            quote.unit_price = quote.price_aed_per_stock_uom = None
            quote.lead_time_days = quote.expected_delivery = None
            quote.late_by_days = 0
        after = (True, quote.can_supply, quote.price_aed_per_stock_uom, quote.expected_delivery)
        if before and before != after:
            changed.add(line.pk)
        quote.save(user=user)
    for line_id, quote in old.items():
        if line_id not in seen and quote.is_active:
            quote.is_active = False
            quote.save(user=user)
            changed.add(line_id)

    entry.quote_ref = header.get("quote_ref", "")
    entry.quote_date, entry.valid_until = quote_date, valid_until
    entry.payment_terms = header.get("payment_terms") or supplier.payment_terms
    entry.delivery_terms = header.get("delivery_terms", "")
    entry.status = (
        Entry.EXPIRED if valid_until and valid_until < timezone.localdate() else Entry.RECEIVED
    )
    entry.received_at = timezone.now()
    entry.entry_method = method
    entry.entered_by = user
    if attachment:
        entry.attachment_name = name[:200]
        docs.save_document(
            "RFQ", rfq.number, docs.Kind.QUOTATION, name, content,
            user=user, supplier=supplier, replace=True,
        )  # fmt: skip
    entry.save(user=user)
    _reset_selections(rfq, changed, user, "Quote changed")
    _event(
        rfq,
        f"Quote entered for {supplier.name} ({entry.get_entry_method_display()})",
        user,
        entry.quote_ref,
    )
    _refresh_status(rfq, user)
    return entry


def _read_excel(rfq, entry, content: bytes) -> tuple[dict, list[dict]]:
    """Validate a filled template. Raises with every problem; saves nothing."""
    try:
        parsed = documents.parse_template(content)
    except ValueError as exc:
        raise _error(str(exc), "invalid_file") from exc
    if parsed["rfq"] != rfq.number or parsed["rfq_supplier_id"] != str(entry.pk):
        raise _error("This template belongs to another RFQ or supplier.", "wrong_template")
    errors: list[dict] = []

    def fail(row, message):
        errors.append({"row": row, "error": message})

    header: dict = dict(parsed["header"])
    for row, key in ((4, "quote_date"), (5, "valid_until")):
        try:
            header[key] = documents.read_date(header[key]) if header[key] else None
        except ValueError as exc:
            fail(row, str(exc))
            header[key] = None
    code = header["currency"].upper()
    if code and not Currency.objects.filter(code__iexact=code, is_active=True).exists():
        fail(6, f"Unknown currency {code}.")

    wanted = {str(x.pk): x for x in lines_of(rfq)}
    lines, seen = [], set()
    for raw in parsed["lines"]:
        row = raw["row"]
        line = wanted.get(raw["id"].removesuffix(".0"))
        if line is None or line.pk in seen:
            fail(row, "This line does not belong to the RFQ.")
            continue
        seen.add(line.pk)
        flag = raw["can_supply"].strip().upper()
        if flag not in ("", "Y", "YES", "N", "NO"):
            fail(row, "Can supply must be Y or N.")
            continue
        if flag in ("N", "NO"):
            lines.append({"rfq_line": line.pk, "can_supply": False, "remarks": raw["remarks"]})
            continue
        if not raw["unit_price"]:
            continue  # left blank: not quoted
        data = {"rfq_line": line.pk, "can_supply": True, "remarks": raw["remarks"][:255]}
        try:
            price = Decimal(raw["unit_price"].replace(",", ""))
            if not price.is_finite() or price <= 0 or price >= Decimal("1e12"):
                raise InvalidOperation
            data["unit_price"] = int((price * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))
        except InvalidOperation:
            fail(row, "Unit price must be a number above zero.")
        if raw["lead_time_days"]:
            try:
                days = Decimal(raw["lead_time_days"])
                if days != int(days) or not 0 <= days <= 3650:
                    raise InvalidOperation
                data["lead_time_days"] = int(days)
            except (InvalidOperation, ValueError, OverflowError):
                fail(row, "Lead time must be a whole number of days.")
        uom = raw["quoted_uom"]
        try:
            factor = Decimal(raw["conversion"]) if raw["conversion"] else None
            _conversion(line, uom, factor)
            data["quoted_uom"], data["conversion"] = uom, factor
        except InvalidOperation:
            fail(row, "Stock units per quoted unit must be a number.")
        except DomainError:
            fail(row, f"Say how many {line.uom} are in one '{uom}'.")
        lines.append(data)
    if not errors and not lines:
        fail(documents.FIRST_LINE_ROW, "No line has a price.")
    if errors:
        raise _error(
            "The file has errors; nothing was saved.", "invalid_rows", details={"rows": errors}
        )
    return header, lines


@transaction.atomic
def import_quote_excel(number, entry_id, *, version, name, content, user=None) -> RFQSupplier:
    rfq = _locked(number, version)
    _live(rfq)
    entry = _entry(rfq, entry_id)
    header, lines = _read_excel(rfq, entry, content)
    return record_quote(
        number,
        entry_id,
        header,
        lines,
        version=rfq.version,
        attachment={"name": name, "content": content},
        method="EXCEL",
        user=user,
    )


def _apply_selections(rfq, selections, user):
    offers = offers_by_line(rfq)
    lines = {x.pk: x for x in lines_of(rfq)}
    by_line: dict = {}
    for data in selections:
        by_line.setdefault(data["rfq_line"], []).append(data)
    values: dict = {}
    for line_id, rows in by_line.items():
        line = lines.get(line_id)
        if line is None:
            raise _error("That line is not on this RFQ.", "unknown_line")
        good = {e.pk: (q, e) for q, e, ok in offers.get(line_id, []) if ok}
        low = min((q.price_aed_per_stock_uom for q, _e in good.values()), default=None)
        total = ZERO
        if len({r["rfq_supplier"] for r in rows}) != len(rows):
            raise _error(f"{line.item.code}: a supplier is listed twice.", "duplicate_supplier")
        for row in rows:
            if row["rfq_supplier"] not in good:
                raise _error(
                    f"{line.item.code}: that offer cannot be selected.", "not_selectable", 409
                )
            quote, entry = good[row["rfq_supplier"]]
            qty = Decimal(str(row["qty"]))
            if qty <= 0:
                raise _error("Quantity must be more than zero.", "invalid_quantity")
            total += qty
            reason = (row.get("reason") or "").strip()
            if not reason and (quote.price_aed_per_stock_uom > low or quote.late_by_days > 0):
                raise _error(
                    f"{line.item.code}: say why {entry.supplier.name} is chosen "
                    "(not the lowest price, or late).",
                    "reason_required",
                    details={"rfq_line": line_id},
                )
            values[entry] = values.get(entry, 0) + line_total(qty, quote.price_aed_per_stock_uom)
        if total != line.qty:
            raise _error(
                f"{line.item.code}: the quantities must add up to {line.qty:f}.", "qty_mismatch"
            )
    exempt = bool(user) and has_permission(user, "rfq.select_own_entry")
    for entry, value in values.items():
        if user and not exempt and value > approval_limit_fils() and entry.entered_by_id == user.pk:
            raise _error(
                "Someone else must select a quote you entered above the approval limit.",
                "selection_not_allowed",
                403,
            )
    for selection in active_selections(rfq).filter(rfq_line_id__in=by_line):
        selection.is_active = False
        selection.save(user=user)
    for line_id, rows in by_line.items():
        for row in rows:
            RFQSelection.objects.create(
                rfq_line=lines[line_id],
                rfq_supplier_id=row["rfq_supplier"],
                qty=Decimal(str(row["qty"])),
                reason=(row.get("reason") or "").strip(),
                created_by=user,
            )
        names = ", ".join(
            f"{next(e for _q, e, _o in offers[line_id] if e.pk == r['rfq_supplier']).supplier.name}"
            f" {Decimal(str(r['qty'])):f}"
            for r in rows
        )
        reasons = "; ".join(filter(None, (r.get("reason", "") for r in rows)))
        _event(rfq, f"Selected for {lines[line_id].item.code}: {names}", user, reasons)


def _finish_selection(rfq, user):
    """Once every quoted line is decided, lines nobody could quote go back to the PR."""
    offers = offers_by_line(rfq)
    decided = set(active_selections(rfq).values_list("rfq_line_id", flat=True))
    lines = lines_of(rfq)
    unquoted = [x for x in lines if not any(ok for _q, _e, ok in offers.get(x.pk, []))]
    waiting = any(e.status in (Entry.PENDING, Entry.SENT) for e in suppliers_of(rfq))
    if not waiting and decided and all(x.pk in decided for x in lines if x not in unquoted):
        for line in unquoted:
            line.is_active = False
            line.save(user=user)
            _event(rfq, f"{line.item.code} released: no usable quote", user)
    _refresh_status(rfq, user)


@transaction.atomic
def select_winners(number, selections, *, version, user=None) -> RFQ:
    """`selections`: `{rfq_line, rfq_supplier, qty, reason?}`, all rows for each line given."""
    expire_quotes(_locked(number, version))
    rfq = _locked(number)
    _live(rfq)
    if not selections:
        raise _error("Pick at least one offer.", "no_lines")
    _apply_selections(rfq, selections, user)
    _finish_selection(rfq, user)
    return rfq


@transaction.atomic
def select_recommended(number, *, version, reason="", user=None) -> RFQ:
    """Take the recommended offer on every line; `reason` covers those that need one."""
    expire_quotes(_locked(number, version))
    rfq = _locked(number)
    _live(rfq)
    selections = []
    for line in compare_rfq(rfq)["lines"]:
        best = next((o for o in line["offers"] if o["recommended"]), None)
        if best:
            needs = not best["lowest"] or best["late_by_days"] > 0
            selections.append(
                {
                    "rfq_line": line["rfq_line"],
                    "rfq_supplier": best["rfq_supplier"],
                    "qty": line["qty"],
                    "reason": reason if needs else "",
                }
            )
    if not selections:
        raise _error("There is no quote to recommend yet.", "no_quotes", 409)
    _apply_selections(rfq, selections, user)
    _finish_selection(rfq, user)
    return rfq


@transaction.atomic
def cancel_rfq(number, *, version, user=None) -> RFQ:
    """Free the requisition lines for another RFQ."""
    rfq = _locked(number, version)
    if rfq.status in (Status.CANCELLED, Status.CLOSED):
        _live(rfq)
    for selection in active_selections(rfq):
        selection.is_active = False
        selection.save(user=user)
    for line in rfq.lines.filter(is_active=True):
        line.is_active = False
        line.save(user=user)
    rfq.status = Status.CANCELLED
    rfq.save(user=user)
    _event(rfq, "Cancelled", user)
    return rfq
