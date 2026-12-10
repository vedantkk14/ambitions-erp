"""TEMP models; see the package docstring."""

from django.db import models

from apps.catalog.models import Item


class TempMaterialRequest(models.Model):
    class Status(models.TextChoices):
        OPEN = "OPEN", "Open"
        CANCELLED = "CANCELLED", "Cancelled"
        CLOSED = "CLOSED", "Closed"

    number = models.CharField(max_length=30, unique=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.OPEN)
    production_ref = models.CharField(max_length=60)
    demand_type = models.CharField(max_length=3)
    demand_ref = models.CharField(max_length=60)
    required_by = models.DateField()
    priority = models.CharField(max_length=10, default="Normal")

    class Meta:
        app_label = "inventory"
        ordering = ["number"]

    def __str__(self):
        return self.number


class TempMaterialRequestLine(models.Model):
    request = models.ForeignKey(TempMaterialRequest, on_delete=models.CASCADE, related_name="lines")
    item = models.ForeignKey(Item, on_delete=models.PROTECT, related_name="+")
    qty = models.DecimalField(max_digits=18, decimal_places=3)
    uom = models.CharField(max_length=16)  # unit code

    class Meta:
        app_label = "inventory"
        ordering = ["id"]

    def __str__(self):
        return f"{self.request} {self.item_id}"
