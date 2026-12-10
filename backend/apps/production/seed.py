"""Idempotent production-only development fixtures; never create catalog data.

The masters/BOM section below runs always. The connected demand chain (requests,
work orders, job cards, material requests, output, rejections, QC) only runs with
`seed_dev --demo`, matching the `ctx.options["demo"]` convention other apps use.
"""

from datetime import time, timedelta
from decimal import Decimal

from django.utils import timezone

from .integrations import catalog, inventory
from .models import (
    BOM,
    JobCard,
    Machine,
    Operator,
    ProductionRequest,
    QCChecklistParameter,
    ReasonCode,
    Routing,
    Shift,
    WorkCentre,
    WorkingCalendar,
    WorkOrder,
)
from .services import bom as bom_service
from .services import (
    execution,
    masters,
    materials,
    output,
    planning,
    qc,
    routing,
    workflow,
)
from .services import requests as requests_service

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

    # Routings + BOMs for the three items with existing demo routings. The raw
    # materials/packaging below were added to apps.catalog for this purpose;
    # @SHRI please review (see the comment in catalog/services.py).
    item_centres = {"CLF-24": centres[1], "WMP-20": centres[2], "GAB-211": centres[6]}
    routings = {}
    for code, centre in item_centres.items():
        item = (
            catalog.items().filter(code=code, is_active=True, item_type__can_produce=True).first()
        )
        if item is None:
            ctx.stdout.write(f"WARNING: skipping routing/BOM: catalog item {code} is missing.")
            continue
        active_routing = Routing.objects.filter(item=item, status="ACTIVE").first()
        if active_routing is None:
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
            active_routing = Routing.objects.get(pk=document.pk)
        routings[code] = (item, active_routing)

    wire_pvc4 = catalog.items().filter(code="RM-WIRE-PVC4").first()
    wire_gi4 = catalog.items().filter(code="RM-WIRE-GI4").first()
    wire_znal27 = catalog.items().filter(code="RM-WIRE-ZNAL27").first()
    strap = catalog.items().filter(code="RM-STRAP").first()
    bom_lines = {
        "CLF-24": [(wire_pvc4, Decimal("0.4200")), (strap, Decimal("0.0200"))],
        "WMP-20": [(wire_gi4, Decimal("3.8000")), (strap, Decimal("0.1000"))],
        "GAB-211": [(wire_znal27, Decimal("9.5000")), (strap, Decimal("0.2000"))],
    }
    boms = {}
    for code, (item, active_routing) in routings.items():
        existing_bom = BOM.objects.filter(item=item, status="ACTIVE").first()
        if existing_bom is None:
            lines = [line for line in bom_lines[code] if line[0] is not None]
            if len(lines) < len(bom_lines[code]):
                ctx.stdout.write(
                    f"WARNING: BOM for {code} skipped: a raw-material item is missing."
                )
                continue
            document = bom_service.write_bom(
                {
                    "item": item,
                    "base_quantity": Decimal("1"),
                    "base_uom": item.base_uom,
                    "routing": active_routing,
                    "notes": "Development example",
                },
                user=ctx.user,
            )
            for component, qty in lines:
                bom_service.write_line(
                    {
                        "bom": document,
                        "component": component,
                        "quantity": qty,
                        "uom": component.base_uom,
                        "operation_sequence": 10,
                        "scrap_pct": Decimal("2"),
                    },
                    user=ctx.user,
                )
            bom_service.activate_bom(document, user=ctx.user)
            created += 2
            existing_bom = BOM.objects.get(pk=document.pk)
        boms[code] = existing_bom

    if not ctx.options.get("demo"):
        return {"created": created, "updated": 0}

    # ---- Connected demand chain (--demo only) -------------------------------
    today = timezone.localdate()

    def machine_of(centre):
        return Machine.objects.filter(work_centre=centre, is_active=True).order_by("code").first()

    def operator_of(centre):
        return Operator.objects.filter(skills=centre, is_active=True).first()

    cl_machine, cl_operator = machine_of(centres[1]), operator_of(centres[1])
    wm_machine, wm_operator = machine_of(centres[2]), operator_of(centres[2])
    gab_machine, gab_operator = machine_of(centres[6]), operator_of(centres[6])
    shift_a = shifts[0]
    downtime_reason = ReasonCode.objects.get(category="DOWNTIME", code="OTHER")
    rejection_reason = ReasonCode.objects.get(category="REJECTION", code="OTHER")

    # One checklist so QC inspections have something real to show.
    clf_item = routings.get("CLF-24", (None, None))[0]
    if clf_item and not QCChecklistParameter.objects.filter(item_type=clf_item.item_type).exists():
        QCChecklistParameter(
            item_type=clf_item.item_type,
            parameter="Wire diameter",
            method="Caliper",
            min_value=Decimal("3.8"),
            max_value=Decimal("4.2"),
            unit="mm",
            mandatory=True,
            sequence=10,
        ).save(user=ctx.user)
        QCChecklistParameter(
            item_type=clf_item.item_type,
            parameter="Coating surface finish",
            method="Visual",
            mandatory=False,
            sequence=20,
        ).save(user=ctx.user)
        created += 2

    def ensure_demo_request(tag, item, qty, days_offset, notes_suffix):
        nonlocal created
        row = ProductionRequest.objects.filter(notes__startswith=f"[{tag}]").first()
        if row is None:
            row = requests_service.create_request(
                source_type="MTS",
                source_id=0,
                source_line_id=None,
                item_id=item.pk,
                qty=qty,
                uom_id=item.base_uom_id,
                required_by=today + timedelta(days=days_offset),
                notes=f"[{tag}] {notes_suffix}",
                user=ctx.user,
            )
            created += 1
        return row

    def issue_all(mr):
        for line in mr.lines.filter(reserved_base__gt=0):
            available = line.reserved_base - line.issued_base
            if available > 0:
                materials.issue_material(line, available, user=ctx.user)

    # A: unplanned demand, future due date.
    if "CLF-24" in routings:
        ensure_demo_request(
            "DEMO-PRQ-A",
            routings["CLF-24"][0],
            Decimal("500"),
            10,
            "Stock replenishment ahead of expected demand.",
        )

    # B: planned but not released, already past its required-by date (late).
    if "WMP-20" in routings:
        req_b = ensure_demo_request(
            "DEMO-PRQ-B",
            routings["WMP-20"][0],
            Decimal("200"),
            -2,
            "Replenish welded mesh panel stock.",
        )
        if req_b.status == "NEW":
            planning.plan_request(
                req_b,
                [{"qty": Decimal("200"), "machine_overrides": {10: wm_machine.pk}}],
                user=ctx.user,
            )
            created += 1

    # C: released, running, paused on a machine breakdown, then resumed.
    # (Material is fully reserved here: a single-operation routing's only
    # operation must be short-free to release at all, so the shortage/PR
    # demo lives separately in scenario G below, which stays unreleased.)
    if "GAB-211" in routings and gab_machine and gab_operator:
        req_c = ensure_demo_request(
            "DEMO-PRQ-C",
            routings["GAB-211"][0],
            Decimal("300"),
            5,
            "Gabion basket order for site works.",
        )
        if req_c.status == "NEW":
            planning.plan_request(
                req_c,
                [{"qty": Decimal("300"), "machine_overrides": {10: gab_machine.pk}}],
                user=ctx.user,
            )
            created += 1
        wo_c = WorkOrder.objects.filter(production_request=req_c).first()
        if wo_c and wo_c.status == "PLANNED":
            mr_c = materials.create_material_request(wo_c, user=ctx.user)
            inventory.FAKE_STOCK[wire_znal27.pk] = Decimal("100000")
            inventory.FAKE_STOCK[strap.pk] = Decimal("100000")
            materials.check_and_reserve(mr_c, user=ctx.user)
            execution.release_work_order(wo_c, user=ctx.user)
            created += 1
        wo_c = WorkOrder.objects.filter(production_request=req_c).first()
        jc_c = JobCard.objects.filter(work_order=wo_c, is_rework=False).first() if wo_c else None
        if jc_c and jc_c.status == "READY":
            jc_c = execution.assign_job_card(
                jc_c, machine=gab_machine, operators=[gab_operator], shift=shift_a, user=ctx.user
            )
            jc_c = execution.start_job_card(jc_c, user=ctx.user)
            jc_c = execution.pause_job_card(
                jc_c,
                reason_code=downtime_reason,
                note="Demo: scheduled maintenance check",
                user=ctx.user,
            )
            masters.set_machine_status(gab_machine, "AVAILABLE", user=ctx.user)
            execution.resume_job_card(jc_c, user=ctx.user)
            created += 1

    # G: planned and material-checked but not released; one fully-reserved
    # line and one short line with a purchase requisition auto-raised.
    if "GAB-211" in routings and gab_machine:
        req_g = ensure_demo_request(
            "DEMO-PRQ-G",
            routings["GAB-211"][0],
            Decimal("120"),
            4,
            "Second gabion batch, awaiting a wire delivery.",
        )
        if req_g.status == "NEW":
            planning.plan_request(
                req_g,
                [{"qty": Decimal("120"), "machine_overrides": {10: gab_machine.pk}}],
                user=ctx.user,
            )
            created += 1
        wo_g = WorkOrder.objects.filter(production_request=req_g).first()
        if wo_g and wo_g.status == "PLANNED":
            mr_g = materials.create_material_request(wo_g, user=ctx.user)
            if not mr_g.lines.filter(status="RESERVED").exists():
                inventory.FAKE_STOCK[wire_znal27.pk] = Decimal("20")
                inventory.FAKE_STOCK[strap.pk] = Decimal("100000")
                materials.check_and_reserve(mr_g, user=ctx.user)
                created += 1

    # D: released, run to completion, fully accepted at final QC (no rejects).
    if "CLF-24" in routings and cl_machine and cl_operator:
        req_d = ensure_demo_request(
            "DEMO-PRQ-D",
            routings["CLF-24"][0],
            Decimal("400"),
            3,
            "Chain link fence order, full run.",
        )
        if req_d.status == "NEW":
            planning.plan_request(
                req_d,
                [{"qty": Decimal("400"), "machine_overrides": {10: cl_machine.pk}}],
                user=ctx.user,
            )
            created += 1
        wo_d = WorkOrder.objects.filter(production_request=req_d).first()
        if wo_d and wo_d.status == "PLANNED":
            mr_d = materials.create_material_request(wo_d, user=ctx.user)
            inventory.FAKE_STOCK[wire_pvc4.pk] = Decimal("100000")
            inventory.FAKE_STOCK[strap.pk] = Decimal("100000")
            materials.check_and_reserve(mr_d, user=ctx.user)
            execution.release_work_order(wo_d, user=ctx.user)
            issue_all(mr_d)
            created += 1
        wo_d = WorkOrder.objects.filter(production_request=req_d).first()
        jc_d = JobCard.objects.filter(work_order=wo_d, is_rework=False).first() if wo_d else None
        if jc_d and jc_d.status == "READY":
            jc_d = execution.assign_job_card(
                jc_d, machine=cl_machine, operators=[cl_operator], shift=shift_a, user=ctx.user
            )
            jc_d = execution.start_job_card(jc_d, user=ctx.user)
            output.record_output(
                jc_d, good=Decimal("400"), shift=shift_a, note="Demo full run", user=ctx.user
            )
            execution.complete_job_card(jc_d, user=ctx.user)
            created += 1
        wo_d = WorkOrder.objects.filter(production_request=req_d).first()
        if wo_d and wo_d.status == "IN_PROGRESS" and not wo_d.qc_inspections.exists():
            inspection = qc.create_qc_inspection(wo_d, Decimal("400"), user=ctx.user)
            results = list(inspection.results.all())
            payload = [
                {
                    "result_id": result.pk,
                    "value": "4.0" if i == 0 else "surface marks",
                    "passed": i == 0,
                }
                for i, result in enumerate(results)
            ]
            qc.complete_qc_inspection(
                inspection,
                payload,
                accepted=Decimal("400"),
                rework=Decimal("0"),
                scrap=Decimal("0"),
                user=ctx.user,
            )
            created += 1

    # F: a rejection disposed into both rework and scrap, for the Rejections
    # queue and a Rework-labelled job card, left pending final QC.
    if "WMP-20" in routings and wm_machine and wm_operator:
        req_f = ensure_demo_request(
            "DEMO-PRQ-F",
            routings["WMP-20"][0],
            Decimal("60"),
            6,
            "Small welded mesh batch for a rejection-handling example.",
        )
        if req_f.status == "NEW":
            planning.plan_request(
                req_f,
                [{"qty": Decimal("60"), "machine_overrides": {10: wm_machine.pk}}],
                user=ctx.user,
            )
            created += 1
        wo_f = WorkOrder.objects.filter(production_request=req_f).first()
        if wo_f and wo_f.status == "PLANNED":
            mr_f = materials.create_material_request(wo_f, user=ctx.user)
            inventory.FAKE_STOCK[wire_gi4.pk] = Decimal("100000")
            inventory.FAKE_STOCK[strap.pk] = Decimal("100000")
            materials.check_and_reserve(mr_f, user=ctx.user)
            execution.release_work_order(wo_f, user=ctx.user)
            issue_all(mr_f)
            created += 1
        wo_f = WorkOrder.objects.filter(production_request=req_f).first()
        jc_f = JobCard.objects.filter(work_order=wo_f, is_rework=False).first() if wo_f else None
        if jc_f and jc_f.status == "READY":
            jc_f = execution.assign_job_card(
                jc_f, machine=wm_machine, operators=[wm_operator], shift=shift_a, user=ctx.user
            )
            jc_f = execution.start_job_card(jc_f, user=ctx.user)
            output_f = output.record_output(
                jc_f,
                good=Decimal("50"),
                rejected=Decimal("10"),
                shift=shift_a,
                rejected_reason=rejection_reason,
                note="Demo output with a rejection",
                user=ctx.user,
            )
            output.dispose_rejection(
                output_f,
                Decimal("6"),
                "REWORK",
                reason="Wire tension out of spec",
                rework_operation=jc_f.operation,
                user=ctx.user,
            )
            output.dispose_rejection(
                output_f,
                Decimal("4"),
                "SCRAP",
                reason="Unrecoverable defect",
                user=ctx.user,
            )
            execution.complete_job_card(jc_f, user=ctx.user)
            created += 1

    # E: planned, then put on hold (status history + "needs attention" example).
    if "WMP-20" in routings:
        req_e = ensure_demo_request(
            "DEMO-PRQ-E",
            routings["WMP-20"][0],
            Decimal("150"),
            7,
            "Paused while the customer confirms final quantity.",
        )
        if req_e.status == "NEW":
            planning.plan_request(
                req_e,
                [
                    {
                        "qty": Decimal("150"),
                        "machine_overrides": {10: wm_machine.pk if wm_machine else None},
                    }
                ],
                user=ctx.user,
            )
            created += 1
        req_e = ProductionRequest.objects.get(pk=req_e.pk)
        if req_e.status == "PLANNED":
            workflow.hold_request(
                req_e, reason="Customer asked to pause this order.", user=ctx.user
            )
            created += 1

    return {"created": created, "updated": 0}
