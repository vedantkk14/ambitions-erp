"""Shared abstract models."""

from django.conf import settings
from django.db import models


class TimeStampedModel(models.Model):
    """Creation and modification timestamps for concrete models."""

    # TODO: full BaseModel with created_by, updated_by, is_active, version in the next task.
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True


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
