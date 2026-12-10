"""Idempotent opening stock, run by `seed_dev` and `seed_inventory`."""

from decimal import Decimal

from apps.catalog.services import ensure_seed_item

from . import services

ORDER = 20

# Same rows as core's data migration, for databases where they have since been removed.
LOCATIONS = [
    {"code": "WH-A", "name": "Warehouse A · Raw materials", "location_type": "WAREHOUSE"},
    {"code": "WH-B", "name": "Warehouse B · Finished goods", "location_type": "WAREHOUSE"},
    {"code": "YARD", "name": "Open yard", "location_type": "STORE"},
    {"code": "STORE", "name": "Spares store", "location_type": "STORE"},
    {"code": "QC", "name": "QC Hold", "location_type": "QC_HOLD", "is_system": True},
]


def run(ctx):
    from .temp_mr.seed import seed_temp_requests

    created = services.seed_opening_stock() + seed_temp_requests()
    return {"created": created, "updated": 0}


def items():
    from .seed_data import ITEMS

    for ref, code, name, kind, spec, uom, cost, reorder, tracked, lots in ITEMS:
        item = ensure_seed_item(
            ref=ref,
            code=code,
            name=name,
            item_type=kind,
            uom=uom,
            specification=spec,
            cost=Decimal(cost),
        )
        yield item, Decimal(cost), Decimal(reorder) if reorder else None, tracked, lots
