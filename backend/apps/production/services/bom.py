"""BOM lifecycle and exact Decimal explosion, rounded once at the leaf boundary."""

from collections import defaultdict
from decimal import ROUND_CEILING, ROUND_HALF_UP, Decimal, localcontext

from django.db import connection, transaction
from django.db.models import Max
from rest_framework.exceptions import ValidationError

from ..contracts import Requirement
from ..exceptions import NoActiveBOM
from ..integrations import catalog
from ..models import BOM, BOMLine
from .common import lock, lock_item, positive, require_active, save, transition
from .routing import ALLOWED_TRANSITIONS, draft


def graph_lock():
    # Serialize graph changes across different parent items, preventing concurrent A->B/B->A.
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(%s)", [71640123])


def base_storage(qty):
    value = qty.quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)
    if value <= 0:
        raise ValidationError({"quantity": "Converted quantity is below storage precision."})
    return value


def validate_header(row):
    item = catalog.item(row.item_id, active=True, manufactured=True)
    row.qty_base = base_storage(
        catalog.convert(
            positive(row.base_quantity, "base_quantity"), item, row.base_uom_id, active=True
        )
    )
    if row.routing_id and (row.routing.item_id != row.item_id or not row.routing.is_active):
        raise ValidationError({"routing": "Routing must be active data for the same item."})


def validate_line(row):
    if row.component_id == row.bom.item_id:
        raise ValidationError({"component": "An item cannot consume itself."})
    item = catalog.item(row.component_id, active=True, component=True)
    row.qty_base = base_storage(
        catalog.convert(positive(row.quantity), item, row.uom_id, active=True)
    )
    pct = Decimal(row.scrap_pct)
    if not pct.is_finite() or not 0 <= pct < 100:
        raise ValidationError({"scrap_pct": "Use a percentage from 0 up to, but below, 100."})
    if row.operation_sequence is not None:
        if (
            not row.bom.routing_id
            or not row.bom.routing.operations.active()
            .filter(sequence=row.operation_sequence)
            .exists()
        ):
            raise ValidationError(
                {"operation_sequence": "Operation must exist in the BOM routing."}
            )


def check_graph(root, replacement=None):
    """Substitute this draft at its parent item while walking active child BOMs."""
    children = list(root.lines.active())
    if replacement is not None:
        children = [line for line in children if line.pk != replacement.pk] + [replacement]

    def visit(item_id, path, depth):
        if item_id in path:
            raise ValidationError({"component": f"BOM cycle detected: {(*path, item_id)}."})
        if depth > 10:
            raise ValidationError({"component": "Maximum BOM depth is 10."})
        if item_id == root.item_id:
            lines = children
        else:
            child = BOM.objects.filter(item_id=item_id, status="ACTIVE", is_active=True).first()
            lines = list(child.lines.active()) if child else []
        for line in lines:
            visit(line.component_id, (*path, item_id), depth + 1)

    visit(root.item_id, (), 0)


@transaction.atomic
def write_bom(data, *, user, instance=None, version=None):
    graph_lock()
    if instance:
        row = lock(instance, version)
        draft(row)
        if "item" in data and data["item"].pk != row.item_id:
            raise ValidationError({"item": "Copy a new BOM to change the item."})
    else:
        item = catalog.item(data["item"].pk, active=True, manufactured=True)
        lock_item(item.pk)
        revision = (BOM.objects.filter(item=item).aggregate(n=Max("revision"))["n"] or 0) + 1
        row = BOM(item=item, revision=revision)
    for key, value in data.items():
        setattr(row, key, value)
    validate_header(row)
    if row.pk:
        # Changing the linked routing must not orphan existing operation references.
        for line in row.lines.active():
            line.bom = row
            validate_line(line)
    return save(row, user)


@transaction.atomic
def write_line(data, *, user, instance=None, version=None):
    graph_lock()
    parent = lock(data.get("bom") or instance.bom)
    draft(parent)
    row = lock(instance, version) if instance else BOMLine(bom=parent)
    if instance and data.get("bom", parent).pk != row.bom_id:
        raise ValidationError({"bom": "Cannot move a line to another BOM."})
    for key, value in data.items():
        setattr(row, key, value)
    row.bom = parent
    validate_line(row)
    check_graph(parent, row)
    return save(row, user)


@transaction.atomic
def activate_bom(bom, *, user, version=None):
    graph_lock()
    lock_item(bom.item_id)
    row = lock(bom, version)
    draft(row)
    require_active(row, "bom")
    validate_header(row)
    if row.routing_id and row.routing.status != "ACTIVE":
        raise ValidationError({"routing": "The linked routing must be ACTIVE."})
    lines = list(row.lines.active())
    if not lines:
        raise ValidationError({"lines": "At least one line is required."})
    for line in lines:
        validate_line(line)
    check_graph(row)
    for old in BOM.objects.select_for_update().filter(item_id=row.item_id, status="ACTIVE"):
        transition(old, "ARCHIVED", ALLOWED_TRANSITIONS, user=user)
    return transition(row, "ACTIVE", ALLOWED_TRANSITIONS, user=user)


@transaction.atomic
def copy_bom(bom, *, user):
    graph_lock()
    lock_item(bom.item_id)
    source = lock(bom)
    data = {
        field: getattr(source, field)
        for field in (
            "item",
            "base_quantity",
            "base_uom",
            "routing",
            "effective_from",
            "notes",
        )
    }
    target = write_bom(data, user=user)
    for line in source.lines.active():
        data = {
            field: getattr(line, field)
            for field in (
                "sequence",
                "component",
                "quantity",
                "uom",
                "scrap_pct",
                "operation_sequence",
                "notes",
            )
        }
        write_line({**data, "bom": target}, user=user)
    return target


def explode_bom(item_id, qty, uom_id=None, *, bom_id=None, multi_level=False):
    item = catalog.item(item_id)
    quantity = catalog.convert(positive(qty), item, uom_id or item.base_uom_id)
    root = (
        BOM.objects.filter(pk=bom_id, item_id=item_id).first()
        if bom_id
        else BOM.objects.filter(item_id=item_id, status="ACTIVE", is_active=True).first()
    )
    if root is None:
        raise NoActiveBOM()
    totals = defaultdict(Decimal)
    details = {}

    def walk(bom, requested, path, level):
        if level > 10 or bom.item_id in path:
            raise ValidationError({"component": "BOM cycle or maximum depth exceeded."})
        parent = catalog.item(bom.item_id)
        denominator = catalog.convert(bom.base_quantity, parent, bom.base_uom_id)
        for line in bom.lines.active().select_related("component__base_uom"):
            component = catalog.item(line.component_id)
            need = (
                requested
                / denominator
                * catalog.convert(line.quantity, component, line.uom_id)
                * (1 + line.scrap_pct / Decimal(100))
            )
            child = (
                BOM.objects.filter(item_id=component.pk, status="ACTIVE", is_active=True).first()
                if multi_level
                else None
            )
            next_path = (*path, bom.item_id)
            if child:
                walk(child, need, next_path, level + 1)
            else:
                # Preserve operation attribution; aggregate repeated components within it.
                key = (component.pk, line.operation_sequence)
                totals[key] += need
                details.setdefault(key, (component, level, (*next_path, component.pk)))

    with localcontext() as context:
        context.prec = 50
        walk(root, quantity, (), 1)
        return [
            Requirement(
                item_id=key[0],
                item_code=details[key][0].code,
                qty_base=value.quantize(
                    Decimal(1).scaleb(-details[key][0].base_uom.decimals), rounding=ROUND_CEILING
                ),
                uom_id=details[key][0].base_uom_id,
                operation_sequence=key[1],
                level=details[key][1],
                path=details[key][2],
            )
            for key, value in sorted(
                totals.items(), key=lambda entry: (entry[0][0], entry[0][1] or 0)
            )
        ]
