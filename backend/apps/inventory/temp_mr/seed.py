"""TEMP: one material request per scenario. Run after the opening stock seed."""

import datetime

from django.db import transaction
from django.utils import timezone

from .. import services
from ..selectors import get_item
from .data import to_data
from .models import TempMaterialRequest

# number, demand ref, due in days, priority, [(item ref, qty, unit code)]
REQUESTS = [
    # Everything in stock.
    ("1001", "SO-26-0141", 6, "Normal", [("inv_001", "2", "TON"), ("inv_012", "100", "NOS")]),
    # Needs 4 t, 3 t free.
    ("1002", "SO-26-0142", 5, "High", [("inv_016", "4", "TON")]),
    # No stock at all.
    ("1003", "SO-26-0143", 12, "Normal", [("inv_009", "6", "TON")]),
    # Two requests competing for the same 640 flat bars.
    ("1004", "SO-26-0144", 4, "High", [("inv_014", "500", "NOS")]),
    ("1005", "REP-26-021", 9, "Low", [("inv_014", "300", "NOS")]),
    # Locked, then cancelled: its stock is released again.
    ("1006", "SO-26-0139", 3, "Normal", [("inv_032", "400", "LTR")]),
]


@transaction.atomic
def seed_temp_requests() -> int:
    created = 0
    today = timezone.localdate()
    for suffix, ref, due, priority, lines in REQUESTS:
        number = f"TEMP-MR-{suffix}"
        if TempMaterialRequest.objects.filter(number=number).exists():
            continue
        mr = TempMaterialRequest.objects.create(
            number=number,
            production_ref=f"TEMP-PRQ-{suffix}",
            demand_type="MTO" if ref.startswith("SO") else "MTS",
            demand_ref=ref,
            required_by=today + datetime.timedelta(days=due),
            priority=priority,
        )
        for item_ref, qty, uom in lines:
            mr.lines.create(item=get_item(item_ref), qty=qty, uom=uom)
        created += 1
        if suffix == "1006":
            services.process_material_request(to_data(mr))
            mr.status = TempMaterialRequest.Status.CANCELLED
            mr.save(update_fields=["status"])
            services.handle_mr_change(to_data(mr))
    return created


def process_temp_request(number: str) -> list[int]:
    """Process a temp request (safe to repeat); returns its PENDING_PURCHASE shortage ids."""
    from .. import services
    from ..models import Shortage, TempMaterialRequest
    from .data import to_data

    mr = TempMaterialRequest.objects.filter(number=number, status="OPEN").first()
    if mr is None:
        return []
    services.process_material_request(to_data(mr))
    return list(
        Shortage.objects.filter(
            source_id=number, status=Shortage.Status.PENDING_PURCHASE
        ).values_list("pk", flat=True)
    )
