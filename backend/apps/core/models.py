"""Shared abstract models."""

from django.conf import settings
from django.db import models
from django.db.models.functions import Upper


class TimeStampedModel(models.Model):
    """Creation and modification timestamps for concrete models."""

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True


class BaseQuerySet(models.QuerySet):
    def active(self):
        return self.filter(is_active=True)

    def inactive(self):
        return self.filter(is_active=False)


class BaseModel(TimeStampedModel):
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="+",
        editable=False,
    )
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="+",
        editable=False,
    )
    is_active = models.BooleanField(default=True, db_index=True)
    version = models.PositiveIntegerField(default=1, editable=False)
    objects = BaseQuerySet.as_manager()

    class Meta:
        abstract = True

    def save(self, *args, user=None, **kwargs):
        inserting = self._state.adding
        if kwargs.get("update_fields") is not None and not kwargs["update_fields"]:
            return
        self.version = 1 if inserting else self.version + 1
        if user is not None:
            if inserting:
                self.created_by = user
            self.updated_by = user
        if kwargs.get("update_fields") is not None:
            fields = set(kwargs["update_fields"]) | {"version", "updated_at"}
            if user is not None:
                fields.add("updated_by")
            kwargs["update_fields"] = fields
        return super().save(*args, **kwargs)


class DocumentSequence(models.Model):
    prefix = models.CharField(max_length=10)
    year = models.PositiveSmallIntegerField()
    last_number = models.PositiveIntegerField(default=0)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["prefix", "year"], name="core_sequence_prefix_year")
        ]

    def __str__(self):
        return f"{self.prefix}-{self.year}: {self.last_number}"


class AppendOnlyQuerySet(models.QuerySet):
    def update(self, **kwargs):
        raise TypeError("Audit records are append-only.")

    def delete(self):
        raise TypeError("Audit records are append-only.")

    def bulk_update(self, objs, fields, batch_size=None):
        raise TypeError("Audit records are append-only.")

    def bulk_create(self, objs, *args, **kwargs):
        if kwargs.get("update_conflicts"):
            raise TypeError("Audit records are append-only.")
        return super().bulk_create(objs, *args, **kwargs)


class AuditLog(models.Model):
    class Action(models.TextChoices):
        LOGIN_SUCCESS = "login_success"
        LOGIN_FAILED = "login_failed"
        ACCOUNT_LOCKED = "account_locked"
        LOGOUT = "logout"
        LOGOUT_ALL = "logout_all"
        TOKEN_REUSE = "token_reuse_detected"
        MFA_ENABLED = "mfa_enabled"
        MFA_DISABLED = "mfa_disabled"
        MFA_FAILED = "mfa_failed"
        BACKUP_REGENERATED = "backup_codes_regenerated"
        PASSWORD_CHANGED = "password_changed"
        RESET_REQUESTED = "password_reset_requested"
        RESET_COMPLETED = "password_reset_completed"
        USER_INVITED = "user_invited"
        INVITE_ACCEPTED = "invite_accepted"
        ROLE_ASSIGNED = "role_assigned"
        ROLE_REMOVED = "role_removed"
        SESSION_REVOKED = "session_revoked"

    actor = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT)
    action = models.CharField(max_length=40, choices=Action.choices)
    target_type = models.CharField(max_length=80, blank=True)
    target_id = models.CharField(max_length=100, blank=True)
    ip = models.GenericIPAddressField(null=True)
    user_agent = models.CharField(max_length=512, blank=True)
    metadata = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)
    objects = AppendOnlyQuerySet.as_manager()

    def __str__(self):
        return f"{self._meta.label} {self.pk}"

    def save(self, *args, **kwargs):
        if not self._state.adding or kwargs.get("force_update") or kwargs.get("update_fields"):
            raise TypeError("Audit records are append-only.")
        # A newly constructed object with an existing PK must never become an UPDATE.
        kwargs["force_insert"] = True
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise TypeError("Audit records are append-only.")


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
        QC_HOLD = "QC_HOLD", "QC hold"
        WIP = "WIP", "Work in progress"
        SCRAP = "SCRAP", "Scrap"

    location_type = models.CharField(max_length=20, choices=Type.choices, default=Type.STORE)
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
