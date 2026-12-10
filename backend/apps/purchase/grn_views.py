"""GRN and purchase return endpoints under /api/v1/purchase/."""

from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import serializers
from rest_framework.response import Response

from apps.core.exceptions import DomainError

from . import grn_selectors as sel
from . import grn_services as svc
from .po_views import Base
from .views import Pagination

VIEW, POST = "grn.view", "grn.post"
TAGS = ["Goods receipt notes"]
RETURN_TAGS = ["Purchase returns"]
Object = OpenApiTypes.OBJECT
_LIST = [OpenApiParameter(n, str) for n in ("tab", "search", "page", "page_size")]


class GrnCreateSerializer(serializers.Serializer):
    inspection_number = serializers.CharField(max_length=30)


class GrnEditSerializer(serializers.Serializer):
    version = serializers.IntegerField()
    location = serializers.CharField(max_length=20)


class GrnPostSerializer(serializers.Serializer):
    version = serializers.IntegerField()


class GrnBase(Base):
    permission_map = {"get": VIEW}

    def detail(self, number, status=200):
        found = sel.grns().filter(number=number).first()
        if found is None:
            raise DomainError("Unknown GRN.", code="not_found", status_code=404)
        return Response(sel.detail(found, self.user), status=status)


class GrnListView(GrnBase):
    permission_map = {"get": VIEW, "post": POST}

    @extend_schema(
        operation_id="v1_purchase_grns_list", tags=TAGS, parameters=_LIST, responses=Object
    )
    def get(self, request):
        """`tab` is READY (inspected, not yet in stock) or POSTED."""
        q = request.query_params
        search = (q.get("search") or "").strip().lower()
        rows = []
        for r in sel.queue():
            text = [r["number"], r["inspection_number"], r["receipt_number"], r["po_number"]]
            text += [r["supplier"], *r["items"]]
            if search and not any(search in v.lower() for v in text):
                continue
            if q.get("tab") and r["tab"] != q["tab"]:
                continue
            rows.append(r)
        paginator = Pagination()
        page = paginator.paginate_queryset(rows, request, view=self)
        return paginator.get_paginated_response(page)

    @extend_schema(tags=TAGS, request=GrnCreateSerializer, responses={201: Object})
    def post(self, request):
        data = self.data(GrnCreateSerializer)
        found = svc.create_grn(data["inspection_number"], user=self.user)
        return self.detail(found.number, status=201)


class GrnCountsView(GrnBase):
    @extend_schema(tags=TAGS, responses=Object)
    def get(self, request):
        counts: dict = {}
        for r in sel.queue():
            counts[r["tab"]] = counts.get(r["tab"], 0) + 1
        return Response(counts)


class GrnView(GrnBase):
    permission_map = {"get": VIEW, "put": POST}

    @extend_schema(tags=TAGS, responses=Object)
    def get(self, request, number):
        return self.detail(number)

    @extend_schema(tags=TAGS, request=GrnEditSerializer, responses=Object)
    def put(self, request, number):
        data = self.data(GrnEditSerializer)
        svc.set_location(number, data["location"], version=data["version"], user=self.user)
        return self.detail(number)


class GrnPostView(GrnBase):
    permission_map = {"post": POST}

    @extend_schema(tags=TAGS, request=GrnPostSerializer, responses=Object)
    def post(self, request, number):
        data = self.data(GrnPostSerializer)
        svc.post_grn(number, version=data["version"], user=self.user)
        return self.detail(number)


class ReturnBase(Base):
    permission_map = {"get": "purchase_return.view"}

    def detail(self, number):
        found = sel.returns().filter(number=number).first()
        if found is None:
            raise DomainError("Unknown return.", code="not_found", status_code=404)
        return Response(sel.return_detail(found, self.user))


class ReturnView(ReturnBase):
    @extend_schema(tags=RETURN_TAGS, responses=Object)
    def get(self, request, number):
        return self.detail(number)


class ReturnPostView(ReturnBase):
    permission_map = {"post": "purchase_return.post"}

    @extend_schema(tags=RETURN_TAGS, request=GrnPostSerializer, responses=Object)
    def post(self, request, number):
        data = self.data(GrnPostSerializer)
        svc.post_return(number, version=data["version"], user=self.user)
        return self.detail(number)
