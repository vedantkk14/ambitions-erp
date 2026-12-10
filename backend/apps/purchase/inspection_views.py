"""Inspection endpoints under /api/v1/purchase/inspections/, and the parameter master."""

from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import serializers
from rest_framework.response import Response

from apps.catalog.models import MaterialType
from apps.core.exceptions import DomainError
from apps.core.serializers import LookupSerializer
from apps.core.viewsets import make_lookup_viewset

from . import inspection_selectors as sel
from . import inspection_services as svc
from .models import InspectionParameter
from .po_views import Base
from .views import Pagination

VIEW, INSPECT = "qc.view", "qc.inspect"
TAGS = ["Inspections"]
Object = OpenApiTypes.OBJECT
_LIST = [OpenApiParameter(n, str) for n in ("tab", "search", "page", "page_size")]


class InspectionParameterSerializer(LookupSerializer):
    material_type = serializers.PrimaryKeyRelatedField(queryset=MaterialType.objects.all())

    class Meta(LookupSerializer.Meta):
        model = InspectionParameter
        fields = [*LookupSerializer.Meta.fields, "material_type", "unit", "min_value", "max_value"]


InspectionParameterViewSet = make_lookup_viewset(InspectionParameter, InspectionParameterSerializer)


class CheckValueSerializer(serializers.Serializer):
    parameter = serializers.IntegerField()
    value = serializers.DecimalField(max_digits=12, decimal_places=3, allow_null=True)


class InspectionLineSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    qty_accepted = serializers.DecimalField(max_digits=18, decimal_places=3, min_value=0)
    qty_rejected = serializers.DecimalField(max_digits=18, decimal_places=3, min_value=0)
    qty_hold = serializers.DecimalField(max_digits=18, decimal_places=3, min_value=0)
    mtc_attached = serializers.BooleanField(required=False)
    reason = serializers.CharField(max_length=255, required=False, allow_blank=True)
    results = CheckValueSerializer(many=True, required=False)


class InspectionStartSerializer(serializers.Serializer):
    receipt_number = serializers.CharField(max_length=30)


class InspectionEditSerializer(serializers.Serializer):
    version = serializers.IntegerField()
    lines = InspectionLineSerializer(many=True)


class InspectionCompleteSerializer(serializers.Serializer):
    version = serializers.IntegerField()


class HoldLineSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    qty_accepted = serializers.DecimalField(max_digits=18, decimal_places=3, min_value=0)
    qty_rejected = serializers.DecimalField(max_digits=18, decimal_places=3, min_value=0)
    reason = serializers.CharField(max_length=255, required=False, allow_blank=True)


class HoldSerializer(serializers.Serializer):
    version = serializers.IntegerField()
    lines = HoldLineSerializer(many=True)


class InspectionBase(Base):
    permission_map = {"get": VIEW}

    def detail(self, number, status=200):
        found = sel.inspections().filter(number=number).first()
        if found is None:
            raise DomainError("Unknown inspection.", code="not_found", status_code=404)
        return Response(sel.detail(found, self.user), status=status)


class QueueView(InspectionBase):
    permission_map = {"get": VIEW, "post": INSPECT}

    @extend_schema(
        operation_id="v1_purchase_inspections_list", tags=TAGS, parameters=_LIST, responses=Object
    )
    def get(self, request):
        """Posted receipts. `tab` is PENDING, ON_HOLD or COMPLETED."""
        q = request.query_params
        search = (q.get("search") or "").strip().lower()
        rows = []
        for receipt in sel.receipts():
            r = sel.row(receipt)
            text = [r["receipt_number"], r["number"], r["po_number"], r["supplier"], *r["items"]]
            if search and not any(search in v.lower() for v in text):
                continue
            if q.get("tab") and r["tab"] != q["tab"]:
                continue
            rows.append(r)
        paginator = Pagination()
        page = paginator.paginate_queryset(rows, request, view=self)
        return paginator.get_paginated_response(page)

    @extend_schema(tags=TAGS, request=InspectionStartSerializer, responses={201: Object})
    def post(self, request):
        data = self.data(InspectionStartSerializer)
        found = svc.start_inspection(data["receipt_number"], user=self.user)
        return self.detail(found.number, status=201)


class QueueCountsView(InspectionBase):
    @extend_schema(tags=TAGS, responses=Object)
    def get(self, request):
        counts: dict = {}
        for receipt in sel.receipts():
            tab = sel.row(receipt)["tab"]
            counts[tab] = counts.get(tab, 0) + 1
        return Response(counts)


class InspectionView(InspectionBase):
    permission_map = {"get": VIEW, "put": INSPECT}

    @extend_schema(tags=TAGS, responses=Object)
    def get(self, request, number):
        return self.detail(number)

    @extend_schema(tags=TAGS, request=InspectionEditSerializer, responses=Object)
    def put(self, request, number):
        data = self.data(InspectionEditSerializer)
        svc.update_inspection(number, data["lines"], version=data["version"], user=self.user)
        return self.detail(number)


class CompleteView(InspectionBase):
    permission_map = {"post": INSPECT}

    @extend_schema(tags=TAGS, request=InspectionCompleteSerializer, responses=Object)
    def post(self, request, number):
        data = self.data(InspectionCompleteSerializer)
        svc.complete_inspection(number, version=data["version"], user=self.user)
        return self.detail(number)


class ResolveHoldView(InspectionBase):
    permission_map = {"post": INSPECT}

    @extend_schema(tags=TAGS, request=HoldSerializer, responses=Object)
    def post(self, request, number):
        data = self.data(HoldSerializer)
        svc.resolve_hold(number, data["lines"], version=data["version"], user=self.user)
        return self.detail(number)
