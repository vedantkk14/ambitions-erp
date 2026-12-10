"""D5: production dashboard — KPIs, a simple OEE, machine board and losses, from real data."""

from datetime import datetime, time
from decimal import Decimal

from django.db.models import Q, Sum
from django.db.models.functions import TruncDate, TruncHour
from django.utils import timezone

from ..models import JobCard, Machine, ProductionOutput, QCInspection, WorkOrder, WorkOrderOperation
from ..selectors import work_order_risk

HUNDRED = Decimal(100)


def _pct(numerator, denominator):
    if not denominator:
        return Decimal("0.00")
    return (numerator / denominator * HUNDRED).quantize(Decimal("0.01"))


def dashboard(*, date_from=None, date_to=None, shift=None, work_centre=None):
    # Corrections are negative ledger entries and must participate in every aggregate.
    outputs = ProductionOutput.objects.all()
    if date_from:
        outputs = outputs.filter(at__date__gte=date_from)
    if date_to:
        outputs = outputs.filter(at__date__lte=date_to)
    if shift:
        outputs = outputs.filter(shift=shift)
    if work_centre:
        outputs = outputs.filter(job_card__operation__work_centre=work_centre)

    totals = outputs.aggregate(g=Sum("good_base"), r=Sum("rejected_base"), s=Sum("scrap_base"))
    good = totals["g"] or Decimal(0)
    rejected = totals["r"] or Decimal(0)
    scrap = totals["s"] or Decimal(0)
    produced = good + rejected + scrap

    work_orders = WorkOrder.objects.exclude(status="DRAFT").exclude(status="CANCELLED")
    if work_centre:
        work_orders = work_orders.filter(operations__work_centre=work_centre).distinct()
    inspections = QCInspection.objects.filter(status="COMPLETED", work_order__in=work_orders)
    if date_from:
        inspections = inspections.filter(at__date__gte=date_from)
    if date_to:
        inspections = inspections.filter(at__date__lte=date_to)
    if shift:
        inspections = inspections.filter(work_order__in=work_orders.filter(job_cards__shift=shift))
    accepted = inspections.aggregate(q=Sum("accepted_base"))["q"] or Decimal(0)

    # "Plan for this period": scope planned_base to work orders whose planned window
    # overlaps the requested date range, instead of every non-draft/cancelled order ever
    # planned — otherwise "produced vs plan" compares a filtered numerator against an
    # all-time denominator and the headline card is meaningless for "Today"/"This week".
    period_work_orders = work_orders
    if date_to:
        period_work_orders = period_work_orders.filter(planned_start__date__lte=date_to)
    if date_from:
        period_work_orders = period_work_orders.filter(
            Q(planned_end__date__gte=date_from) | Q(planned_end__isnull=True)
        )
    planned = period_work_orders.aggregate(q=Sum("qty_base"))["q"] or Decimal(0)

    closed = list(work_orders.filter(status__in=["COMPLETED", "CLOSED"]))
    on_time = sum(
        1 for wo in closed if wo.actual_end and wo.planned_end and wo.actual_end <= wo.planned_end
    )
    on_time_pct = _pct(Decimal(on_time), Decimal(len(closed)))

    machines_qs = Machine.objects.active().select_related("work_centre")
    if work_centre:
        machines_qs = machines_qs.filter(work_centre=work_centre)
    machines = []
    downtime_seconds = Decimal(0)
    downtime_by_reason: dict[str, Decimal] = {}
    for machine in machines_qs:
        running_card = JobCard.objects.filter(machine=machine, status="RUNNING").first()
        open_log = machine.status_logs.filter(ended_at__isnull=True).first()
        machines.append(
            {
                "machine_id": machine.pk,
                "code": machine.code,
                "name": machine.name,
                "work_centre_name": machine.work_centre.name,
                "status": machine.status,
                "current_job_card": running_card.number if running_card else None,
                "current_operators": (
                    list(running_card.operators.values_list("full_name", flat=True))
                    if running_card
                    else []
                ),
                "status_since": open_log.started_at if open_log else None,
                "status_reason": open_log.reason.name if open_log and open_log.reason else None,
            }
        )
        logs = machine.status_logs.filter(to_status="BREAKDOWN")
        if date_from:
            logs = logs.filter(started_at__date__gte=date_from)
        if date_to:
            logs = logs.filter(started_at__date__lte=date_to)
        for log in logs:
            ended = log.ended_at or timezone.now()
            seconds = Decimal(str((ended - log.started_at).total_seconds()))
            downtime_seconds += seconds
            reason_name = log.reason.name if log.reason else "Unspecified"
            prior = downtime_by_reason.get(reason_name, Decimal(0))
            downtime_by_reason[reason_name] = prior + seconds

    operations = WorkOrderOperation.objects.filter(status="DONE")
    if work_centre:
        operations = operations.filter(work_centre=work_centre)
    if date_from:
        operations = operations.filter(actual_end__date__gte=date_from)
    if date_to:
        operations = operations.filter(actual_end__date__lte=date_to)
    standard_seconds = Decimal(0)
    actual_seconds = Decimal(0)
    for operation in operations.select_related("work_order"):
        standard_seconds += operation.run_minutes_per_unit * operation.work_order.qty_base * 60
        if operation.actual_start and operation.actual_end:
            actual_seconds += Decimal(
                str((operation.actual_end - operation.actual_start).total_seconds())
            )
    window_seconds = actual_seconds + downtime_seconds
    availability_pct = (
        _pct(window_seconds - downtime_seconds, window_seconds)
        if window_seconds
        else Decimal("100.00")
    )
    performance_pct = (
        min(_pct(standard_seconds, actual_seconds), HUNDRED) if actual_seconds else Decimal("0.00")
    )
    quality_pct = _pct(accepted, produced) if produced else Decimal("0.00")
    oee_pct = (availability_pct * performance_pct * quality_pct / Decimal(10000)).quantize(
        Decimal("0.01")
    )

    at_risk = []
    open_orders = work_orders.exclude(
        status__in=["COMPLETED", "CLOSED", "CANCELLED"]
    ).select_related("item", "item__base_uom", "production_request")
    for wo in open_orders:
        reasons = work_order_risk(wo)
        # An on-hold order belongs on this list even with no active risk reason of its own.
        if reasons or wo.status == "ON_HOLD":
            at_risk.append(
                {
                    "work_order_id": wo.pk,
                    "number": wo.number,
                    "status": wo.status,
                    "reasons": reasons,
                    "item_code": wo.item.code,
                    "item_name": wo.item.name,
                    "qty_base": wo.qty_base,
                    "qty_accepted_base": wo.qty_accepted_base,
                    "uom_code": wo.item.base_uom.code,
                    "uom_decimals": wo.item.base_uom.decimals,
                    "required_by": wo.production_request.required_by,
                }
            )

    losses = []
    for row in (
        outputs.exclude(rejected_reason=None)
        .values("rejected_reason__name")
        .annotate(qty_base=Sum("rejected_base"))
    ):
        losses.append(
            {
                "reason": row["rejected_reason__name"],
                "category": "REJECTION",
                "qty_base": row["qty_base"] or Decimal(0),
            }
        )
    for row in (
        outputs.exclude(scrap_reason=None)
        .values("scrap_reason__name")
        .annotate(qty_base=Sum("scrap_base"))
    ):
        losses.append(
            {
                "reason": row["scrap_reason__name"],
                "category": "SCRAP",
                "qty_base": row["qty_base"] or Decimal(0),
            }
        )

    output_per_day = [
        {
            "date": row["date"],
            "good_base": row["good_base"] or Decimal(0),
            "rejected_base": row["rejected_base"] or Decimal(0),
            "scrap_base": row["scrap_base"] or Decimal(0),
        }
        for row in (
            outputs.annotate(date=TruncDate("at"))
            .values("date")
            .annotate(
                good_base=Sum("good_base"),
                rejected_base=Sum("rejected_base"),
                scrap_base=Sum("scrap_base"),
            )
            .order_by("date")
        )
    ]

    # A single-day range gets an hourly chart (so "Today" shows real intra-day bars
    # instead of one flat daily total); any wider range stays daily, same as output_per_day.
    single_day = bool(date_from and date_to and date_from == date_to)
    granularity = "hour" if single_day else "day"
    if single_day:
        output_series = [
            {
                "bucket_start": row["bucket"],
                "good_base": row["good_base"] or Decimal(0),
                "rejected_base": row["rejected_base"] or Decimal(0),
                "scrap_base": row["scrap_base"] or Decimal(0),
            }
            for row in (
                outputs.annotate(bucket=TruncHour("at"))
                .values("bucket")
                .annotate(
                    good_base=Sum("good_base"),
                    rejected_base=Sum("rejected_base"),
                    scrap_base=Sum("scrap_base"),
                )
                .order_by("bucket")
            )
        ]
    else:
        output_series = [
            {
                "bucket_start": timezone.make_aware(datetime.combine(row["date"], time.min)),
                "good_base": row["good_base"],
                "rejected_base": row["rejected_base"],
                "scrap_base": row["scrap_base"],
            }
            for row in output_per_day
        ]

    downtime = [
        {"reason": reason, "minutes": (seconds / Decimal(60)).quantize(Decimal("0.1"))}
        for reason, seconds in downtime_by_reason.items()
    ]
    downtime.sort(key=lambda row: row["minutes"], reverse=True)

    return {
        "planned_base": planned,
        "good_base": good,
        "rejected_base": rejected,
        "scrap_base": scrap,
        "accepted_base": accepted,
        "rejection_pct": _pct(rejected, produced) if produced else Decimal("0.00"),
        "scrap_pct": _pct(scrap, produced) if produced else Decimal("0.00"),
        "on_time_pct": on_time_pct,
        "availability_pct": availability_pct,
        "performance_pct": performance_pct,
        "quality_pct": quality_pct,
        "oee_pct": oee_pct,
        "machines": machines,
        "at_risk_work_orders": at_risk,
        "losses": losses,
        "downtime": downtime,
        "downtime_total_minutes": (downtime_seconds / Decimal(60)).quantize(Decimal("0.1")),
        "output_per_day": output_per_day,
        "granularity": granularity,
        "output_series": output_series,
    }
