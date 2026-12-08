"""Idempotent production-only development fixtures; never create catalog data."""

from datetime import time
from decimal import Decimal

from .integrations import catalog
from .models import Machine, Operator, ReasonCode, Routing, Shift, WorkCentre, WorkingCalendar
from .services import masters, routing

ORDER = 50


def run(ctx):
    created = 0

    def ensure(model, lookup, data):
        nonlocal created
        row = model.objects.filter(**lookup).first()
        if row is None:
            row = masters.write_master(model, {**lookup, **data}, user=ctx.user)
            created += 1
        return row

    shifts = [
        ensure(
            Shift,
            {"code": code},
            {
                "name": f"Shift {code}",
                "start_time": time(start),
                "end_time": time(end),
                "break_minutes": 30,
            },
        )
        for code, start, end in [("A", 6, 14), ("B", 14, 22), ("C", 22, 6)]
    ]
    ensure(WorkingCalendar, {}, {"working_weekdays": [0, 1, 2, 3, 4], "active_shifts": shifts})
    specifications = [
        ("WD", "Wire Drawing", "WIRE_DRAWING"),
        ("CL", "Chain Link Weaving", "WEAVING"),
        ("WM", "Welded Mesh", "WELDING"),
        ("PVC", "PVC Coating", "COATING"),
        ("CB", "Cutting & Bending", "CUTTING"),
        ("PAL", "Palisade Fabrication", "FABRICATION"),
        ("GAB", "Gabion Assembly", "FABRICATION"),
        ("PK", "Packing", "PACKING"),
    ]
    centres = []
    for code, name, kind in specifications:
        centre = ensure(WorkCentre, {"code": code}, {"name": name})
        centres.append(centre)
        for index in range(1, 3):
            ensure(
                Machine,
                {"code": f"{code}-{index:02}"},
                {
                    "name": f"{name} {index}",
                    "work_centre": centre,
                    "machine_type": kind,
                },
            )
    for index in range(10):
        centre = centres[index % len(centres)]
        ensure(
            Operator,
            {"employee_code": f"PRD-{index + 1:03}"},
            {
                "full_name": f"Demo Operator {index + 1:02}",
                "primary_work_centre": centre,
                "shift": shifts[index % 3],
                "skills": [centre, centres[-1]],
            },
        )
    for category, _ in ReasonCode.Category.choices:
        ensure(
            ReasonCode,
            {"category": category, "code": "OTHER"},
            {
                "name": f"Other {category.lower()}",
                "requires_note": True,
            },
        )
    for code, centre in [("CLF-24", centres[1]), ("WMP-20", centres[2]), ("GAB-211", centres[6])]:
        item = (
            catalog.items().filter(code=code, is_active=True, item_type__can_produce=True).first()
        )
        if item is None:
            ctx.stdout.write(f"WARNING: skipping routing/BOM: catalog item {code} is missing.")
            continue
        if not Routing.objects.filter(item=item).exists():
            document = routing.write_routing(
                {"item": item, "notes": "Development example"}, user=ctx.user
            )
            routing.write_operation(
                {
                    "routing": document,
                    "sequence": 10,
                    "name": centre.name,
                    "work_centre": centre,
                    "run_minutes_per_unit": Decimal("1"),
                },
                user=ctx.user,
            )
            routing.activate_routing(document, user=ctx.user)
            created += 2
        ctx.stdout.write(
            f"WARNING: BOM for {code} skipped: no agreed raw-wire catalog seed/conversion."
        )
    return {"created": created, "updated": 0}
