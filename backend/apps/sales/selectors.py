"""Public read helpers (querysets) other apps may use."""

from django.db.models import Q

from .models import Customer, Quotation


def customers():
    return Customer.objects.prefetch_related("contacts")


def quotations():
    return Quotation.objects.select_related("customer").prefetch_related("lines")


def latest_quotations(search="", salesperson="", date_from=None, date_to=None, currency=""):
    qs = quotations().filter(superseded_by__isnull=True)
    if search:
        qs = qs.filter(
            Q(number__icontains=search)
            | Q(customer__name__icontains=search)
            | Q(project_name__icontains=search)
            | Q(enquiry_ref__icontains=search)
        )
    if salesperson:
        qs = qs.filter(salesperson_id=salesperson)
    if date_from:
        qs = qs.filter(date__gte=date_from)
    if date_to:
        qs = qs.filter(date__lte=date_to)
    if currency:
        qs = qs.filter(currency=currency)
    return qs


def latest_revision(quote: Quotation) -> Quotation:
    return quotations().filter(number=quote.number).order_by("-revision").first()
