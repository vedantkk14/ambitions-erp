"""Shared abstract models."""

from django.conf import settings
from django.db import models
from django.db.models.functions import Upper


class TimeStampedModel(models.Model):
    """Creation and modification timestamps for concrete models."""

    # TODO: full BaseModel with created_by, updated_by, is_active, version in the next task.
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True


class LookupBase(TimeStampedModel):
    """Abstract master/lookup record. See AGENTS.md "Masters" for the rules around it.

    Every FK that points at a lookup must use ``on_delete=PROTECT``.
    Subclasses list immutable-for-system-records fields in ``protected_fields``.
    """

    protected_fields: tuple[str, ...] = ("code",)

    code = models.CharField(max_length=40)
    name = models.CharField(max_length=120)
    description = models.TextField(blank=True)
    sort_order = models.PositiveIntegerField(default=0)
    is_active = models.BooleanField(default=True)
    is_default = models.BooleanField(default=False)
    is_system = models.BooleanField(default=False)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="+",
    )
    version = models.PositiveIntegerField(default=1)

    class Meta:
        abstract = True
        ordering = ["sort_order", "name", "id"]
        constraints = [
            models.UniqueConstraint(Upper("code"), name="%(app_label)s_%(class)s_code_ci_uniq"),
            models.UniqueConstraint(
                fields=["is_default"],
                condition=models.Q(is_default=True),
                name="%(app_label)s_%(class)s_single_default",
            ),
        ]

    def __str__(self):
        return f"{self.code} - {self.name}"

    def save(self, *args, **kwargs):
        self.code = (self.code or "").strip().upper()
        super().save(*args, **kwargs)


class Currency(LookupBase):
    """ISO 4217 currency. `rate_to_aed` is how many AED one unit is worth."""

    symbol = models.CharField(max_length=8, blank=True)
    rate_to_aed = models.DecimalField(max_digits=18, decimal_places=6)
    rate_updated_at = models.DateTimeField(null=True, blank=True)

    class Meta(LookupBase.Meta):
        verbose_name_plural = "currencies"


class Country(LookupBase):
    capital = models.CharField(max_length=120, blank=True)
    dial_code = models.CharField(max_length=8, blank=True)
    internet_code = models.CharField(max_length=8, blank=True)
    currency = models.ForeignKey(
        Currency, on_delete=models.PROTECT, null=True, blank=True, related_name="countries"
    )

    class Meta(LookupBase.Meta):
        verbose_name_plural = "countries"


class StateCounty(LookupBase):
    country = models.ForeignKey(Country, on_delete=models.PROTECT, related_name="states")

    class Meta(LookupBase.Meta):
        verbose_name = "state/county"
        verbose_name_plural = "states/counties"


class Location(LookupBase):
    """A company office, store or warehouse."""

    class Type(models.TextChoices):
        ORGANISATION = "ORGANISATION", "Organisation"
        STORE = "STORE", "Store"
        WAREHOUSE = "WAREHOUSE", "Warehouse"

    location_type = models.CharField(max_length=20, choices=Type.choices, default=Type.ORGANISATION)
    warehouse_name = models.CharField(max_length=120, blank=True)
    contact_number = models.CharField(max_length=30, blank=True)
    contact_number_2 = models.CharField(max_length=30, blank=True)
    email = models.EmailField(blank=True)
    fax = models.CharField(max_length=30, blank=True)
    country = models.ForeignKey(
        Country, on_delete=models.PROTECT, null=True, blank=True, related_name="locations"
    )
    state = models.ForeignKey(
        StateCounty, on_delete=models.PROTECT, null=True, blank=True, related_name="locations"
    )
    division = models.CharField(max_length=120, blank=True)
    address_line1 = models.CharField(max_length=200, blank=True)
    address_line2 = models.CharField(max_length=200, blank=True)
    address_line3 = models.CharField(max_length=200, blank=True)
    po_box = models.CharField(max_length=20, blank=True)
    postal_code = models.CharField(max_length=20, blank=True)
    company_name = models.CharField(max_length=200, blank=True)
    location_number = models.PositiveIntegerField(default=0)
