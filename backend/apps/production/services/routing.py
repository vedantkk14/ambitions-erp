from django.db import transaction
from django.db.models import Max
from rest_framework.exceptions import ValidationError

from ..integrations import catalog
from ..models import Routing, RoutingOperation
from .common import lock, lock_item, positive, require_active, save, transition

ALLOWED_TRANSITIONS = {"DRAFT": {"ACTIVE"}, "ACTIVE": {"ARCHIVED"}, "ARCHIVED": set()}


def draft(row):
    if row.status != "DRAFT":
        from apps.core.exceptions import DomainError

        raise DomainError("Only DRAFT documents can be edited.", code="invalid_transition")


def validate_operation(operation):
    require_active(operation.work_centre, "work_centre")
    if operation.default_machine_id:
        require_active(operation.default_machine, "default_machine")
        if operation.default_machine.work_centre_id != operation.work_centre_id:
            raise ValidationError({"default_machine": "Machine must belong to this work centre."})
    if operation.sequence <= 0 or operation.sequence % 10:
        raise ValidationError({"sequence": "Use positive multiples of 10."})
    positive(operation.run_minutes_per_unit, "run_minutes_per_unit")


@transaction.atomic
def write_routing(data, *, user, instance=None, version=None):
    if instance:
        row = lock(instance, version)
        draft(row)
        if "item" in data and data["item"].pk != row.item_id:
            raise ValidationError({"item": "Copy a new routing to change the item."})
    else:
        item = catalog.item(data["item"].pk, active=True, manufactured=True)
        lock_item(item.pk)
        revision = (Routing.objects.filter(item=item).aggregate(n=Max("revision"))["n"] or 0) + 1
        row = Routing(item=item, revision=revision)
    for key, value in data.items():
        setattr(row, key, value)
    return save(row, user)


@transaction.atomic
def write_operation(data, *, user, instance=None, version=None):
    parent = lock(data.get("routing") or instance.routing)
    draft(parent)
    row = lock(instance, version) if instance else RoutingOperation(routing=parent)
    if instance and data.get("routing", parent).pk != row.routing_id:
        raise ValidationError({"routing": "Cannot move an operation to another routing."})
    for key, value in data.items():
        setattr(row, key, value)
    validate_operation(row)
    return save(row, user)


@transaction.atomic
def activate_routing(routing, *, user, version=None):
    lock_item(routing.item_id)
    row = lock(routing, version)
    draft(row)
    require_active(row, "routing")
    catalog.item(row.item_id, active=True, manufactured=True)
    operations = list(row.operations.active().select_related("work_centre", "default_machine"))
    if not operations:
        raise ValidationError({"operations": "At least one operation is required."})
    for operation in operations:
        validate_operation(operation)
    for old in Routing.objects.select_for_update().filter(item_id=row.item_id, status="ACTIVE"):
        transition(old, "ARCHIVED", ALLOWED_TRANSITIONS, user=user)
    return transition(row, "ACTIVE", ALLOWED_TRANSITIONS, user=user)


@transaction.atomic
def copy_routing(routing, *, user):
    lock_item(routing.item_id)
    source = lock(routing)
    target = write_routing(
        {"item": source.item, "notes": source.notes, "effective_from": source.effective_from},
        user=user,
    )
    for operation in source.operations.active():
        data = {
            field: getattr(operation, field)
            for field in (
                "sequence",
                "name",
                "work_centre",
                "default_machine",
                "setup_minutes",
                "run_minutes_per_unit",
                "is_qc_point",
                "instructions",
            )
        }
        write_operation({**data, "routing": target}, user=user)
    return target
