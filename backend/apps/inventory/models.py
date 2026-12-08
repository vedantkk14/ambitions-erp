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
        ISSUE = "ISSUE", "Material issue"
        FG_RECEIPT = "FG_RECEIPT", "Finished goods receipt"
        DISPATCH = "DISPATCH", "Dispatch"
        TRANSFER_OUT = "TRANSFER_OUT", "Transfer out"
        TRANSFER_IN = "TRANSFER_IN", "Transfer in"
        ADJUSTMENT = "ADJUSTMENT", "Adjustment"
        RETURN = "RETURN", "Return"

    item = models.ForeignKey(Item, on_delete=models.PROTECT, related_name="stock_movements")
    location = models.ForeignKey(Location, on_delete=models.PROTECT, related_name="+")
    batch = models.CharField(max_length=60, blank=True, default="")
    # Signed, in the item's base unit.
    qty = models.DecimalField(max_digits=18, decimal_places=3)
    # AED fils per base unit.
    unit_cost = models.BigIntegerField(default=0)
    movement_type = models.CharField(max_length=16, choices=Type.choices)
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
