"""Items, units of measurement, item/material types, and storage conditions.

Masters here follow `core.LookupBase`. Any FK to them must use on_delete=PROTECT.
"""

from decimal import Decimal

from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.db.models import F
from django.db.models.functions import Greatest, Least, Upper

from apps.core.models import LookupBase, TimeStampedModel


class ItemType(LookupBase):
    is_stocked = models.BooleanField(default=True)
    can_purchase = models.BooleanField(default=True)
    can_sell = models.BooleanField(default=False)
    can_produce = models.BooleanField(default=False)


class MaterialType(LookupBase):
    pass


class StorageCondition(LookupBase):
    handling_notes = models.TextField(blank=True)


class UnitOfMeasure(LookupBase):
    class Category(models.TextChoices):
        WEIGHT = "weight", "Weight"
        LENGTH = "length", "Length"
        AREA = "area", "Area"
        VOLUME = "volume", "Volume"
        COUNT = "count", "Count"

    symbol = models.CharField(max_length=16)
    category = models.CharField(max_length=10, choices=Category.choices)
    decimals = models.PositiveSmallIntegerField(
        default=2, validators=[MinValueValidator(0), MaxValueValidator(4)]
    )


class UomConversion(TimeStampedModel):
    """1 `from_uom` = `factor` x `to_uom`. One row per pair, usable in either direction."""

    from_uom = models.ForeignKey(UnitOfMeasure, on_delete=models.PROTECT, related_name="+")
    to_uom = models.ForeignKey(UnitOfMeasure, on_delete=models.PROTECT, related_name="+")
    factor = models.DecimalField(
        max_digits=18, decimal_places=6, validators=[MinValueValidator(Decimal("0.000001"))]
    )
    version = models.PositiveIntegerField(default=1)

    class Meta:
        ordering = ["from_uom__code", "to_uom__code"]
        constraints = [
            models.CheckConstraint(
                condition=~models.Q(from_uom=F("to_uom")), name="catalog_uomconv_distinct"
            ),
            models.CheckConstraint(
                condition=models.Q(factor__gt=0), name="catalog_uomconv_factor_positive"
            ),
            models.UniqueConstraint(
                Least("from_uom", "to_uom"),
                Greatest("from_uom", "to_uom"),
                name="catalog_uomconv_pair_uniq",
            ),
        ]


class Item(TimeStampedModel):
    """A product or service. `ref` is the stable string id used by documents and clients."""

    ref = models.CharField(max_length=60, unique=True, editable=False)
    code = models.CharField(max_length=40)
    name = models.CharField(max_length=160)
    specification = models.TextField(blank=True)
    item_type = models.ForeignKey(ItemType, on_delete=models.PROTECT, related_name="items")
    material_type = models.ForeignKey(
        MaterialType, on_delete=models.PROTECT, null=True, blank=True, related_name="items"
    )
    base_uom = models.ForeignKey(UnitOfMeasure, on_delete=models.PROTECT, related_name="+")
    sales_uom = models.ForeignKey(UnitOfMeasure, on_delete=models.PROTECT, related_name="+")
    storage_condition = models.ForeignKey(
        StorageCondition, on_delete=models.PROTECT, null=True, blank=True, related_name="items"
    )
    unit_price = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    unit_cost = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    is_active = models.BooleanField(default=True)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        ordering = ["code"]
        constraints = [
            models.UniqueConstraint(Upper("code"), name="catalog_item_code_ci_uniq"),
            models.CheckConstraint(
                condition=models.Q(unit_price__gte=0) & models.Q(unit_cost__gte=0),
                name="catalog_item_amounts_positive",
            ),
        ]

    def __str__(self):
        return f"{self.code} - {self.name}"
