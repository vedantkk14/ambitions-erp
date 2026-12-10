"""Purchase requisitions. Quantities are in the item's base unit, money in fils."""

from decimal import Decimal

from django.conf import settings
from django.db import models
from django.utils.text import get_valid_filename

from apps.catalog.models import Item, MaterialType
from apps.core.models import BaseModel, Currency, Location, LookupBase


class PurchaseRequisition(BaseModel):
    class Status(models.TextChoices):
        DRAFT = "DRAFT", "Draft"
        SUBMITTED = "SUBMITTED", "Pending approval"
        APPROVED = "APPROVED", "Approved"
        REJECTED = "REJECTED", "Rejected"
        PARTIALLY_ORDERED = "PARTIALLY_ORDERED", "Partially ordered"
        ORDERED = "ORDERED", "Ordered"
        CLOSED = "CLOSED", "Closed"
        CANCELLED = "CANCELLED", "Cancelled"

    class Priority(models.TextChoices):
        NORMAL = "Normal"
        HIGH = "High"
        URGENT = "Urgent"

    # A rejected requisition can be corrected and submitted again.
    EDITABLE = (Status.DRAFT, Status.REJECTED)

    number = models.CharField(max_length=30, unique=True)
    requested_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="+"
    )
    department = models.CharField(max_length=80, blank=True)
    purpose = models.TextField(blank=True)
    priority = models.CharField(max_length=10, choices=Priority.choices, default=Priority.NORMAL)
    required_by = models.DateField(null=True, blank=True)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.DRAFT)
    est_total = models.BigIntegerField(default=0)
    submitted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="+"
    )
    submitted_at = models.DateTimeField(null=True)
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="+"
    )
    approved_at = models.DateTimeField(null=True)
    rejected_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="+"
    )
    rejected_at = models.DateTimeField(null=True)
    reject_reason = models.CharField(max_length=500, blank=True)

    class Meta:
        ordering = ["-id"]

    def __str__(self):
        return self.number


class PurchaseRequisitionLine(BaseModel):
    class Source(models.TextChoices):
        SHORTAGE = "SHORTAGE", "Shortage"
        LOW_STOCK = "LOW_STOCK", "Low stock"
        MANUAL = "MANUAL", "Manual"
        REQUESTED = "REQUESTED", "Requested by another module"

    requisition = models.ForeignKey(
        PurchaseRequisition, on_delete=models.PROTECT, related_name="lines"
    )
    item = models.ForeignKey(Item, on_delete=models.PROTECT, related_name="+")
    qty = models.DecimalField(max_digits=18, decimal_places=3)
    uom = models.CharField(max_length=16)
    required_by = models.DateField(null=True, blank=True)
    est_rate = models.BigIntegerField(null=True, blank=True)
    est_amount = models.BigIntegerField(null=True, blank=True)
    # Free text; RFQ suggestions come from ItemSupplier.
    suggested_supplier = models.CharField(max_length=120, blank=True)
    source = models.CharField(max_length=10, choices=Source.choices, default=Source.MANUAL)
    qty_ordered = models.DecimalField(max_digits=18, decimal_places=3, default=0)
    notes = models.CharField(max_length=255, blank=True)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return f"{self.requisition_id}/{self.pk}"


class PRLineShortage(BaseModel):
    """The shortages a line covers. Inactive once the shortage was handed back."""

    line = models.ForeignKey(
        PurchaseRequisitionLine, on_delete=models.PROTECT, related_name="shortages"
    )
    shortage_id = models.PositiveBigIntegerField()
    qty = models.DecimalField(max_digits=18, decimal_places=3)
    # Copied from the shortage so the requisition keeps its history.
    source_id = models.CharField(max_length=60)

    class Meta:
        ordering = ["id"]
        constraints = [
            models.UniqueConstraint(
                fields=["shortage_id"],
                condition=models.Q(is_active=True),
                name="purchase_shortage_in_one_requisition",
            )
        ]

    def __str__(self):
        return f"{self.source_id} {self.qty}"


class PRLineSource(BaseModel):
    """Generic cross-app request a line was raised for, so a shortfall WO/MR (or any
    other caller) can be traced back from the requisition, and a repeat call for the
    same ref can top up instead of duplicating. Inactive once merged into another line."""

    line = models.ForeignKey(
        PurchaseRequisitionLine, on_delete=models.PROTECT, related_name="sources"
    )
    source_type = models.CharField(max_length=30)
    source_id = models.CharField(max_length=60)
    source_line_id = models.CharField(max_length=60, blank=True, default="")
    qty = models.DecimalField(max_digits=18, decimal_places=3)

    class Meta:
        ordering = ["id"]
        constraints = [
            models.UniqueConstraint(
                fields=["source_type", "source_id", "source_line_id"],
                condition=models.Q(is_active=True),
                name="purchase_source_ref_in_one_line",
            )
        ]

    def __str__(self):
        return f"{self.source_type}:{self.source_id}:{self.source_line_id} {self.qty}"


class PurchaseRequisitionEvent(models.Model):
    requisition = models.ForeignKey(
        PurchaseRequisition, on_delete=models.PROTECT, related_name="events"
    )
    action = models.CharField(max_length=80)
    note = models.CharField(max_length=500, blank=True)
    by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="+"
    )
    at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return f"{self.requisition_id} {self.action}"


class Supplier(BaseModel):
    class Status(models.TextChoices):
        ACTIVE = "ACTIVE", "Active"
        ON_HOLD = "ON_HOLD", "On hold"
        BLACKLISTED = "BLACKLISTED", "Blacklisted"

    class Kind(models.TextChoices):
        MANUFACTURER = "Manufacturer"
        TRADER = "Trader"
        DISTRIBUTOR = "Distributor"
        SERVICE = "Service provider"

    code = models.CharField(max_length=20, unique=True)
    name = models.CharField(max_length=160)
    type = models.CharField(max_length=20, choices=Kind.choices, default=Kind.TRADER)
    # Names of the material types the supplier covers.
    categories = models.JSONField(default=list, blank=True)
    country = models.CharField(max_length=80, blank=True)
    city = models.CharField(max_length=80, blank=True)
    email = models.EmailField(blank=True)
    currency = models.ForeignKey(Currency, on_delete=models.PROTECT, related_name="+")
    payment_terms = models.CharField(max_length=40, blank=True)
    lead_time_days = models.PositiveIntegerField(default=0)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.ACTIVE)
    status_reason = models.CharField(max_length=255, blank=True)
    address = models.TextField(blank=True)
    trn = models.CharField(max_length=20, blank=True)
    trade_licence_no = models.CharField(max_length=60, blank=True)
    trade_licence_expiry = models.DateField(null=True, blank=True)
    # [{id, name, role, email, phone, primary}] and [{id, type, number, expiry, file_name}].
    contacts = models.JSONField(default=list, blank=True)
    documents = models.JSONField(default=list, blank=True)
    # Shown only with the `supplier.bank` permission.
    bank_name = models.CharField(max_length=120, blank=True)
    bank_account_name = models.CharField(max_length=120, blank=True)
    bank_iban = models.CharField(max_length=40, blank=True)
    bank_swift = models.CharField(max_length=20, blank=True)

    class Meta:
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(
                fields=["trn"], condition=~models.Q(trn=""), name="purchase_supplier_trn_unique"
            )
        ]

    def __str__(self):
        return f"{self.code} {self.name}"


class SupplierEvent(models.Model):
    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT, related_name="events")
    action = models.CharField(max_length=160)
    note = models.CharField(max_length=500, blank=True)
    by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="+"
    )
    at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return f"{self.supplier_id} {self.action}"


class ItemSupplier(BaseModel):
    """What a supplier sells us. `conversion` is stock units per purchase unit."""

    item = models.ForeignKey(Item, on_delete=models.PROTECT, related_name="+")
    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT, related_name="items")
    supplier_item_code = models.CharField(max_length=60, blank=True)
    purchase_uom = models.CharField(max_length=16)
    conversion = models.DecimalField(max_digits=18, decimal_places=6, default=1)
    # Minor units of `currency` (the supplier's own when empty), per purchase unit.
    last_price = models.BigIntegerField(null=True, blank=True)
    currency = models.ForeignKey(
        Currency, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    valid_till = models.DateField(null=True, blank=True)
    moq = models.DecimalField(max_digits=18, decimal_places=3, null=True, blank=True)
    lead_time_days = models.PositiveIntegerField(null=True, blank=True)
    preferred = models.BooleanField(default=False)

    class Meta:
        ordering = ["item_id", "-preferred", "id"]
        constraints = [
            models.UniqueConstraint(fields=["item", "supplier"], name="purchase_item_supplier"),
            models.UniqueConstraint(
                fields=["item"],
                condition=models.Q(preferred=True, is_active=True),
                name="purchase_one_preferred_supplier",
            ),
        ]

    def __str__(self):
        return f"{self.item_id}/{self.supplier_id}"


class RFQ(BaseModel):
    class Status(models.TextChoices):
        DRAFT = "DRAFT", "Draft"
        SENT = "SENT", "Sent"
        PARTLY_RECEIVED = "PARTLY_RECEIVED", "Partly received"
        ALL_RECEIVED = "ALL_RECEIVED", "All received"
        EVALUATED = "EVALUATED", "Evaluated"
        CLOSED = "CLOSED", "Closed"
        CANCELLED = "CANCELLED", "Cancelled"

    number = models.CharField(max_length=30, unique=True)
    title = models.CharField(max_length=160)
    reply_by = models.DateField()
    delivery_location = models.ForeignKey(
        Location, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    terms = models.TextField(blank=True)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.DRAFT)

    class Meta:
        ordering = ["-id"]

    def __str__(self):
        return self.number


class RFQLine(BaseModel):
    """Inactive once the PR line is free again (RFQ cancelled, or nobody quoted it)."""

    rfq = models.ForeignKey(RFQ, on_delete=models.PROTECT, related_name="lines")
    pr_line = models.ForeignKey(
        PurchaseRequisitionLine, on_delete=models.PROTECT, related_name="rfq_lines"
    )
    item = models.ForeignKey(Item, on_delete=models.PROTECT, related_name="+")
    qty = models.DecimalField(max_digits=18, decimal_places=3)
    uom = models.CharField(max_length=16)
    required_by = models.DateField(null=True, blank=True)

    class Meta:
        ordering = ["id"]
        constraints = [
            models.UniqueConstraint(
                fields=["pr_line"],
                condition=models.Q(is_active=True),
                name="purchase_pr_line_in_one_rfq",
            )
        ]

    def __str__(self):
        return f"{self.rfq_id}/{self.pk}"


class RFQSupplier(BaseModel):
    class Status(models.TextChoices):
        PENDING = "PENDING", "Pending"
        SENT = "SENT", "Sent"
        RECEIVED = "RECEIVED", "Received"
        NO_RESPONSE = "NO_RESPONSE", "No response"
        EXPIRED = "EXPIRED", "Expired"
        DECLINED = "DECLINED", "Declined"

    class Entry(models.TextChoices):
        MANUAL = "MANUAL", "Manual"
        EXCEL = "EXCEL", "Excel"
        LINK = "LINK", "Link"

    rfq = models.ForeignKey(RFQ, on_delete=models.PROTECT, related_name="suppliers")
    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT, related_name="+")
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.PENDING)
    sent_at = models.DateTimeField(null=True, blank=True)
    received_at = models.DateTimeField(null=True, blank=True)
    reminders_sent = models.PositiveIntegerField(default=0)
    entry_method = models.CharField(max_length=8, choices=Entry.choices, blank=True)
    quote_ref = models.CharField(max_length=60, blank=True)
    quote_date = models.DateField(null=True, blank=True)
    valid_until = models.DateField(null=True, blank=True)
    currency = models.ForeignKey(
        Currency, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    fx_rate_to_aed = models.DecimalField(max_digits=18, decimal_places=6, null=True, blank=True)
    payment_terms = models.CharField(max_length=40, blank=True)
    delivery_terms = models.CharField(max_length=80, blank=True)
    attachment = models.FileField(upload_to="rfq_quotes/%Y/%m/", blank=True)
    attachment_name = models.CharField(max_length=200, blank=True)
    entered_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        ordering = ["id"]
        constraints = [
            models.UniqueConstraint(fields=["rfq", "supplier"], name="purchase_rfq_supplier_once")
        ]

    def __str__(self):
        return f"{self.rfq_id}/{self.supplier_id}"


class RFQQuoteLine(BaseModel):
    rfq_supplier = models.ForeignKey(
        RFQSupplier, on_delete=models.PROTECT, related_name="quote_lines"
    )
    rfq_line = models.ForeignKey(RFQLine, on_delete=models.PROTECT, related_name="quotes")
    can_supply = models.BooleanField(default=True)
    # Minor units of the quote currency, per quoted unit.
    unit_price = models.BigIntegerField(null=True, blank=True)
    quoted_uom = models.CharField(max_length=16, blank=True)
    # Stock units in one quoted unit.
    conversion = models.DecimalField(max_digits=18, decimal_places=6, default=1)
    # Fils; four decimals so conversion does not blur close prices.
    price_aed_per_stock_uom = models.DecimalField(
        max_digits=18, decimal_places=4, null=True, blank=True
    )
    lead_time_days = models.PositiveIntegerField(null=True, blank=True)
    expected_delivery = models.DateField(null=True, blank=True)
    late_by_days = models.PositiveIntegerField(default=0)
    remarks = models.CharField(max_length=255, blank=True)

    class Meta:
        ordering = ["rfq_line_id", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["rfq_supplier", "rfq_line"], name="purchase_one_quote_per_line"
            )
        ]

    def __str__(self):
        return f"{self.rfq_supplier_id}/{self.rfq_line_id}"


class RFQSelection(BaseModel):
    rfq_line = models.ForeignKey(RFQLine, on_delete=models.PROTECT, related_name="selections")
    rfq_supplier = models.ForeignKey(
        RFQSupplier, on_delete=models.PROTECT, related_name="selections"
    )
    qty = models.DecimalField(max_digits=18, decimal_places=3)
    reason = models.CharField(max_length=500, blank=True)

    class Meta:
        ordering = ["rfq_line_id", "id"]

    def __str__(self):
        return f"{self.rfq_line_id} {self.qty}"


class RFQEvent(models.Model):
    rfq = models.ForeignKey(RFQ, on_delete=models.PROTECT, related_name="events")
    action = models.CharField(max_length=160)
    note = models.CharField(max_length=500, blank=True)
    by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="+"
    )
    at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return f"{self.rfq_id} {self.action}"


class PurchaseOrder(BaseModel):
    """Money is in minor units of `currency`; `total_aed` is in fils. Quantities on lines are in
    the purchase unit, with `stock_qty` in the item's base unit."""

    class Status(models.TextChoices):
        DRAFT = "DRAFT", "Draft"
        PENDING_APPROVAL = "PENDING_APPROVAL", "Pending approval"
        APPROVED = "APPROVED", "Approved"
        SENT = "SENT", "Sent"
        PARTIALLY_RECEIVED = "PARTIALLY_RECEIVED", "Partially received"
        RECEIVED = "RECEIVED", "Received"
        CLOSED = "CLOSED", "Closed"
        SHORT_CLOSED = "SHORT_CLOSED", "Short closed"
        CANCELLED = "CANCELLED", "Cancelled"

    # Quantities on these orders are still expected to arrive.
    ON_ORDER = (Status.APPROVED, Status.SENT, Status.PARTIALLY_RECEIVED)
    # Free to change.
    EDITABLE = (Status.DRAFT,)

    number = models.CharField(max_length=30, unique=True)
    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT, related_name="orders")
    buyer = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="+"
    )
    rfq = models.ForeignKey(RFQ, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    currency = models.ForeignKey(Currency, on_delete=models.PROTECT, related_name="+")
    fx_rate_to_aed = models.DecimalField(max_digits=18, decimal_places=6, default=1)
    payment_terms = models.CharField(max_length=40, blank=True)
    delivery_terms = models.CharField(max_length=80, blank=True)
    delivery_location = models.ForeignKey(
        Location, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    expected_delivery = models.DateField(null=True, blank=True)
    notes = models.TextField(blank=True)
    other_charges = models.BigIntegerField(default=0)
    subtotal = models.BigIntegerField(default=0)
    discount_total = models.BigIntegerField(default=0)
    vat_total = models.BigIntegerField(default=0)
    total = models.BigIntegerField(default=0)
    total_aed = models.BigIntegerField(default=0)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.DRAFT)
    revision_no = models.PositiveIntegerField(default=0)
    direct_reason = models.CharField(max_length=500, blank=True)
    reject_reason = models.CharField(max_length=500, blank=True)
    cancel_reason = models.CharField(max_length=500, blank=True)
    short_close_reason = models.CharField(max_length=500, blank=True)
    submitted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="+"
    )
    submitted_at = models.DateTimeField(null=True)
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="+"
    )
    approved_at = models.DateTimeField(null=True)
    sent_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="+"
    )
    sent_at = models.DateTimeField(null=True)
    cancelled_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="+"
    )
    cancelled_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ["-id"]

    def __str__(self):
        return self.number


class PurchaseOrderLine(BaseModel):
    class Vat(models.TextChoices):
        VAT5 = "VAT5", "VAT 5%"
        ZERO = "ZERO", "Zero rated"
        REVERSE_CHARGE = "REVERSE_CHARGE", "Reverse charge"

    po = models.ForeignKey(PurchaseOrder, on_delete=models.PROTECT, related_name="lines")
    pr_line = models.ForeignKey(
        PurchaseRequisitionLine, on_delete=models.PROTECT, related_name="po_lines"
    )
    rfq_selection = models.ForeignKey(
        RFQSelection, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    item = models.ForeignKey(Item, on_delete=models.PROTECT, related_name="+")
    supplier_item_code = models.CharField(max_length=60, blank=True)
    qty = models.DecimalField(max_digits=18, decimal_places=3)
    purchase_uom = models.CharField(max_length=16)
    # Stock units in one purchase unit.
    conversion = models.DecimalField(max_digits=18, decimal_places=6, default=1)
    stock_qty = models.DecimalField(max_digits=18, decimal_places=3)
    unit_price = models.BigIntegerField(default=0)
    discount_pct = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    vat_code = models.CharField(max_length=16, choices=Vat.choices, default=Vat.VAT5)
    net_amount = models.BigIntegerField(default=0)
    discount_amount = models.BigIntegerField(default=0)
    vat_amount = models.BigIntegerField(default=0)
    line_total = models.BigIntegerField(default=0)
    required_by = models.DateField(null=True, blank=True)
    expected_delivery = models.DateField(null=True, blank=True)
    late_by_days = models.PositiveIntegerField(default=0)
    # Stock units. `qty_received` is written by receiving only.
    qty_received = models.DecimalField(max_digits=18, decimal_places=3, default=0)
    closed_qty = models.DecimalField(max_digits=18, decimal_places=3, default=0)
    # Taken into usable stock by a GRN.
    qty_accepted = models.DecimalField(max_digits=18, decimal_places=3, default=0)
    # Received but failed inspection, so still owed by the supplier.
    qty_rejected = models.DecimalField(max_digits=18, decimal_places=3, default=0)
    # Stock units already counted as ordered on the requisition line.
    ordered_applied = models.DecimalField(max_digits=18, decimal_places=3, default=0)
    over_reason = models.CharField(max_length=255, blank=True)
    closed_reason = models.CharField(max_length=255, blank=True)

    class Meta:
        ordering = ["id"]

    @property
    def qty_balance(self):
        """Still to arrive; never negative, even after an over-delivery."""
        owed = self.stock_qty - self.qty_received + self.qty_rejected - self.closed_qty
        return max(owed, Decimal(0))

    def __str__(self):
        return f"{self.po_id}/{self.pk}"


class PurchaseOrderRevision(models.Model):
    """Revision 0 is the order as first approved; each amendment adds one."""

    po = models.ForeignKey(PurchaseOrder, on_delete=models.PROTECT, related_name="revisions")
    revision_no = models.PositiveIntegerField()
    snapshot = models.JSONField()
    change_summary = models.TextField(blank=True)
    changed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="+"
    )
    changed_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["revision_no"]
        constraints = [
            models.UniqueConstraint(fields=["po", "revision_no"], name="purchase_po_revision_once")
        ]

    def __str__(self):
        return f"{self.po_id} rev {self.revision_no}"


class PurchaseOrderEvent(models.Model):
    po = models.ForeignKey(PurchaseOrder, on_delete=models.PROTECT, related_name="events")
    action = models.CharField(max_length=160)
    note = models.CharField(max_length=500, blank=True)
    by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="+"
    )
    at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return f"{self.po_id} {self.action}"


def document_path(instance, filename):
    """`<owner type>/<document number>/<file name>`; storage keeps clashing names apart."""
    return f"{instance.owner_type.lower()}/{instance.owner_ref}/{get_valid_filename(filename)}"


class Document(BaseModel):
    """A file attached to a purchase document. Soft-deleted: the file itself is kept."""

    class Owner(models.TextChoices):
        RFQ = "RFQ", "RFQ"
        PO = "PO", "Purchase order"
        SUPPLIER = "SUPPLIER", "Supplier"
        RECEIPT = "RECEIPT", "Material receipt"
        INSPECTION = "INSPECTION", "Inspection"

    class Kind(models.TextChoices):
        QUOTATION = "QUOTATION", "Supplier quotation"
        RFQ_SENT = "RFQ_SENT", "RFQ as sent"
        EXCEL_TEMPLATE = "EXCEL_TEMPLATE", "Quote template"
        PO_PDF = "PO_PDF", "Purchase order PDF"
        OTHER = "OTHER", "Other"

    # System-made files; people may not delete them.
    GENERATED = (Kind.RFQ_SENT, Kind.EXCEL_TEMPLATE, Kind.PO_PDF)

    owner_type = models.CharField(max_length=10, choices=Owner.choices)
    owner_ref = models.CharField(max_length=30, db_index=True)
    doc_type = models.CharField(max_length=16, choices=Kind.choices, default=Kind.OTHER)
    file = models.FileField(upload_to=document_path, max_length=255)
    original_name = models.CharField(max_length=200)
    content_type = models.CharField(max_length=100, blank=True)
    size = models.PositiveBigIntegerField(default=0)
    supplier = models.ForeignKey(
        Supplier, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        ordering = ["-id"]
        indexes = [models.Index(fields=["owner_type", "owner_ref"])]

    def __str__(self):
        return f"{self.owner_ref} {self.original_name}"


class MaterialReceipt(BaseModel):
    """Goods arriving against one purchase order. Posting puts them in QC hold."""

    class Status(models.TextChoices):
        DRAFT = "DRAFT", "Draft"
        POSTED = "POSTED", "Posted"
        CANCELLED = "CANCELLED", "Cancelled"

    class Inspection(models.TextChoices):
        PENDING = "PENDING", "Pending"
        IN_PROGRESS = "IN_PROGRESS", "In progress"
        DONE = "DONE", "Done"

    number = models.CharField(max_length=30, unique=True)
    po = models.ForeignKey(PurchaseOrder, on_delete=models.PROTECT, related_name="receipts")
    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT, related_name="+")
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.DRAFT)
    inspection_status = models.CharField(
        max_length=12, choices=Inspection.choices, default=Inspection.PENDING
    )
    received_at = models.DateTimeField()
    received_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="+"
    )
    supplier_dn_no = models.CharField(max_length=60, blank=True)
    vehicle_no = models.CharField(max_length=30, blank=True)
    driver = models.CharField(max_length=80, blank=True)
    over_reason = models.CharField(max_length=255, blank=True)
    # The QC hold location the goods went into, set when posted.
    location = models.ForeignKey(
        Location, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    posted_at = models.DateTimeField(null=True, blank=True)
    cancel_reason = models.CharField(max_length=500, blank=True)

    class Meta:
        ordering = ["-id"]

    def __str__(self):
        return self.number


class MaterialReceiptLine(BaseModel):
    receipt = models.ForeignKey(MaterialReceipt, on_delete=models.PROTECT, related_name="lines")
    po_line = models.ForeignKey(
        PurchaseOrderLine, on_delete=models.PROTECT, related_name="receipt_lines"
    )
    item = models.ForeignKey(Item, on_delete=models.PROTECT, related_name="+")
    # In the order's purchase unit; `stock_qty` is the same amount in the item's base unit.
    qty = models.DecimalField(max_digits=18, decimal_places=3)
    purchase_uom = models.CharField(max_length=16)
    stock_qty = models.DecimalField(max_digits=18, decimal_places=3)
    batch = models.CharField(max_length=60, blank=True)
    packages = models.PositiveIntegerField(null=True, blank=True)
    net_weight = models.DecimalField(max_digits=18, decimal_places=3, null=True, blank=True)
    remarks = models.CharField(max_length=255, blank=True)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return f"{self.receipt_id}/{self.pk}"


class MaterialReceiptEvent(models.Model):
    receipt = models.ForeignKey(MaterialReceipt, on_delete=models.PROTECT, related_name="events")
    action = models.CharField(max_length=160)
    note = models.CharField(max_length=500, blank=True)
    by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="+"
    )
    at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["at", "id"]

    def __str__(self):
        return f"{self.receipt_id} {self.action}"


class InspectionParameter(LookupBase):
    """Something measured on incoming material, with the range that passes."""

    material_type = models.ForeignKey(MaterialType, on_delete=models.PROTECT, related_name="+")
    unit = models.CharField(max_length=20, blank=True)
    min_value = models.DecimalField(max_digits=12, decimal_places=3, null=True, blank=True)
    max_value = models.DecimalField(max_digits=12, decimal_places=3, null=True, blank=True)

    class Meta(LookupBase.Meta):
        pass


class Inspection(BaseModel):
    """Quality check of one material receipt. Moves no stock."""

    class Status(models.TextChoices):
        DRAFT = "DRAFT", "Draft"
        COMPLETED = "COMPLETED", "Completed"

    class Result(models.TextChoices):
        PASS = "PASS", "Pass"
        PARTIAL = "PARTIAL", "Partial"
        FAIL = "FAIL", "Fail"

    number = models.CharField(max_length=30, unique=True)
    receipt = models.OneToOneField(
        MaterialReceipt, on_delete=models.PROTECT, related_name="inspection"
    )
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.DRAFT)
    result = models.CharField(max_length=8, choices=Result.choices, blank=True)
    inspector = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    inspected_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-id"]

    def __str__(self):
        return self.number


class InspectionLine(BaseModel):
    inspection = models.ForeignKey(Inspection, on_delete=models.PROTECT, related_name="lines")
    receipt_line = models.ForeignKey(
        MaterialReceiptLine, on_delete=models.PROTECT, related_name="inspection_lines"
    )
    # In the receipt line's purchase unit; together they equal what was received.
    qty_accepted = models.DecimalField(max_digits=18, decimal_places=3, default=0)
    qty_rejected = models.DecimalField(max_digits=18, decimal_places=3, default=0)
    qty_hold = models.DecimalField(max_digits=18, decimal_places=3, default=0)
    mtc_attached = models.BooleanField(default=False)
    reason = models.CharField(max_length=255, blank=True)
    # [{parameter, name, unit, min, max, value, passed}] as they were when measured.
    results = models.JSONField(default=list, blank=True)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return f"{self.inspection_id}/{self.pk}"


class InspectionEvent(models.Model):
    inspection = models.ForeignKey(Inspection, on_delete=models.PROTECT, related_name="events")
    action = models.CharField(max_length=160)
    note = models.CharField(max_length=500, blank=True)
    by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="+"
    )
    at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["at", "id"]

    def __str__(self):
        return f"{self.inspection_id} {self.action}"


class PurchaseReturn(BaseModel):
    """Rejected goods waiting to go back to the supplier. Posting comes later."""

    class Status(models.TextChoices):
        DRAFT = "DRAFT", "Draft"
        POSTED = "POSTED", "Posted"

    number = models.CharField(max_length=30, unique=True)
    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT, related_name="+")
    po_line = models.ForeignKey(PurchaseOrderLine, on_delete=models.PROTECT, related_name="returns")
    inspection_line = models.ForeignKey(
        InspectionLine, on_delete=models.PROTECT, related_name="returns"
    )
    qty = models.DecimalField(max_digits=18, decimal_places=3)
    purchase_uom = models.CharField(max_length=16)
    stock_qty = models.DecimalField(max_digits=18, decimal_places=3)
    reason = models.CharField(max_length=255)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.DRAFT)
    posted_at = models.DateTimeField(null=True, blank=True)
    posted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        ordering = ["-id"]

    def __str__(self):
        return self.number


class GoodsReceiptNote(BaseModel):
    """Accepted goods moving from QC hold into a store. Read-only once posted."""

    class Status(models.TextChoices):
        DRAFT = "DRAFT", "Draft"
        POSTED = "POSTED", "Posted"

    class InvoiceMatch(models.TextChoices):
        PENDING = "PENDING", "Pending"

    number = models.CharField(max_length=30, unique=True)
    inspection = models.OneToOneField(Inspection, on_delete=models.PROTECT, related_name="grn")
    location = models.ForeignKey(Location, on_delete=models.PROTECT, related_name="+")
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.DRAFT)
    posted_at = models.DateTimeField(null=True, blank=True)
    posted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    # For the three-way match with the supplier's invoice, later.
    invoice_match_status = models.CharField(
        max_length=10, choices=InvoiceMatch.choices, default=InvoiceMatch.PENDING
    )
    # What posting locked: [{mr, line, sku, qty, uom, reservation, mr_status}].
    locks = models.JSONField(default=list, blank=True)

    class Meta:
        ordering = ["-id"]

    def __str__(self):
        return self.number


class GRNLine(BaseModel):
    grn = models.ForeignKey(GoodsReceiptNote, on_delete=models.PROTECT, related_name="lines")
    inspection_line = models.ForeignKey(
        InspectionLine, on_delete=models.PROTECT, related_name="grn_lines"
    )
    item = models.ForeignKey(Item, on_delete=models.PROTECT, related_name="+")
    # Base unit, and AED fils per base unit.
    qty = models.DecimalField(max_digits=18, decimal_places=3)
    batch = models.CharField(max_length=60, blank=True)
    unit_cost = models.BigIntegerField(default=0)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return f"{self.grn_id}/{self.pk}"
