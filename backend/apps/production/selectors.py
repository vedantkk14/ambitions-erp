"""Production-owned read helpers."""

from decimal import Decimal


def machine_status_since(machine):
    return (
        machine.status_logs.filter(ended_at__isnull=True)
        .values_list("started_at", flat=True)
        .first()
        or machine.created_at
    )


def engineering_reasons(request):
    reasons = []
    if request.bom_id is None:
        reasons.append("active BOM missing")
    if request.routing_id is None:
        reasons.append("active routing missing")
    if (
        request.bom_id
        and request.routing_id
        and request.bom.routing_id not in {None, request.routing_id}
    ):
        reasons.append("BOM routing does not match request routing")
    return reasons


def work_order_risk(work_order):
    from zoneinfo import ZoneInfo

    from django.db import models
    from django.utils import timezone

    from .models import MachineBooking, MaterialRequest

    reasons = []
    if work_order.status in {"CLOSED", "CANCELLED"}:
        return reasons
    if (
        work_order.planned_end
        and timezone.localdate(work_order.planned_end, ZoneInfo("Asia/Dubai"))
        > work_order.production_request.required_by
    ):
        reasons.append("planned end after required date")
    reasons.extend(
        MachineBooking.objects.active()
        .filter(
            wo_operation__work_order=work_order,
            at_risk=True,
            period__endswith__gt=timezone.now(),
        )
        .values_list("risk_reason", flat=True)
    )
    mr = MaterialRequest.objects.filter(work_order=work_order).first()
    if (
        mr is not None
        and mr.lines.filter(reserved_base__lt=models.F("required_base"), purchase_ref="").exists()
    ):
        reasons.append("material is short without an open purchase requisition")
    return list(dict.fromkeys(reasons))


def pending_qc_qty(work_order):
    from django.db.models import Max, Sum

    from .models import ProductionOutput, QCInspection

    last_sequence = work_order.operations.aggregate(m=Max("sequence"))["m"]
    if last_sequence is None:
        return Decimal(0)
    produced = ProductionOutput.objects.filter(
        job_card__work_order=work_order, job_card__operation__sequence=last_sequence
    ).aggregate(g=Sum("good_base"))["g"] or Decimal(0)
    inspected = QCInspection.objects.filter(work_order=work_order).exclude(
        status="CANCELLED"
    ).aggregate(q=Sum("qty_base"))["q"] or Decimal(0)
    return produced - inspected


def request_risk(request):
    from zoneinfo import ZoneInfo

    from django.utils import timezone

    if request.status in {"COMPLETED", "CANCELLED", "SHORT_CLOSED"}:
        return []
    reasons = engineering_reasons(request)
    if request.required_by < timezone.localdate(timezone=ZoneInfo("Asia/Dubai")):
        reasons.append("required date already passed")
    if request.status == "ON_HOLD":
        reasons.append("production request is on hold")
    for work_order in request.work_orders.exclude(status="CANCELLED"):
        reasons.extend(work_order_risk(work_order))
    return list(dict.fromkeys(reasons))
