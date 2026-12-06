"""Shared abstract models."""

from django.db import models


class TimeStampedModel(models.Model):
    """Creation and modification timestamps for concrete models."""

    # TODO: full BaseModel with created_by, updated_by, is_active, version in the next task.
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True
