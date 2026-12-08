"""Atomic, user/endpoint-scoped 24-hour response replay, including concurrent submits."""

import hashlib
import json
from datetime import timedelta

from django.core.serializers.json import DjangoJSONEncoder
from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from apps.core.exceptions import DomainError

from ..models import IdempotencyRecord


def digest(value):
    return hashlib.sha256(
        json.dumps(value, cls=DjangoJSONEncoder, sort_keys=True).encode()
    ).hexdigest()


@transaction.atomic
def replay(request, callback):
    key = request.headers.get("Idempotency-Key")
    if not key:
        return callback()
    if len(key) > 200 or not key.strip():
        raise ValidationError({"Idempotency-Key": "Use 1 to 200 nonblank characters."})
    request_hash = digest(request.data)
    row, created = IdempotencyRecord.objects.get_or_create(
        key=key,
        user=request.user,
        endpoint=request.path,
        defaults={"request_hash": request_hash},
    )
    row = IdempotencyRecord.objects.select_for_update().get(pk=row.pk)
    expired = row.created_at < timezone.now() - timedelta(hours=24)
    if not created and not expired:
        if row.request_hash != request_hash:
            raise DomainError(
                "Idempotency key was used for a different payload.", code="idempotency_conflict"
            )
        return Response(row.response, status=row.response_status)
    response = callback()
    if response.status_code >= 400:
        transaction.set_rollback(True)
        return response
    row.response = json.loads(json.dumps(response.data, cls=DjangoJSONEncoder))
    row.response_status = response.status_code
    row.response_hash = digest(row.response)
    row.request_hash = request_hash
    if expired:
        row.created_at = timezone.now()
    row.save(user=request.user)
    return response
