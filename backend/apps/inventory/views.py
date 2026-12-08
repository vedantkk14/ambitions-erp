"""Read endpoints for stock, plus the spreadsheet import."""

from django.db.models import Q, Sum, Window
from django.utils.dateparse import parse_date
from drf_spectacular.utils import OpenApiParameter, extend_schema, inline_serializer
from rest_framework import serializers, status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core.auth import HasPermission, get_current_user, has_permission
from apps.core.exceptions import DomainError
from apps.core.pagination import StandardPagination

from . import presenters, selectors, services
from .models import StockImport
from .serializers import (
    ImportRequestSerializer,
    MovementSerializer,
    StockDetailSerializer,
    StockImportSerializer,
    StockRowSerializer,
)


class StockPagination(StandardPagination):
    # CSV export asks for everything in one page.
    max_page_size = 1000


class StockView(APIView):
    permission_classes = [IsAuthenticated, HasPermission]
    required_permission = "inventory.view"

    def show_value(self):
        return has_permission(self.request.user, "inventory.value")

    def paginate(self, rows, render):
        paginator = StockPagination()
        page = paginator.paginate_queryset(rows, self.request, view=self)
        return paginator.get_paginated_response(render(page))


def _params(*names):
    return [OpenApiParameter(n, str) for n in names]


_STOCK_FILTERS = _params("search", "type", "location", "status", "inspection", "import")


class StockSummaryView(StockView):
    @extend_schema(
        tags=["Stock"],
        parameters=[*_STOCK_FILTERS, *_params("ordering", "page", "page_size")],
        responses=StockRowSerializer(many=True),
    )
    def get(self, request):
        q = request.query_params
        show = self.show_value()
        rows = presenters.filter_stock(presenters.stock_rows(q), q)
        rows = presenters.order_rows(rows, q.get("ordering") or "sku", show)
        return self.paginate(rows, lambda page: [presenters.gate(r, show) for r in page])


class StockOverviewView(StockView):
    @extend_schema(
        tags=["Stock"],
        parameters=_STOCK_FILTERS,
        responses=inline_serializer(
            "StockOverview",
            {
                "value": serializers.IntegerField(allow_null=True),
                "locations": serializers.IntegerField(),
                "low": serializers.IntegerField(),
                "out": serializers.IntegerField(),
                "in_inspection": serializers.IntegerField(),
                "total": serializers.IntegerField(),
                "last_updated": serializers.DateTimeField(allow_null=True),
                "type_counts": serializers.DictField(child=serializers.IntegerField()),
            },
        ),
    )
    def get(self, request):
        """KPI totals over all stock, and tab counts for the current filters (except type)."""
        params = request.query_params.dict()
        params.pop("type", None)
        every = presenters.stock_rows({})
        scoped = presenters.filter_stock(presenters.stock_rows(params), params)
        return Response(presenters.overview(every, scoped, self.show_value()))


def _with_balance(qs):
    """Running balance over the queryset as filtered so far."""
    return qs.annotate(balance=Window(Sum("qty"), order_by=["created_at", "id"]))


class StockItemView(StockView):
    @extend_schema(tags=["Stock"], responses=StockDetailSerializer)
    def get(self, request, item_ref):
        """One item: balances by location and batch, and its latest movements."""
        rows = presenters.stock_rows({}, include_empty=True)
        row = next((r for r in rows if r["id"] == item_ref), None)
        if row is None:
            raise DomainError("Unknown item.", code="not_found", status_code=404)
        show = self.show_value()
        recent = _with_balance(selectors.movements().filter(item__ref=item_ref))[:100]
        return Response(
            {
                **presenters.gate(row, show),
                "movements": [presenters.movement(m, show, m.balance) for m in recent],
            }
        )


def _day(name, value):
    try:
        day = parse_date(value)
    except ValueError:
        day = None
    if day is None:
        raise DomainError(f"Invalid date for '{name}'.", code="invalid_date", status_code=400)
    return day


class StockMovementsView(StockView):
    @extend_schema(
        tags=["Stock"],
        parameters=_params(
            "item", "location", "type", "from", "to", "source", "search", "page", "page_size"
        ),
        responses=MovementSerializer(many=True),
    )
    def get(self, request):
        """Newest first. A running balance is included when item and location are both given."""
        q = request.query_params
        qs = selectors.movements()
        if q.get("item"):
            qs = qs.filter(item__ref=q["item"])
        if q.get("location"):
            qs = qs.filter(location__code__iexact=q["location"])

        # Filters below hide rows but must not change the balance.
        narrowed = Q()
        if q.get("type"):
            narrowed &= Q(movement_type=q["type"])
        if q.get("from"):
            narrowed &= Q(created_at__date__gte=_day("from", q["from"]))
        if q.get("to"):
            narrowed &= Q(created_at__date__lte=_day("to", q["to"]))
        if q.get("source"):
            narrowed &= Q(source_id__icontains=q["source"]) | Q(source_type__iexact=q["source"])
        if q.get("search"):
            s = q["search"]
            narrowed &= (
                Q(source_id__icontains=s)
                | Q(source_type__icontains=s)
                | Q(item__code__icontains=s)
                | Q(item__name__icontains=s)
                | Q(batch__icontains=s)
            )
        show = self.show_value()
        balances = {}
        if q.get("item") and q.get("location"):
            balances = dict(_with_balance(qs).values_list("id", "balance"))
        return self.paginate(
            qs.filter(narrowed),
            lambda page: [presenters.movement(m, show, balances.get(m.id)) for m in page],
        )


class StockImportView(StockView):
    required_permission = "inventory.import"

    @extend_schema(tags=["Stock"], responses=StockImportSerializer(many=True))
    def get(self, request):
        return self.paginate(
            StockImport.objects.select_related("created_by"),
            lambda page: StockImportSerializer(page, many=True).data,
        )

    @extend_schema(
        tags=["Stock"], request=ImportRequestSerializer, responses={201: StockImportSerializer}
    )
    def post(self, request):
        """All or nothing. A rejected import lists every bad row in `error.details.rows`."""
        data = ImportRequestSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        record = services.import_stock(user=get_current_user(request), **data.validated_data)
        return Response(StockImportSerializer(record).data, status=status.HTTP_201_CREATED)


class StockLookupView(StockView):
    required_permission = "inventory.import"

    @extend_schema(
        tags=["Stock"],
        responses=inline_serializer(
            "StockLookup",
            {
                "sku": serializers.CharField(),
                "name": serializers.CharField(),
                "uom": serializers.CharField(),
                "batch_tracked": serializers.BooleanField(),
                "unit_cost": serializers.IntegerField(),
                "stock": serializers.ListField(child=serializers.DictField()),
            },
            many=True,
        ),
    )
    def get(self, request):
        """Every stocked item with its lots, for reviewing an import before sending it."""
        keys = ("sku", "name", "uom", "batch_tracked", "unit_cost", "stock")
        rows = presenters.stock_rows({}, include_empty=True)
        return Response([{k: r[k] for k in keys} for r in rows])


class StockLocationsView(StockView):
    @extend_schema(
        tags=["Stock"],
        responses=inline_serializer(
            "StockLocation",
            {
                "code": serializers.CharField(),
                "name": serializers.CharField(),
                "type": serializers.CharField(),
                "is_qc_hold": serializers.BooleanField(),
            },
            many=True,
        ),
    )
    def get(self, request):
        return Response(
            [
                {
                    "code": loc.code,
                    "name": loc.name,
                    "type": loc.location_type,
                    "is_qc_hold": loc.location_type == "QC_HOLD",
                }
                for loc in selectors.stock_locations()
            ]
        )
