"""Reservation, shortage and (TEMP) material request endpoints."""

from decimal import Decimal

from django.db import transaction
from django.db.models import Prefetch
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import serializers
from rest_framework.response import Response

from apps.core.auth import get_current_user
from apps.core.exceptions import DomainError

from . import presenters, selectors, services
from .models import Reservation, ReservationLine, Shortage, TempMaterialRequest
from .temp_mr.data import to_data
from .views import StockView

LOCK = "inventory.lock"


def _params(*names):
    return [OpenApiParameter(n, str) for n in names]


def _name(user):
    return (getattr(user, "full_name", "") or user.email) if user else "System"


def _requests() -> dict:
    """TEMP lookup for the screens: number -> temp request."""
    return {mr.number: mr for mr in TempMaterialRequest.objects.all()}


def _row(r: Reservation, requests) -> dict:
    mr = requests.get(r.source_id) if r.source_type == "MR" else None
    lines = list(r.lines.all())
    return {
        "ref": r.number,
        "item_id": r.item.ref,
        "sku": r.item.code,
        "name": r.item.name,
        "uom": presenters.uom_label(r.item.base_uom),
        "lines": [
            {
                "location": x.location.code,
                "batch": x.batch,
                "qty": float(x.qty),
                "qty_issued": float(x.qty_issued),
                "remaining": float(x.remaining),
            }
            for x in lines
        ],
        "qty_reserved": float(r.qty_reserved),
        "qty_issued": float(r.qty_issued),
        "qty_released": float(r.qty_released),
        "remaining": float(r.remaining),
        "status": r.status,
        "source_type": r.source_type,
        "source_id": r.source_id,
        "source_line_id": r.source_line_id,
        "production_ref": mr.production_ref if mr else "",
        # Still holding stock for a request that is no longer open.
        "orphan": bool(mr and mr.status != "OPEN" and r.status in Reservation.OPEN),
        "required_by": r.required_by,
        "created_at": r.created_at,
        "created_by": _name(r.created_by),
        "released_reason": r.released_reason,
        "released_at": r.released_at,
        "released_by": _name(r.released_by) if r.released_at else "",
    }


def _reservations():
    return Reservation.objects.select_related(
        "item", "item__base_uom", "created_by", "released_by"
    ).prefetch_related(
        Prefetch("lines", queryset=ReservationLine.objects.select_related("location"))
    )


def _filtered(q):
    requests = _requests()
    qs = _reservations()
    if q.get("item"):
        qs = qs.filter(item__ref=q["item"])
    rows = [_row(r, requests) for r in qs]
    search = (q.get("search") or "").strip().lower()
    if search:
        rows = [
            r
            for r in rows
            if any(
                search in str(v).lower()
                for v in (
                    r["ref"],
                    r["sku"],
                    r["name"],
                    r["source_id"],
                    r["production_ref"],
                    *[x["batch"] for x in r["lines"]],
                )
            )
        ]
    if q.get("orphan"):
        rows = [r for r in rows if r["orphan"]]
    return rows


class ReservationRowSerializer(serializers.Serializer):
    ref = serializers.CharField()
    item_id = serializers.CharField()
    sku = serializers.CharField()
    name = serializers.CharField()
    uom = serializers.CharField()
    lines = serializers.ListField(child=serializers.DictField())
    qty_reserved = serializers.FloatField()
    qty_issued = serializers.FloatField()
    qty_released = serializers.FloatField()
    remaining = serializers.FloatField()
    status = serializers.ChoiceField(choices=Reservation.Status.choices)
    source_type = serializers.CharField()
    source_id = serializers.CharField()
    source_line_id = serializers.CharField()
    production_ref = serializers.CharField(allow_blank=True)
    orphan = serializers.BooleanField()
    required_by = serializers.DateField(allow_null=True)
    created_at = serializers.DateTimeField()
    created_by = serializers.CharField()
    released_reason = serializers.CharField(allow_blank=True)
    released_at = serializers.DateTimeField(allow_null=True)
    released_by = serializers.CharField(allow_blank=True)


class ReservationListView(StockView):
    @extend_schema(
        tags=["Reservations"],
        parameters=_params("status", "item", "orphan", "search", "ordering", "page", "page_size"),
        responses=ReservationRowSerializer(many=True),
    )
    def get(self, request):
        q = request.query_params
        rows = [r for r in _filtered(q) if not q.get("status") or r["status"] == q["status"]]
        ordering = q.get("ordering") or "-number"
        key = {"sku": "sku", "remaining": "remaining", "createdAt": "created_at"}.get(
            ordering.lstrip("-"), "ref"
        )
        rows.sort(key=lambda r: r[key], reverse=ordering.startswith("-"))
        return self.paginate(rows, lambda page: page)


class ReservationOverviewSerializer(serializers.Serializer):
    status_counts = serializers.DictField(child=serializers.IntegerField())
    active = serializers.IntegerField()
    value = serializers.IntegerField(allow_null=True)
    partially_ready = serializers.IntegerField()
    orphans = serializers.IntegerField()


class ReservationOverviewView(StockView):
    @extend_schema(
        tags=["Reservations"],
        parameters=_params("item", "orphan", "search"),
        responses=ReservationOverviewSerializer,
    )
    def get(self, request):
        counts: dict[str, int] = {}
        scoped = _filtered(request.query_params)
        for row in scoped:
            counts[row["status"]] = counts.get(row["status"], 0) + 1
        counts["all"] = len(scoped)
        held = list(Reservation.objects.filter(status__in=Reservation.OPEN))
        value = None
        if self.show_value():
            costs = selectors.average_costs([r.item_id for r in held])
            value = int(sum((r.remaining * costs.get(r.item_id, 0) for r in held), Decimal(0)))
        requests = TempMaterialRequest.objects.prefetch_related("lines__item")
        partial = sum(
            selectors.get_mr_material_status(to_data(mr))["status"] == "PARTIALLY_READY"
            for mr in requests
            if mr.status == "OPEN"
        )
        return Response(
            {
                "status_counts": counts,
                "active": len(held),
                "value": value,
                "partially_ready": partial,
                "orphans": sum(r["orphan"] for r in _filtered({})),
            }
        )


class ReservationDetailView(StockView):
    @extend_schema(tags=["Reservations"], responses=ReservationRowSerializer)
    def get(self, request, ref):
        reservation = _reservations().filter(number=ref).first()
        if reservation is None:
            raise DomainError("Unknown reservation.", code="not_found", status_code=404)
        return Response(_row(reservation, _requests()))


class ReleaseRequestSerializer(serializers.Serializer):
    refs = serializers.ListField(child=serializers.CharField(), min_length=1, max_length=200)
    qty = serializers.DecimalField(max_digits=18, decimal_places=3, required=False, allow_null=True)
    reason = serializers.CharField(max_length=255)


class ReleaseResultSerializer(serializers.Serializer):
    reservation_ref = serializers.CharField()
    released_qty = serializers.FloatField()


class ReservationReleaseView(StockView):
    required_permission = LOCK

    @extend_schema(
        tags=["Reservations"],
        request=ReleaseRequestSerializer,
        responses=ReleaseResultSerializer(many=True),
    )
    def post(self, request):
        """Release one reservation (optionally partly) or several in full. All or nothing."""
        data = ReleaseRequestSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        refs, qty = data.validated_data["refs"], data.validated_data.get("qty")
        if qty is not None and len(refs) > 1:
            raise DomainError(
                "A quantity can only be given for one reservation.",
                code="invalid_quantity",
                status_code=400,
            )
        user = get_current_user(request)
        with transaction.atomic():
            results = [
                services.release(
                    reservation_ref=ref,
                    qty=qty,
                    reason=data.validated_data["reason"],
                    user=user,
                )
                for ref in refs
            ]
        return Response(
            [
                {"reservation_ref": r.reservation_ref, "released_qty": float(r.released_qty)}
                for r in results
            ]
        )


def _shortage(s: Shortage) -> dict:
    return {
        "id": str(s.pk),
        "item_id": s.item.ref,
        "sku": s.item.code,
        "name": s.item.name,
        "uom": presenters.uom_label(s.item.base_uom),
        "qty": float(s.qty),
        "source_type": s.source_type,
        "source_id": s.source_id,
        "source_line_id": s.source_line_id,
        "required_by": s.required_by,
        "priority": s.priority,
        "demand_type": s.demand_type,
        "demand_ref": s.demand_ref,
        "status": s.status,
        "pr_line_ref": s.pr_line_ref,
        "expected_arrival": s.expected_arrival,
        "will_be_late": s.will_be_late,
    }


class ShortageSerializer(serializers.Serializer):
    id = serializers.CharField()
    item_id = serializers.CharField()
    sku = serializers.CharField()
    name = serializers.CharField()
    uom = serializers.CharField()
    qty = serializers.FloatField()
    source_type = serializers.CharField()
    source_id = serializers.CharField()
    source_line_id = serializers.CharField()
    required_by = serializers.DateField(allow_null=True)
    priority = serializers.CharField()
    demand_type = serializers.CharField(allow_blank=True)
    demand_ref = serializers.CharField(allow_blank=True)
    status = serializers.ChoiceField(choices=Shortage.Status.choices)
    pr_line_ref = serializers.CharField(allow_blank=True)
    expected_arrival = serializers.DateField(allow_null=True)
    will_be_late = serializers.BooleanField(allow_null=True)


class ShortageListView(StockView):
    @extend_schema(
        tags=["Reservations"],
        parameters=_params("group", "page", "page_size"),
        responses=ShortageSerializer(many=True),
    )
    def get(self, request):
        """Open shortages. `group=item` returns one row per item with its lines."""
        rows = [
            _shortage(s)
            for s in Shortage.objects.exclude(status__in=Shortage.CLOSED).select_related(
                "item", "item__base_uom"
            )
        ]
        if request.query_params.get("group") == "item":
            groups: dict[str, dict] = {}
            for row in rows:
                group = groups.setdefault(
                    row["item_id"],
                    {
                        **{k: row[k] for k in ("item_id", "sku", "name", "uom", "required_by")},
                        "qty": 0,
                        "lines": [],
                    },
                )
                group["qty"] = round(group["qty"] + row["qty"], 3)
                group["lines"].append(row)
            for group in groups.values():
                group["request_count"] = len({x["source_id"] for x in group["lines"]})
            rows = list(groups.values())
        return self.paginate(rows, lambda page: page)


# ---------- TEMP material requests (delete with inventory/temp_mr) ----------


def _temp(number) -> TempMaterialRequest:
    mr = TempMaterialRequest.objects.filter(number=number).first()
    if mr is None:
        raise DomainError("Unknown material request.", code="not_found", status_code=404)
    return mr


def _numbers(rows):
    return [{k: float(v) if isinstance(v, Decimal) else v for k, v in r.items()} for r in rows]


def _status(data):
    status = selectors.get_mr_material_status(data)
    return {"status": status["status"], "lines": _numbers(status["lines"])}


def _item_info(item_ref):
    item = selectors.get_item(item_ref)
    return {"sku": item.code, "name": item.name, "uom": presenters.uom_label(item.base_uom)}


def _view_line(line) -> dict:
    info = _item_info(line.item_ref)
    unit = "t" if line.uom == "TON" else presenters.UOM_LABELS.get(line.uom, line.uom)
    return {
        "line_ref": line.line_ref,
        "item_ref": line.item_ref,
        "sku": info["sku"],
        "name": info["name"],
        "qty": float(line.qty),
        "uom": unit,  # as requested
        "base_uom": info["uom"],
    }


def _view(mr) -> dict:
    data = to_data(mr)
    return {
        "number": mr.number,
        "status": mr.status,
        "production_ref": mr.production_ref,
        "demand_type": mr.demand_type,
        "demand_ref": mr.demand_ref,
        "required_by": mr.required_by,
        "priority": mr.priority,
        "lines": [_view_line(x) for x in data.lines],
        "material": _status(data),
    }


class TempRequestSerializer(serializers.Serializer):
    number = serializers.CharField()
    status = serializers.CharField()
    production_ref = serializers.CharField()
    demand_type = serializers.CharField()
    demand_ref = serializers.CharField()
    required_by = serializers.DateField()
    priority = serializers.CharField()
    lines = serializers.ListField(child=serializers.DictField())
    material = serializers.DictField()


class TempRequestListView(StockView):
    @extend_schema(tags=["Temp material requests"], responses=TempRequestSerializer(many=True))
    def get(self, request):
        return Response([_view(mr) for mr in TempMaterialRequest.objects.all()])


class MaterialStatusSerializer(serializers.Serializer):
    status = serializers.CharField()
    lines = serializers.ListField(child=serializers.DictField())


class TempRequestStatusView(StockView):
    @extend_schema(tags=["Temp material requests"], responses=MaterialStatusSerializer)
    def get(self, request, number):
        return Response(_status(to_data(_temp(number))))


class CheckLineSerializer(serializers.Serializer):
    line_ref = serializers.CharField()
    item_ref = serializers.CharField()
    sku = serializers.CharField()
    name = serializers.CharField()
    uom = serializers.CharField()
    required = serializers.FloatField()
    already_reserved = serializers.FloatField()
    available = serializers.FloatField()
    to_reserve = serializers.FloatField()
    shortage = serializers.FloatField()


class TempRequestCheckView(StockView):
    @extend_schema(tags=["Temp material requests"], responses=CheckLineSerializer(many=True))
    def get(self, request, number):
        """Preview only; nothing is reserved."""
        rows = _numbers(selectors.check_availability(to_data(_temp(number))))
        return Response([{**r, **_item_info(r["item_ref"])} for r in rows])


class ProcessResultSerializer(serializers.Serializer):
    status = serializers.CharField()
    lines = serializers.ListField(child=serializers.DictField())
    reservations = serializers.ListField(child=serializers.CharField())
    warnings = serializers.ListField(child=serializers.CharField())


class TempRequestProcessView(StockView):
    required_permission = LOCK

    @extend_schema(tags=["Temp material requests"], request=None, responses=ProcessResultSerializer)
    def post(self, request, number):
        result = services.process_material_request(
            to_data(_temp(number)), user=get_current_user(request)
        )
        return Response({**result, "lines": _numbers(result["lines"])})


class WarningsSerializer(serializers.Serializer):
    warnings = serializers.ListField(child=serializers.CharField())


class TempRequestCancelView(StockView):
    required_permission = LOCK

    @extend_schema(tags=["Temp material requests"], request=None, responses=WarningsSerializer)
    def post(self, request, number):
        with transaction.atomic():
            mr = _temp(number)
            mr.status = TempMaterialRequest.Status.CANCELLED
            mr.save(update_fields=["status"])
            warnings = services.handle_mr_change(to_data(mr), user=get_current_user(request))
        return Response({"warnings": warnings})
