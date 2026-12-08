"""Purchase requisitions. Quantities are in the item's base unit, money in fils."""

from django.conf import settings
from django.db import models

from apps.catalog.models import Item
from apps.core.models import BaseModel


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

    requisition = models.ForeignKey(
        PurchaseRequisition, on_delete=models.PROTECT, related_name="lines"
    )
    item = models.ForeignKey(Item, on_delete=models.PROTECT, related_name="+")
    qty = models.DecimalField(max_digits=18, decimal_places=3)
    uom = models.CharField(max_length=16)
    required_by = models.DateField(null=True, blank=True)
    est_rate = models.BigIntegerField(null=True, blank=True)
    est_amount = models.BigIntegerField(null=True, blank=True)
    # TODO Stage 4: becomes a FK once the backend has suppliers.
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
