from decimal import Decimal, InvalidOperation

from django.core.exceptions import ValidationError as ModelValidationError
from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.core.exceptions import DomainError, VersionConflict
from apps.core.services import audit

from ..models import EngineeringLock, StatusHistory
from ..signals import production_status_changed


def positive(value, field="quantity"):
    try:
        result = Decimal(str(value))
    except (InvalidOperation, TypeError, ValueError) as exc:
        raise ValidationError({field: "Enter a decimal quantity."}) from exc
    if not result.is_finite() or result <= 0:
        raise ValidationError({field: "Must be positive."})
    return result


def lock(instance, version=None):
    row = type(instance).objects.select_for_update().get(pk=instance.pk)
    if version is not None and row.version != version:
        raise VersionConflict(row.version)
    return row


def lock_item(item_id):
    # get_or_create handles a concurrent first insert with a savepoint.
    row, _ = EngineeringLock.objects.get_or_create(item_id=item_id)
    return EngineeringLock.objects.select_for_update().get(pk=row.pk)


def save(row, user):
    try:
        row.full_clean()
    except ModelValidationError as exc:
        raise ValidationError(exc.message_dict) from exc
    row.save(user=user)
    return row


def require_active(row, field):
    if not row.is_active:
        raise ValidationError({field: "This master is inactive."})


def transition(row, to, transitions, *, user, reason=""):
    # Call only after locking, within the caller's transaction.
    if not transaction.get_connection().in_atomic_block:
        raise RuntimeError("Transitions require a transaction.")
    allowed = transitions.get(row.status, set())
    if to not in allowed:
        raise DomainError(
            f"Cannot change {row.status} to {to}. Allowed: {', '.join(sorted(allowed)) or 'none'}.",
            code="invalid_transition",
            details={"current": row.status, "allowed": sorted(allowed)},
        )
    previous = row.status
    row.status = to
    row.save(user=user)
    history = StatusHistory(
        document_type=row._meta.model_name,
        document_id=row.pk,
        from_status=previous,
        to_status=to,
        reason=reason,
        user=user,
        at=timezone.now(),
    )
    history.save(user=user)
    audit(
        "production.status_changed",
        actor=user,
        target=row,
        metadata={"from": previous, "to": to, "reason": reason},
    )
    transaction.on_commit(
        lambda: production_status_changed.send_robust(
            sender=type(row),
            document_type=row._meta.model_name,
            document_id=row.pk,
            from_status=previous,
            to_status=to,
            reason=reason,
            user_id=user.pk if user else None,
        )
    )
    return row
