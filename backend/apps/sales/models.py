"""Customers, enquiries, quotations, sales orders, dispatch and delivery notes.

This app will also own invoices and payments.
Masters here follow `core.LookupBase`. Any FK to them must use on_delete=PROTECT.
"""

from django.core.validators import RegexValidator
from django.db import models
from django.utils import timezone

from apps.core.models import Country, LookupBase, TimeStampedModel


class EnquiryStatus(LookupBase):
    protected_fields = ("code", "stage")

    class Stage(models.TextChoices):
        OPEN = "open", "Open"
        WON = "won", "Won"
        LOST = "lost", "Lost"
        ON_HOLD = "on_hold", "On hold"

    color = models.CharField(
        max_length=7,
        default="#6B7280",
        validators=[RegexValidator(r"^#[0-9A-Fa-f]{6}$", "Use a hex colour like #1A2B3C.")],
    )
    stage = models.CharField(max_length=10, choices=Stage.choices, default=Stage.OPEN)

    class Meta(LookupBase.Meta):
        verbose_name_plural = "enquiry statuses"


class EnquirySector(LookupBase):
    pass


class ScopeOfWork(LookupBase):
    includes_supply = models.BooleanField(default=True)
    includes_delivery = models.BooleanField(default=False)
    includes_installation = models.BooleanField(default=False)

    class Meta(LookupBase.Meta):
        verbose_name_plural = "scopes of work"


class JobType(LookupBase):
    pass


class EnquirySource(LookupBase):
    """Where a client enquiry came from (website, referral, walk-in...)."""


class Customer(TimeStampedModel):
    class Status(models.TextChoices):
        ACTIVE = "active", "Active"
        ON_HOLD = "on_hold", "On hold"
        BLOCKED = "blocked", "Blocked"

    code = models.CharField(max_length=60, unique=True)
    name = models.CharField(max_length=200)
    country = models.CharField(max_length=40, default="UAE")
    city = models.CharField(max_length=80, blank=True)
    trn = models.CharField(max_length=30, blank=True)
    payment_terms = models.CharField(max_length=200, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.ACTIVE)

    class Meta:
        ordering = ["name"]

    def __str__(self):
        return self.name


class CustomerContact(models.Model):
    customer = models.ForeignKey(Customer, on_delete=models.CASCADE, related_name="contacts")
    name = models.CharField(max_length=120)
    email = models.EmailField(blank=True)
    phone = models.CharField(max_length=40, blank=True)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return self.name


class DocumentSequence(models.Model):
    """Document numbering, one row per prefix and year."""

    key = models.CharField(max_length=20, unique=True)
    last = models.PositiveIntegerField(default=0)

    def __str__(self):
        return f"{self.key}: {self.last}"


class Quotation(TimeStampedModel):
    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        PENDING_APPROVAL = "pending_approval", "Pending approval"
        APPROVED = "approved", "Approved"
        SENT = "sent", "Sent"
        WON = "won", "Won"
        LOST = "lost", "Lost"
        EXPIRED = "expired", "Expired"

    number = models.CharField(max_length=20)
    revision = models.PositiveIntegerField(default=0)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.DRAFT)
    customer = models.ForeignKey(Customer, on_delete=models.PROTECT, related_name="quotations")
    contact = models.ForeignKey(
        CustomerContact, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    project_name = models.CharField(max_length=200, blank=True)
    site_location = models.CharField(max_length=200, blank=True)
    enquiry_ref = models.CharField(max_length=60, blank=True)
    enquiry = models.ForeignKey(
        "Enquiry", on_delete=models.PROTECT, null=True, blank=True, related_name="quotations"
    )
    sector = models.ForeignKey(
        EnquirySector, on_delete=models.PROTECT, null=True, blank=True, related_name="quotations"
    )
    job_type = models.ForeignKey(
        JobType, on_delete=models.PROTECT, null=True, blank=True, related_name="quotations"
    )
    scope_of_work = models.ForeignKey(
        ScopeOfWork, on_delete=models.PROTECT, null=True, blank=True, related_name="quotations"
    )
    # TODO(auth): replace the two string ids with user FKs when login exists.
    salesperson_id = models.CharField(max_length=40)
    created_by = models.CharField(max_length=40)
    date = models.DateField()
    valid_until = models.DateField()
    currency = models.CharField(max_length=3, default="AED")
    site_country = models.ForeignKey(
        "core.Country", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    site_state = models.ForeignKey(
        "core.StateCounty", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    issuing_location = models.ForeignKey(
        "core.Location", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    exchange_rate = models.DecimalField(max_digits=18, decimal_places=6, default=1)
    price_basis = models.CharField(max_length=30)
    payment_terms = models.CharField(max_length=300, blank=True)
    delivery_period = models.CharField(max_length=120, blank=True)
    use_sections = models.BooleanField(default=False)
    terms_template = models.CharField(max_length=40, blank=True)
    terms = models.TextField(blank=True)
    notes = models.TextField(blank=True)
    attachments = models.JSONField(default=list, blank=True)
    superseded_by = models.ForeignKey(
        "self", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    lost_reason = models.CharField(max_length=30, blank=True)
    lost_note = models.TextField(blank=True)
    sales_order_ref = models.CharField(max_length=30, blank=True)
    sales_order_id = models.CharField(max_length=40, blank=True)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        ordering = ["-date", "-number", "-revision"]
        constraints = [
            models.UniqueConstraint(fields=["number", "revision"], name="sales_quote_number_rev"),
        ]

    def __str__(self):
        return f"{self.number} Rev {self.revision}"


class QuotationLine(models.Model):
    quotation = models.ForeignKey(Quotation, on_delete=models.CASCADE, related_name="lines")
    position = models.PositiveIntegerField()
    item = models.ForeignKey(
        "catalog.Item", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    description = models.CharField(max_length=300)
    specification = models.TextField(blank=True)
    section = models.CharField(max_length=20, blank=True)
    uom = models.ForeignKey(
        "catalog.UnitOfMeasure", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    uom_symbol = models.CharField(max_length=16)
    qty = models.DecimalField(max_digits=18, decimal_places=3)
    unit_price = models.DecimalField(max_digits=18, decimal_places=2)
    discount_pct = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    vat_pct = models.DecimalField(max_digits=5, decimal_places=2, default=5)
    unit_cost = models.DecimalField(max_digits=18, decimal_places=2, default=0)

    class Meta:
        ordering = ["position", "id"]

    def __str__(self):
        return self.description


class SalesOrder(TimeStampedModel):
    """A confirmed order against stock and/or production. Converted from a quotation or
    raised directly. Credit, advance and invoicing workflows are not built yet."""

    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        CONFIRMED = "confirmed", "Confirmed"
        PARTIALLY_DISPATCHED = "partially_dispatched", "Partially dispatched"
        DISPATCHED = "dispatched", "Dispatched"
        CLOSED_SHORT = "closed_short", "Closed short"
        CANCELLED = "cancelled", "Cancelled"

    OPEN = (Status.DRAFT, Status.CONFIRMED, Status.PARTIALLY_DISPATCHED)

    number = models.CharField(max_length=20, unique=True)
    status = models.CharField(max_length=24, choices=Status.choices, default=Status.DRAFT)
    customer = models.ForeignKey(Customer, on_delete=models.PROTECT, related_name="sales_orders")
    contact = models.ForeignKey(
        CustomerContact, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    quotation = models.ForeignKey(
        Quotation, on_delete=models.PROTECT, null=True, blank=True, related_name="sales_orders"
    )
    project_name = models.CharField(max_length=200, blank=True)
    site_address = models.CharField(max_length=300, blank=True)
    lpo_number = models.CharField(max_length=60, blank=True)
    lpo_date = models.DateField(null=True, blank=True)
    salesperson_id = models.CharField(max_length=40)
    created_by = models.CharField(max_length=40)
    order_date = models.DateField()
    delivery_date = models.DateField()
    currency = models.CharField(max_length=3, default="AED")
    exchange_rate = models.DecimalField(max_digits=18, decimal_places=6, default=1)
    payment_terms = models.CharField(max_length=300, blank=True)
    notes = models.TextField(blank=True)
    close_reason = models.CharField(max_length=500, blank=True)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        ordering = ["-id"]

    def __str__(self):
        return self.number


class SalesOrderLine(models.Model):
    order = models.ForeignKey(SalesOrder, on_delete=models.CASCADE, related_name="lines")
    position = models.PositiveIntegerField()
    item = models.ForeignKey(
        "catalog.Item", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    description = models.CharField(max_length=300)
    uom = models.ForeignKey(
        "catalog.UnitOfMeasure", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    uom_symbol = models.CharField(max_length=16)
    qty = models.DecimalField(max_digits=18, decimal_places=3)
    unit_price = models.DecimalField(max_digits=18, decimal_places=2)
    discount_pct = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    vat_pct = models.DecimalField(max_digits=5, decimal_places=2, default=5)
    unit_cost = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    # Base-unit quantities the real inventory/production apps track against this line.
    reserved_base = models.DecimalField(max_digits=18, decimal_places=3, default=0)
    dispatched_base = models.DecimalField(max_digits=18, decimal_places=3, default=0)
    reservation_ref = models.CharField(max_length=30, blank=True)
    production_ref = models.CharField(max_length=30, blank=True)

    class Meta:
        ordering = ["position", "id"]

    def __str__(self):
        return self.description


class SalesOrderActivity(models.Model):
    order = models.ForeignKey(SalesOrder, on_delete=models.CASCADE, related_name="activity")
    user_name = models.CharField(max_length=120)
    action = models.CharField(max_length=200)
    note = models.CharField(max_length=500, blank=True)
    at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return f"{self.order_id} {self.action}"


class QuotationActivity(models.Model):
    quotation = models.ForeignKey(Quotation, on_delete=models.CASCADE, related_name="activity")
    at = models.DateTimeField(auto_now_add=True)
    user_name = models.CharField(max_length=120)
    action = models.CharField(max_length=200)
    note = models.TextField(blank=True)

    class Meta:
        ordering = ["at", "id"]

    def __str__(self):
        return self.action


class Enquiry(TimeStampedModel):
    """A client's first request, before it becomes a customer and quotation."""

    number = models.CharField(max_length=20, unique=True)
    name = models.CharField(max_length=120)
    # PROTECT keeps a country (and its dialling code) from vanishing under saved numbers.
    mobile_country = models.ForeignKey(Country, on_delete=models.PROTECT, related_name="+")
    mobile = models.CharField(max_length=15, help_text="National number, digits only.")
    email = models.EmailField(blank=True)
    source = models.ForeignKey(EnquirySource, on_delete=models.PROTECT, related_name="enquiries")
    requirements = models.TextField(blank=True, max_length=500)
    status = models.ForeignKey(EnquiryStatus, on_delete=models.PROTECT, related_name="enquiries")
    follow_up_at = models.DateTimeField(null=True, blank=True)
    # Set when the enquiry reaches a Won or Lost status, cleared if it is reopened.
    closed_at = models.DateTimeField(null=True, blank=True)
    # TODO(auth): replace the two string ids with user FKs when login exists.
    customer = models.ForeignKey(
        "Customer", on_delete=models.PROTECT, null=True, blank=True, related_name="enquiries"
    )
    assigned_to = models.CharField(max_length=40, blank=True)
    created_by = models.CharField(max_length=40)
    last_activity_at = models.DateTimeField(default=timezone.now)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        ordering = ["-created_at", "-id"]
        verbose_name_plural = "enquiries"
        indexes = [models.Index(fields=["mobile_country", "mobile"])]

    def __str__(self):
        return f"{self.number} {self.name}"
