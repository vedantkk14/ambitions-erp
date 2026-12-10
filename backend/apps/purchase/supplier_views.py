"""Supplier, mapping, item-picker and dashboard endpoints under /api/v1/purchase/."""

from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core.auth import HasPermission, get_current_user, has_permission
from apps.core.exceptions import DomainError

from . import supplier_selectors as sel
from . import supplier_serializers as ser
from . import supplier_services as svc
from .models import ItemSupplier, Supplier
from .views import Pagination

VIEW, EDIT, STATUS, BANK = "supplier.view", "supplier.edit", "supplier.status", "supplier.bank"
PRICE, MAP_EDIT = "price.view", "mapping.edit"
TAGS = ["Suppliers"]
_LIST = [OpenApiParameter(n, str) for n in ("search", "ordering", "page", "page_size")]
Object = OpenApiTypes.OBJECT
ObjectList = OpenApiTypes.OBJECT  # a JSON array of objects
Created = inline_serializer("Created", {"created": serializers.IntegerField()})


def _order(rows, ordering):
    if not ordering:
        return rows
    key, desc = ordering.lstrip("-"), ordering.startswith("-")
    key = "".join(
        "_" + c.lower() if c.isupper() else c for c in key
    )  # supplierName → supplier_name

    def sort_key(row):
        value = row.get(key)
        return (value is None, str(value).lower() if isinstance(value, str) else value or 0)

    return sorted(rows, key=sort_key, reverse=desc)


def _page(view, request, rows):
    paginator = Pagination()
    return paginator.get_paginated_response(paginator.paginate_queryset(rows, request, view=view))


class Base(APIView):
    permission_classes = [IsAuthenticated, HasPermission]
    permission_map = {"get": VIEW}

    def data(self, serializer_class, **kw):
        serializer = serializer_class(data=self.request.data, **kw)
        serializer.is_valid(raise_exception=True)
        return dict(serializer.validated_data)

    @property
    def user(self):
        return get_current_user(self.request)

    def can(self, code) -> bool:
        return has_permission(self.user, code)

    def supplier(self, s):
        return sel.supplier_payload(s, can_bank=self.can(BANK), can_price=self.can(PRICE))

    def mapping(self, m):
        return sel.mapping_payload(m, can_price=self.can(PRICE))


def _find(code) -> Supplier:
    found = sel.suppliers().filter(code=code).first()
    if found is None:
        raise DomainError("Unknown supplier.", code="not_found", status_code=404)
    return found


class SupplierListView(Base):
    permission_map = {"get": VIEW, "post": EDIT}

    @extend_schema(
        operation_id="purchase_suppliers_list", tags=TAGS, parameters=_LIST, responses=Object
    )
    def get(self, request):
        q = request.query_params
        rows = [
            s for s in sel.filter_suppliers(q) if not q.get("status") or s.status == q["status"]
        ]
        payload = _order([self.supplier(s) for s in rows], q.get("ordering") or "code")
        return _page(self, request, payload)

    @extend_schema(tags=TAGS, request=ser.SupplierWriteSerializer, responses={201: Object})
    def post(self, request):
        data = self.data(ser.SupplierWriteSerializer)
        supplier = svc.create_supplier(data, bank_allowed=self.can(BANK), user=self.user)
        return Response(self.supplier(_find(supplier.code)), status=201)


class SupplierCountsView(Base):
    @extend_schema(tags=TAGS, parameters=_LIST, responses=Object)
    def get(self, request):
        return Response(sel.supplier_counts(request.query_params))


class SupplierDuplicatesView(Base):
    @extend_schema(
        tags=TAGS,
        parameters=[OpenApiParameter(n, str) for n in ("name", "trn", "exclude")],
        responses=ObjectList,
    )
    def get(self, request):
        q = request.query_params
        return Response(sel.duplicates(q.get("name", ""), q.get("trn", ""), q.get("exclude")))


class SupplierView(Base):
    permission_map = {"get": VIEW, "put": EDIT, "delete": EDIT}

    @extend_schema(operation_id="purchase_suppliers_read", tags=TAGS, responses=Object)
    def get(self, request, code):
        return Response(self.supplier(_find(code)))

    @extend_schema(tags=TAGS, request=ser.SupplierWriteSerializer, responses=Object)
    def put(self, request, code):
        data = self.data(ser.SupplierWriteSerializer)
        if "version" not in data:
            raise DomainError("Send the current version.", code="version_required", status_code=400)
        svc.update_supplier(
            code, data, version=data["version"], status_allowed=self.can(STATUS),
            bank_allowed=self.can(BANK), user=self.user,
        )  # fmt: skip
        return Response(self.supplier(_find(code)))

    @extend_schema(tags=TAGS, responses={204: None})
    def delete(self, request, code):
        svc.delete_supplier(code, user=self.user)
        return Response(status=204)


class SupplierStatusView(Base):
    permission_map = {"post": STATUS}

    @extend_schema(tags=TAGS, request=ser.SupplierStatusSerializer, responses=Object)
    def post(self, request, code):
        data = self.data(ser.SupplierStatusSerializer)
        svc.set_status(
            code, data["status"], data["reason"], version=data["version"], user=self.user
        )
        return Response(self.supplier(_find(code)))


# ---------- mapping ----------


def _mapping(pk) -> ItemSupplier:
    found = sel.mappings().filter(pk=pk).first()
    if found is None:
        raise DomainError("Unknown mapping.", code="not_found", status_code=404)
    return found


def _filtered_mappings(q):
    rows = sel.filter_mappings(q)
    status = q.get("status")
    if status == "preferred":
        rows = [m for m in rows if m.preferred]
    elif status == "expired":
        rows = [m for m in rows if sel.mapping_payload(m, can_price=False)["expired"]]
    elif status == "on_hold":
        rows = [m for m in rows if m.supplier.status != Supplier.Status.ACTIVE]
    return rows


class MappingListView(Base):
    permission_map = {"get": VIEW, "post": MAP_EDIT}

    @extend_schema(
        operation_id="purchase_item_suppliers_list", tags=TAGS, parameters=_LIST, responses=Object
    )
    def get(self, request):
        q = request.query_params
        default = "supplier_name" if q.get("view") == "supplier" else "item_code"
        payload = [self.mapping(m) for m in _filtered_mappings(q)]
        return _page(self, request, _order(payload, q.get("ordering") or default))

    @extend_schema(tags=TAGS, request=ser.MappingWriteSerializer, responses={201: Object})
    def post(self, request):
        data = self.data(ser.MappingWriteSerializer)
        made = svc.create_mapping(data, price_allowed=self.can(PRICE), user=self.user)
        return Response(self.mapping(_mapping(made.pk)), status=201)


class MappingCountsView(Base):
    @extend_schema(tags=TAGS, parameters=_LIST, responses=Object)
    def get(self, request):
        return Response(sel.mapping_counts(request.query_params))


class MappingView(Base):
    permission_map = {"get": VIEW, "put": MAP_EDIT, "delete": MAP_EDIT}

    @extend_schema(operation_id="purchase_item_suppliers_read", tags=TAGS, responses=Object)
    def get(self, request, pk):
        return Response(self.mapping(_mapping(pk)))

    @extend_schema(tags=TAGS, request=ser.MappingWriteSerializer, responses=Object)
    def put(self, request, pk):
        data = self.data(ser.MappingWriteSerializer)
        if "version" not in data:
            raise DomainError("Send the current version.", code="version_required", status_code=400)
        svc.update_mapping(
            pk, data, version=data["version"], price_allowed=self.can(PRICE), user=self.user
        )
        return Response(self.mapping(_mapping(pk)))

    @extend_schema(tags=TAGS, responses={204: None})
    def delete(self, request, pk):
        svc.delete_mapping(pk, user=self.user)
        return Response(status=204)


class MappingPreferredView(Base):
    permission_map = {"post": MAP_EDIT}

    @extend_schema(tags=TAGS, request=None, responses=Object)
    def post(self, request, pk):
        svc.set_preferred(pk, user=self.user)
        return Response(self.mapping(_mapping(pk)))


class MappingValidateView(Base):
    permission_map = {"post": VIEW}

    @extend_schema(tags=TAGS, request=ser.MappingRowsSerializer, responses=ObjectList)
    def post(self, request):
        return Response(svc.validate_rows(self.data(ser.MappingRowsSerializer)["rows"]))


class MappingBulkView(Base):
    permission_map = {"post": MAP_EDIT}

    @extend_schema(tags=TAGS, request=ser.MappingRowsSerializer, responses={201: Created})
    def post(self, request):
        rows = self.data(ser.MappingRowsSerializer)["rows"]
        try:
            count = svc.bulk_create(rows, price_allowed=self.can(PRICE), user=self.user)
        except DomainError as exc:
            if exc.error_code == "invalid_rows":
                exc.extra = {"rows": svc.validate_rows(rows)}
            raise
        return Response({"created": count}, status=201)


class MappingLookupsView(Base):
    @extend_schema(tags=TAGS, responses=Object)
    def get(self, request):
        return Response(
            {
                "items": [{"id": r["id"], "code": r["code"]} for r in sel.item_rows({})],
                "suppliers": [
                    {"id": s.code, "code": s.code, "status": s.status} for s in sel.suppliers()
                ],
            }
        )


# ---------- items, lookups, dashboard ----------


class CatalogItemsView(Base):
    @extend_schema(
        operation_id="purchase_catalog_items_list",
        tags=TAGS,
        parameters=[*_LIST, OpenApiParameter("category", str), OpenApiParameter("unmapped", bool)],
        responses=Object,
    )
    def get(self, request):
        q = request.query_params
        return _page(self, request, _order(sel.item_rows(q), q.get("ordering") or "code"))


class CatalogItemView(Base):
    @extend_schema(operation_id="purchase_catalog_items_read", tags=TAGS, responses=Object)
    def get(self, request, ref):
        found = next((r for r in sel.item_rows({}) if r["id"] == ref), None)
        if found is None:
            raise DomainError("Unknown item.", code="not_found", status_code=404)
        return Response(found)


class LookupsView(Base):
    @extend_schema(tags=TAGS, responses=Object)
    def get(self, request):
        return Response(sel.lookups())


class DashboardView(Base):
    @extend_schema(tags=TAGS, responses=Object)
    def get(self, request):
        return Response(sel.dashboard())
