"""The stock ledger and the balances derived from it.

The ledger is append-only: a mistake is corrected by posting another movement.
Write only through `services.post_movements`, which keeps balances in step.
"""

from django.conf import settings
from django.db import models
from django.utils import timezone

from apps.catalog.models import Item
from apps.core.models import Location, TimeStampedModel


class ItemStockSetting(TimeStampedModel):
    """Stock behaviour of a catalog item. An item without a row is not batch-tracked."""

    item = models.OneToOneField(Item, on_delete=models.PROTECT, related_name="stock_setting")
    batch_tracked = models.BooleanField(default=False)
    reorder_level = models.DecimalField(max_digits=18, decimal_places=3, null=True, blank=True)
    # Replenish up to this quantity (base unit) when stock falls below the reorder level.
    max_level = models.DecimalField(max_digits=18, decimal_places=3, null=True, blank=True)


class LedgerIsAppendOnly(Exception):
    pass


class MovementQuerySet(models.QuerySet):
    def update(self, **kwargs):
        raise LedgerIsAppendOnly("Stock movements cannot be edited.")

    def delete(self):
        raise LedgerIsAppendOnly("Stock movements cannot be deleted.")


class StockMovement(models.Model):
    class Type(models.TextChoices):
        OPENING = "OPENING", "Opening"
        GRN = "GRN", "Goods received"
        RECEIPT = "RECEIPT", "Material receipt"
        ISSUE = "ISSUE", "Material issue"
        FG_RECEIPT = "FG_RECEIPT", "Finished goods receipt"
        DISPATCH = "DISPATCH", "Dispatch"
        TRANSFER_OUT = "TRANSFER_OUT", "Transfer out"
        TRANSFER_IN = "TRANSFER_IN", "Transfer in"
        ADJUSTMENT = "ADJUSTMENT", "Adjustment"
        RETURN = "RETURN", "Return"
        RETURN_FROM_PRODUCTION = "RETURN_FROM_PRODUCTION", "Return from production"

    item = models.ForeignKey(Item, on_delete=models.PROTECT, related_name="stock_movements")
    location = models.ForeignKey(Location, on_delete=models.PROTECT, related_name="+")
    batch = models.CharField(max_length=60, blank=True, default="")
    # Signed, in the item's base unit.
    qty = models.DecimalField(max_digits=18, decimal_places=3)
    # AED fils per base unit.
    unit_cost = models.BigIntegerField(default=0)
    movement_type = models.CharField(max_length=24, choices=Type.choices)
    source_type = models.CharField(max_length=30)
    source_id = models.CharField(max_length=60)
    source_line_id = models.CharField(max_length=60, blank=True, default="")
    created_at = models.DateTimeField(default=timezone.now, editable=False, db_index=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="+",
    )

    objects = MovementQuerySet.as_manager()

    class Meta:
        ordering = ["created_at", "id"]
        indexes = [
            models.Index(fields=["item", "location", "created_at"], name="inventory_mv_item_loc"),
            models.Index(fields=["source_type", "source_id"], name="inventory_mv_source"),
        ]
        constraints = [
            models.CheckConstraint(condition=~models.Q(qty=0), name="inventory_mv_qty_nonzero"),
        ]

    def __str__(self):
        return f"{self.movement_type} {self.qty} ({self.source_id})"

    def save(self, *args, **kwargs):
        if not self._state.adding:
            raise LedgerIsAppendOnly("Stock movements cannot be edited.")
        kwargs["force_insert"] = True
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise LedgerIsAppendOnly("Stock movements cannot be deleted.")


class StockBalance(TimeStampedModel):
    item = models.ForeignKey(Item, on_delete=models.PROTECT, related_name="stock_balances")
    location = models.ForeignKey(Location, on_delete=models.PROTECT, related_name="+")
    batch = models.CharField(max_length=60, blank=True, default="")
    on_hand = models.DecimalField(max_digits=18, decimal_places=3, default=0)
    # Weighted average of the whole item (all locations), in fils per base unit.
    avg_cost = models.DecimalField(max_digits=18, decimal_places=6, default=0)

    class Meta:
        ordering = ["item_id", "location_id", "batch"]
        constraints = [
            models.UniqueConstraint(
                fields=["item", "location", "batch"], name="inventory_balance_lot_uniq"
            ),
            models.CheckConstraint(
                condition=models.Q(on_hand__gte=0), name="inventory_balance_not_negative"
            ),
        ]


class StockImport(TimeStampedModel):
    """One completed spreadsheet import."""

    file_name = models.CharField(max_length=255)
    size = models.PositiveIntegerField(default=0)
    ok_rows = models.PositiveIntegerField(default=0)
    failed_rows = models.PositiveIntegerField(default=0)
    skus = models.JSONField(default=list)
    error_csv = models.TextField(blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="+",
    )

    class Meta:
        ordering = ["-created_at", "-id"]


class Reservation(TimeStampedModel):
    """Stock held for one document line. Remaining = reserved - issued - released."""

    class Status(models.TextChoices):
        ACTIVE = "ACTIVE", "Active"
        PARTIALLY_ISSUED = "PARTIALLY_ISSUED", "Partially issued"
        ISSUED = "ISSUED", "Issued"
        RELEASED = "RELEASED", "Released"

    OPEN = (Status.ACTIVE, Status.PARTIALLY_ISSUED)

    number = models.CharField(max_length=30, unique=True)
    item = models.ForeignKey(Item, on_delete=models.PROTECT, related_name="reservations")
    qty_reserved = models.DecimalField(max_digits=18, decimal_places=3)
    qty_issued = models.DecimalField(max_digits=18, decimal_places=3, default=0)
    qty_released = models.DecimalField(max_digits=18, decimal_places=3, default=0)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.ACTIVE)
    # Generic reference to the requesting line; no foreign key into other apps.
    source_type = models.CharField(max_length=30)
    source_id = models.CharField(max_length=60)
    source_line_id = models.CharField(max_length=60)
    required_by = models.DateField(null=True, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="+",
    )
    released_reason = models.CharField(max_length=255, blank=True)
    released_at = models.DateTimeField(null=True, blank=True)
    released_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="+",
    )

    class Meta:
        ordering = ["-id"]
        indexes = [
            models.Index(
                fields=["source_type", "source_id", "source_line_id"], name="inventory_res_source"
            )
        ]

    def __str__(self):
        return self.number

    @property
    def remaining(self):
        return self.qty_reserved - self.qty_issued - self.qty_released


class ReservationLine(models.Model):
    """The lot a reservation is allocated from."""

    reservation = models.ForeignKey(Reservation, on_delete=models.PROTECT, related_name="lines")
    location = models.ForeignKey(Location, on_delete=models.PROTECT, related_name="+")
    batch = models.CharField(max_length=60, blank=True, default="")
    qty = models.DecimalField(max_digits=18, decimal_places=3)
    qty_issued = models.DecimalField(max_digits=18, decimal_places=3, default=0)
    qty_released = models.DecimalField(max_digits=18, decimal_places=3, default=0)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return f"{self.reservation} {self.qty}"

    @property
    def remaining(self):
        return self.qty - self.qty_issued - self.qty_released


class Shortage(TimeStampedModel):
    class Status(models.TextChoices):
        PENDING_PURCHASE = "PENDING_PURCHASE", "Pending purchase"
        IN_PR = "IN_PR", "In PR"
        ORDERED = "ORDERED", "Ordered"
        RECEIVED = "RECEIVED", "Received"
        CANCELLED = "CANCELLED", "Cancelled"

    CLOSED = (Status.RECEIVED, Status.CANCELLED)

    item = models.ForeignKey(Item, on_delete=models.PROTECT, related_name="shortages")
    # In the item's base unit; `uom` is that unit's label.
    qty = models.DecimalField(max_digits=18, decimal_places=3)
    uom = models.CharField(max_length=16)
    source_type = models.CharField(max_length=30)
    source_id = models.CharField(max_length=60)
    source_line_id = models.CharField(max_length=60)
    required_by = models.DateField(null=True, blank=True)
    priority = models.CharField(max_length=10, default="Normal")
    # MTO (against a sales order) or MTS (to stock).
    demand_type = models.CharField(max_length=3, blank=True)
    demand_ref = models.CharField(max_length=60, blank=True)
    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.PENDING_PURCHASE
    )
    pr_line_ref = models.CharField(max_length=60, blank=True)
    # The request stopped needing this while it was already in a purchase document.
    demand_dropped = models.BooleanField(default=False)
    expected_arrival = models.DateField(null=True, blank=True)
    will_be_late = models.BooleanField(null=True, blank=True)

    class Meta:
        ordering = ["required_by", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["source_type", "source_id", "source_line_id"],
                condition=~models.Q(status__in=["RECEIVED", "CANCELLED"]),
                name="inventory_one_open_shortage_per_line",
            )
        ]

    def __str__(self):
        return f"{self.source_id} {self.qty}"


# TEMP: stand-in for Production's material request. Delete at integration.
from .temp_mr.models import TempMaterialRequest, TempMaterialRequestLine  # noqa: E402, F401
