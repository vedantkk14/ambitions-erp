from django.db import transaction

from ..models import BOM, BOMLine, Routing, RoutingOperation
from .bom import graph_lock
from .common import lock
from .routing import draft


@transaction.atomic
def set_engineering_active(instance, active, *, version, user):
    graph_lock()
    if isinstance(instance, (BOMLine, RoutingOperation)):
        parent = lock(instance.bom if isinstance(instance, BOMLine) else instance.routing)
        draft(parent)
    row = lock(instance, version)
    if isinstance(row, (BOM, Routing)):
        draft(row)
    row.is_active = active
    row.save(user=user)
    return row
