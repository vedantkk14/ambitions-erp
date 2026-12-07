"""Public write boundary for security audit records. Never pass secrets as metadata."""

import re
from ipaddress import ip_address
from zoneinfo import ZoneInfo

from django.conf import settings
from django.db import IntegrityError, transaction
from django.utils import timezone

from .exceptions import VersionConflict
from .models import AuditLog, DocumentSequence
from .numbering import DOCUMENT_PREFIXES


@transaction.atomic
def versioned_update(instance_or_model, pk, *, expected_version, changes: dict, user):
    """Lock and re-read a row before applying a client's version precondition."""
    model = instance_or_model if isinstance(instance_or_model, type) else type(instance_or_model)
    protected = {
        "pk",
        model._meta.pk.name,
        "version",
        "created_at",
        "created_by",
        "created_by_id",
        "updated_at",
        "updated_by",
        "updated_by_id",
    }
    if protected.intersection(changes):
        raise ValueError("Audit fields, primary keys and version cannot be assigned directly.")
    row = model.objects.select_for_update().get(pk=pk)
    if row.version != expected_version:
        raise VersionConflict(row.version)
    relations = {}
    for key, value in changes.items():
        if model._meta.get_field(key).many_to_many:
            relations[key] = value
        else:
            setattr(row, key, value)
    row.save(user=user)
    for key, value in relations.items():
        getattr(row, key).set(value)
    return row


def set_active(instance, active: bool, *, expected_version, user):
    return versioned_update(
        instance,
        instance.pk,
        expected_version=expected_version,
        changes={"is_active": active},
        user=user,
    )


def next_number(prefix: str, *, on_date=None, width=4) -> str:
    """Allocate a PostgreSQL-serialized document number.

    Call inside the same transaction that saves the document, so a rollback
    rolls the counter back too and does not burn a number.
    """
    if not isinstance(prefix, str) or not re.fullmatch(r"[A-Z]{2,5}", prefix):
        raise ValueError("Prefix must contain two to five uppercase letters.")
    if prefix not in DOCUMENT_PREFIXES:
        raise ValueError("Unknown document prefix.")
    if isinstance(width, bool) or not isinstance(width, int) or not 1 <= width <= 20:
        raise ValueError("Width must be an integer between 1 and 20.")
    year = (on_date or timezone.localdate(timezone=ZoneInfo("Asia/Dubai"))).year
    with transaction.atomic():
        try:
            sequence = DocumentSequence.objects.select_for_update().get(prefix=prefix, year=year)
        except DocumentSequence.DoesNotExist:
            try:
                # Keep a concurrent unique-key failure inside its own savepoint.
                with transaction.atomic():
                    sequence = DocumentSequence.objects.create(prefix=prefix, year=year)
            except IntegrityError:
                sequence = DocumentSequence.objects.select_for_update().get(
                    prefix=prefix, year=year
                )
        sequence.last_number += 1
        sequence.save(update_fields=["last_number"])
        return f"{prefix}-{year}-{sequence.last_number:0{width}d}"


def client_ip(request):
    if request is None:
        return None
    remote = request.META.get("REMOTE_ADDR", "")
    count = settings.TRUSTED_PROXY_COUNT
    if count > 0:
        chain = request.META.get("HTTP_X_FORWARDED_FOR", "").split(",") + [remote]
        if len(chain) > count:
            remote = chain[-count - 1].strip()
    try:
        return str(ip_address(remote))
    except ValueError:
        return None


def audit(action, actor=None, request=None, target=None, metadata=None):
    return AuditLog.objects.create(
        actor=actor,
        action=action,
        target_type=target._meta.label if target is not None else "",
        target_id=str(target.pk) if target is not None else "",
        ip=client_ip(request),
        user_agent=request.META.get("HTTP_USER_AGENT", "")[:512] if request else "",
        metadata=metadata or {},
    )
