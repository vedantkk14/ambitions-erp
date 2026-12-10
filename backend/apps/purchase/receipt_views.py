"""Material receipt endpoints under /api/v1/purchase/receipts/."""

from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import serializers
from rest_framework.response import Response

from apps.core.exceptions import DomainError

from . import receipt_selectors as sel
from . import receipt_services as svc
from .po_views import Base
from .views import Pagination

VIEW, CREATE = "receiving.view", "receiving.create"
TAGS = ["Material receipts"]
Object = OpenApiTypes.OBJECT
_LIST = [OpenApiParameter(n, str) for n in ("tab", "search", "page", "page_size")]


class ReceiptLineSerializer(serializers.Serializer):
    po_line = serializers.IntegerField()
    qty = serializers.DecimalField(max_digits=18, decimal_places=3, min_value=0)
    batch = serializers.CharField(max_length=60, required=False, allow_blank=True)
    packages = serializers.IntegerField(min_value=0, required=False, allow_null=True)
    net_weight = serializers.DecimalField(
        max_digits=18, decimal_places=3, min_value=0, required=False, allow_null=True
    )
    remarks = serializers.CharField(max_length=255, required=False, allow_blank=True)


class ReceiptHeaderSerializer(serializers.Serializer):
    received_at = serializers.DateTimeField(required=False, allow_null=True)
    supplier_dn_no = serializers.CharField(max_length=60, required=False, allow_blank=True)
    vehicle_no = serializers.CharField(max_length=30, required=False, allow_blank=True)
    driver = serializers.CharField(max_length=80, required=False, allow_blank=True)
    over_reason = serializers.CharField(max_length=255, required=False, allow_blank=True)


class ReceiptCreateSerializer(ReceiptHeaderSerializer):
    po_number = serializers.CharField(max_length=30)
    lines = ReceiptLineSerializer(many=True)


class ReceiptEditSerializer(ReceiptHeaderSerializer):
    version = serializers.IntegerField()
    lines = ReceiptLineSerializer(many=True, required=False)


class ReceiptPostSerializer(serializers.Serializer):
    version = serializers.IntegerField()


class ReceiptCancelSerializer(ReceiptPostSerializer):
    reason = serializers.CharField(max_length=500, allow_blank=True, default="")


class ReceiptBase(Base):
    permission_map = {"get": VIEW}

    def detail(self, number, extra=None, status=200):
        found = sel.receipts().filter(number=number).first()
        if found is None:
            raise DomainError("Unknown receipt.", code="not_found", status_code=404)
        return Response({**sel.detail(found, self.user), **(extra or {})}, status=status)


class ReceiptListView(ReceiptBase):
    permission_map = {"get": VIEW, "post": CREATE}

    @extend_schema(
        operation_id="v1_purchase_receipts_list", tags=TAGS, parameters=_LIST, responses=Object
    )
    def get(self, request):
        """`tab` is DRAFT, PENDING (awaiting inspection) or CANCELLED."""
        q = request.query_params
        search = (q.get("search") or "").strip().lower()
        rows = []
        for receipt in sel.receipts():
            r = sel.row(receipt)
            text = [r["number"], r["po_number"], r["supplier"], r["supplier_dn_no"], *r["items"]]
            if search and not any(search in v.lower() for v in text):
                continue
            if q.get("tab") and r["tab"] != q["tab"]:
                continue
            rows.append(r)
        paginator = Pagination()
        page = paginator.paginate_queryset(rows, request, view=self)
        return paginator.get_paginated_response(page)

    @extend_schema(tags=TAGS, request=ReceiptCreateSerializer, responses={201: Object})
    def post(self, request):
        data = self.data(ReceiptCreateSerializer)
        made = svc.create_receipt(data.pop("po_number"), data, user=self.user)
        return self.detail(made.number, status=201)


class ReceiptCountsView(ReceiptBase):
    @extend_schema(tags=TAGS, responses=Object)
    def get(self, request):
        counts: dict = {}
        for receipt in sel.receipts():
            tab = sel.tab_of(receipt)
            counts[tab] = counts.get(tab, 0) + 1
        return Response(counts)


class OpenOrdersView(ReceiptBase):
    permission_map = {"get": CREATE}

    @extend_schema(tags=TAGS, responses=Object)
    def get(self, request):
        return Response(sel.open_orders())


class ReceiptView(ReceiptBase):
    permission_map = {"get": VIEW, "put": CREATE}

    @extend_schema(tags=TAGS, responses=Object)
    def get(self, request, number):
        return self.detail(number)

    @extend_schema(tags=TAGS, request=ReceiptEditSerializer, responses=Object)
    def put(self, request, number):
        data = self.data(ReceiptEditSerializer)
        svc.update_receipt(number, data, version=data.pop("version"), user=self.user)
        return self.detail(number)


class ReceiptPostView(ReceiptBase):
    permission_map = {"post": CREATE}

    @extend_schema(tags=TAGS, request=ReceiptPostSerializer, responses=Object)
    def post(self, request, number):
        data = self.data(ReceiptPostSerializer)
        svc.post_receipt(number, version=data["version"], user=self.user)
        return self.detail(number)


class ReceiptCancelView(ReceiptBase):
    permission_map = {"post": CREATE}

    @extend_schema(tags=TAGS, request=ReceiptCancelSerializer, responses=Object)
    def post(self, request, number):
        data = self.data(ReceiptCancelSerializer)
        svc.cancel_receipt(number, data["reason"], version=data["version"], user=self.user)
        return self.detail(number)
