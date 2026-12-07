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
