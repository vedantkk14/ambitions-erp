"""Numbers for the Enquiry Dashboard: KPIs, trends and breakdowns. All dates are Dubai dates."""

from datetime import date, timedelta

from django.db.models import Count, Exists, OuterRef
from django.db.models.functions import TruncDate, TruncMonth
from django.utils import timezone

from . import enquiry_services as services
from .models import Enquiry, EnquirySource, EnquiryStatus, Quotation

WINDOW_DAYS = 90
TREND_DAYS = 30
TREND_MONTHS = 6
TOP_SOURCES = 8


def _change_pct(current: int, previous: int):
    return None if previous == 0 else round((current - previous) / previous * 100)


def _rate(part: int, whole: int):
    return None if whole == 0 else part / whole * 100


def _month_start(day: date, back: int = 0) -> date:
    index = day.year * 12 + day.month - 1 - back
    return date(index // 12, index % 12 + 1, 1)


def _series(rows, keys):
    found = {row[0]: row[1] for row in rows}
    return [found.get(key, 0) for key in keys]


def _trends(today: date) -> dict:
    """The same three counts per day (30 days) and per month (6 months)."""
    first_day = today - timedelta(days=TREND_DAYS - 1)
    days = [first_day + timedelta(days=i) for i in range(TREND_DAYS)]
    first_month = _month_start(today, TREND_MONTHS - 1)
    months = [_month_start(today, TREND_MONTHS - 1 - i) for i in range(TREND_MONTHS)]

    def counts(field, stage, trunc, since):
        qs = Enquiry.objects.filter(**{f"{field}__date__gte": since})
        if stage:
            qs = qs.filter(status__stage=stage)
        grouped = qs.annotate(k=trunc(field)).values_list("k").annotate(n=Count("id"))
        # TruncMonth yields datetimes; compare everything as plain dates.
        return [(k.date() if hasattr(k, "hour") else k, n) for k, n in grouped]

    def block(keys, trunc, since, label):
        return {
            "labels": [label(k) for k in keys],
            "new": _series(counts("created_at", None, trunc, since), keys),
            "won": _series(counts("closed_at", "won", trunc, since), keys),
            "lost": _series(counts("closed_at", "lost", trunc, since), keys),
        }

    return {
        "30d": block(days, TruncDate, first_day, lambda d: d.isoformat()),
        "6m": block(months, TruncMonth, first_month, lambda d: d.isoformat()[:7]),
    }


def build() -> dict:
    now = timezone.now()
    today = timezone.localdate()
    month = _month_start(today)
    prev_month = _month_start(today, 1)
    same_days = min(today.day, (month - prev_month).days)
    since = now - timedelta(days=WINDOW_DAYS)

    enquiries = Enquiry.objects
    open_ = enquiries.filter(status__stage="open")
    new_now = enquiries.filter(created_at__date__gte=month).count()
    new_before = enquiries.filter(
        created_at__date__gte=prev_month,
        created_at__date__lt=prev_month + timedelta(days=same_days),
    ).count()
    closed = enquiries.filter(closed_at__gte=since)
    won, lost = closed.filter(status__stage="won"), closed.filter(status__stage="lost")
    won_count, lost_count = won.count(), lost.count()
    recent = enquiries.filter(created_at__gte=since).annotate(
        quoted=Exists(Quotation.objects.filter(enquiry=OuterRef("pk")))
    )
    created_recent = recent.count()
    quoted_recent = recent.filter(quoted=True).count()

    def value(qs):
        return sum(services.proposed_values(e.number.upper() for e in qs).values())

    counts = dict(enquiries.values_list("status_id").annotate(n=Count("id")))
    statuses = [
        {
            "id": s.pk,
            "name": s.name,
            "color": s.color,
            "stage": s.stage,
            "count": counts.get(s.pk, 0),
        }
        for s in EnquiryStatus.objects.order_by("sort_order", "id")
        if s.is_active or counts.get(s.pk)
    ]
    by_source = (
        enquiries.filter(created_at__gte=since)
        .values_list("source_id")
        .annotate(n=Count("id"))
        .order_by("-n")[:TOP_SOURCES]
    )
    names = dict(EnquirySource.objects.values_list("pk", "name"))

    return {
        "kpis": {
            "newThisMonth": new_now,
            "newSamePeriodLastMonth": new_before,
            "newChangePct": _change_pct(new_now, new_before),
            "open": open_.count(),
            "onHold": enquiries.filter(status__stage="on_hold").count(),
            "overdue": open_.filter(follow_up_at__lt=now).count(),
            "dueToday": open_.filter(follow_up_at__date=today, follow_up_at__gte=now).count(),
            "noFollowUp": open_.filter(follow_up_at__isnull=True).count(),
            "winRate": _rate(won_count, won_count + lost_count),
            "wonCount": won_count,
            "decidedCount": won_count + lost_count,
            "quotedRate": _rate(quoted_recent, created_recent),
            "quotedCount": quoted_recent,
            "createdRecent": created_recent,
            "pipelineValue": value(open_),
            "wonValue": value(won),
            "windowDays": WINDOW_DAYS,
        },
        "trends": _trends(today),
        "byStatus": statuses,
        "bySource": [{"id": pk, "name": names.get(pk, "?"), "count": n} for pk, n in by_source],
    }
