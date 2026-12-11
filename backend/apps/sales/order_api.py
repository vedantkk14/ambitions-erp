"""Sales order endpoints. Field names are camelCase to match the web client's document types."""

from decimal import Decimal

from django.utils import timezone
from drf_spectacular.utils import OpenApiParameter, extend_schema, inline_serializer
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.accounts.selectors import identity_name, salespeople
from apps.catalog.models import Item
from apps.core.auth import HasPermission
from apps.inventory import selectors as stock

from . import order_services as services
from . import selectors
from .actor import get_actor
from .models import Customer

PAGE_SIZE = 20


def _decimal(digits=18, places=2, low="0", **kwargs):
    return serializers.DecimalField(
        max_digits=digits, decimal_places=places, min_value=Decimal(low), **kwargs
    )


class LineSerializer(serializers.Serializer):
    itemId = serializers.CharField(allow_null=True, required=False)
    description = serializers.CharField(max_length=300)
    uom = serializers.CharField(max_length=16)
    uomId = serializers.IntegerField(allow_null=True, required=False)
    qty = _decimal(places=3, low="0.001")
    unitPrice = _decimal()
    discountPct = _decimal(digits=5)
    vatPct = _decimal(digits=5)
    unitCost = _decimal()


def _text(source=None, **kwargs):
    if source:
        kwargs["source"] = source
    return serializers.CharField(allow_blank=True, required=False, default="", **kwargs)


class SalesOrderWriteSerializer(serializers.Serializer):
    customerId = serializers.SlugRelatedField(
        slug_field="code", queryset=Customer.objects.all(), source="customer"
    )
    contactId = serializers.CharField(
        source="contact_id", allow_null=True, allow_blank=True, required=False, default=None
    )
    quotationId = serializers.IntegerField(source="quotation_id", allow_null=True, required=False)
    projectName = _text("project_name", max_length=200)
    siteAddress = _text("site_address", max_length=300)
    lpoNumber = _text("lpo_number", max_length=60)
    lpoDate = serializers.DateField(source="lpo_date", allow_null=True, required=False)
    salespersonId = serializers.CharField(source="salesperson_id", max_length=40)
    orderDate = serializers.DateField(source="order_date")
    deliveryDate = serializers.DateField(source="delivery_date")
    currency = serializers.CharField(min_length=3, max_length=3)
    exchangeRate = _decimal(places=6, low="0.000001", source="exchange_rate", default=Decimal(1))
    paymentTerms = _text("payment_terms", max_length=300)
    notes = _text()
    lines = LineSerializer(many=True, allow_empty=False)

    def validate(self, attrs):
        if attrs["delivery_date"] < attrs["order_date"]:
            raise serializers.ValidationError(
                {"deliveryDate": ["Must be on or after the order date."]}
            )
        attrs["currency"] = attrs["currency"].upper()
        return attrs


def _line(line):
    return {
        "id": line.pk,
        "itemId": line.item.ref if line.item_id else None,
        "description": line.description,
        "uom": line.uom_symbol,
        "uomId": line.uom_id,
        "qty": float(line.qty),
        "unitPrice": float(line.unit_price),
        "discountPct": float(line.discount_pct),
        "vatPct": float(line.vat_pct),
        "unitCost": float(line.unit_cost),
        "reservedBase": float(line.reserved_base),
        "dispatchedBase": float(line.dispatched_base),
        "reservationRef": line.reservation_ref or None,
        "productionRef": line.production_ref or None,
    }


def _name(user_id):
    return identity_name(user_id)


def _when(value):
    return timezone.localtime(value).isoformat()


def _total(o):
    net = 0
    for line in o.lines.all():
        gross = round(float(line.qty) * round(float(line.unit_price), 2), 2)
        discount = round(gross * float(line.discount_pct) / 100, 2)
        net += gross - discount
    return round(net)


def document(o):
    return {
        "id": str(o.pk),
        "number": o.number,
        "status": o.status,
        "customerId": o.customer.code,
        "customerName": o.customer.name,
        "contactId": str(o.contact_id) if o.contact_id else None,
        "quotationId": o.quotation_id,
        "projectName": o.project_name,
        "siteAddress": o.site_address,
        "lpoNumber": o.lpo_number,
        "lpoDate": o.lpo_date.isoformat() if o.lpo_date else None,
        "salespersonId": o.salesperson_id,
        "salespersonName": _name(o.salesperson_id),
        "orderDate": o.order_date.isoformat(),
        "deliveryDate": o.delivery_date.isoformat(),
        "currency": o.currency,
        "exchangeRate": float(o.exchange_rate),
        "paymentTerms": o.payment_terms,
        "notes": o.notes,
        "lines": [_line(line) for line in o.lines.select_related("item")],
        "createdBy": o.created_by,
        "createdByName": _name(o.created_by),
        "createdAt": _when(o.created_at),
        "updatedAt": _when(o.updated_at),
        "version": o.version,
        "closeReason": o.close_reason or None,
        "grandTotal": _total(o),
        "activity": [
            {
                "id": str(a.pk),
                "at": _when(a.at),
                "userName": a.user_name,
                "action": a.action,
                **({"note": a.note} if a.note else {}),
            }
            for a in o.activity.all()
        ],
    }


def _row(o):
    return {
        "id": str(o.pk),
        "number": o.number,
        "status": o.status,
        "customerName": o.customer.name,
        "projectName": o.project_name,
        "lpoNumber": o.lpo_number,
        "salespersonId": o.salesperson_id,
        "salespersonName": _name(o.salesperson_id),
        "orderDate": o.order_date.isoformat(),
        "deliveryDate": o.delivery_date.isoformat(),
        "currency": o.currency,
        "exchangeRate": float(o.exchange_rate),
        "quotationNumber": o.quotation.number if o.quotation_id else None,
        "grandTotal": _total(o),
    }


_Doc = inline_serializer("SalesOrderDocument", {"id": serializers.CharField()})
_VersionRequest = inline_serializer(
    "SalesOrderVersionRequest", {"version": serializers.IntegerField()}
)
_CancelRequest = inline_serializer(
    "SalesOrderCancelRequest",
    {"version": serializers.IntegerField(), "reason": serializers.CharField()},
)


class _DispatchLineSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    qty = _decimal(places=3, low="0.001")


_DispatchRequest = inline_serializer(
    "SalesOrderDispatchRequest",
    {"version": serializers.IntegerField(), "lines": _DispatchLineSerializer(many=True)},
)


@extend_schema(tags=["Sales orders"])
class SalesOrderViewSet(viewsets.ViewSet):
    permission_classes = [IsAuthenticated, HasPermission]
    permission_map = {
        **dict.fromkeys(["list", "retrieve"], "sales_order.view"),
        "create": "sales_order.create",
        "confirm": "sales_order.view",
        "cancel": "sales_order.view",
        "dispatch_order": "sales_order.view",
        "availability": "sales_order.view",
    }
    lookup_value_regex = r"\d+"
    serializer_class = SalesOrderWriteSerializer

    @extend_schema(
        parameters=[
            OpenApiParameter(n, str) for n in ["q", "status", "sp", "from", "to", "cur", "page"]
        ],
        responses=_Doc,
    )
    def list(self, request):
        p = request.query_params
        dates = serializers.DateField()
        rows = list(
            selectors.sales_order_list(
                search=p.get("q", "").strip(),
                salesperson=p.get("sp", ""),
                date_from=dates.to_internal_value(p["from"]) if p.get("from") else None,
                date_to=dates.to_internal_value(p["to"]) if p.get("to") else None,
                currency=p.get("cur", ""),
            )
        )
        counts = {"all": len(rows)}
        for o in rows:
            counts[o.status] = counts.get(o.status, 0) + 1
        wanted = p.get("status", "all")
        filtered = [o for o in rows if wanted in ("all", o.status)]
        pages = max(1, -(-len(filtered) // PAGE_SIZE))
        raw = p.get("page", "1")
        page = min(max(1, int(raw) if raw.isdigit() else 1), pages)
        url = request.build_absolute_uri(request.path)
        return Response(
            {
                "count": len(filtered),
                "next": f"{url}?page={page + 1}" if page < pages else None,
                "previous": f"{url}?page={page - 1}" if page > 1 else None,
                "results": [_row(o) for o in filtered[(page - 1) * PAGE_SIZE : page * PAGE_SIZE]],
                "status_counts": counts,
            }
        )

    @extend_schema(responses=_Doc)
    def retrieve(self, request, pk=None):
        return Response(document(services.get_sales_order(pk)))

    @extend_schema(request=SalesOrderWriteSerializer, responses={201: _Doc})
    def create(self, request):
        ser = SalesOrderWriteSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        order = services.create_sales_order(dict(ser.validated_data), actor=get_actor(request))
        return Response(document(order), status=status.HTTP_201_CREATED)

    @extend_schema(request=_VersionRequest, responses=_Doc)
    @action(detail=True, methods=["post"])
    def confirm(self, request, pk=None):
        order = services.confirm_sales_order(
            pk, version=int(request.data.get("version", 0)), actor=get_actor(request)
        )
        return Response(document(order))

    @extend_schema(request=_CancelRequest, responses=_Doc)
    @action(detail=True, methods=["post"])
    def cancel(self, request, pk=None):
        order = services.cancel_sales_order(
            pk,
            version=int(request.data.get("version", 0)),
            reason=request.data.get("reason", ""),
            actor=get_actor(request),
        )
        return Response(document(order))

    @extend_schema(request=_DispatchRequest, responses=_Doc)
    @action(detail=True, methods=["post"], url_path="dispatch")
    def dispatch_order(self, request, pk=None):
        order = services.dispatch_sales_order(
            pk,
            version=int(request.data.get("version", 0)),
            lines=request.data.get("lines", []),
            actor=get_actor(request),
        )
        return Response(document(order))

    @extend_schema(
        parameters=[OpenApiParameter("items", str)],
        responses=inline_serializer(
            "SalesOrderAvailability",
            {"available": serializers.FloatField(), "uom": serializers.CharField()},
            many=True,
        ),
    )
    @action(detail=False, methods=["get"])
    def availability(self, request):
        """Real stock available per item, in its base unit. `items` is a comma-separated
        list of catalog item refs (the `itemId` on a line)."""
        refs = [r for r in request.query_params.get("items", "").split(",") if r]
        rows = Item.objects.filter(ref__in=refs).select_related("base_uom")
        return Response(
            {
                item.ref: {
                    "available": float(stock.get_available(item.ref)),
                    "uom": item.base_uom.symbol if item.base_uom_id else "",
                }
                for item in rows
            }
        )

    @extend_schema(responses=_Doc)
    @action(detail=False, methods=["get"])
    def lookups(self, request):
        return Response(
            {
                "salespeople": [
                    {"id": str(user.pk), "name": user.full_name or user.email}
                    for user in salespeople()
                ],
            }
        )
