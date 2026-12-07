from decimal import Decimal, InvalidOperation

from drf_spectacular.utils import OpenApiParameter, extend_schema, inline_serializer
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.core.auth import HasPermission, get_current_user
from apps.core.exceptions import DomainError
from apps.core.viewsets import make_lookup_viewset

from . import selectors, services
from .models import (
    Item,
    ItemType,
    MaterialType,
    StorageCondition,
    UnitOfMeasure,
    UomConversion,
)
from .serializers import (
    ItemSerializer,
    ItemTypeSerializer,
    MaterialTypeSerializer,
    StorageConditionSerializer,
    UnitOfMeasureSerializer,
    UomConversionSerializer,
)

ItemTypeViewSet = make_lookup_viewset(ItemType, ItemTypeSerializer)
MaterialTypeViewSet = make_lookup_viewset(MaterialType, MaterialTypeSerializer)
StorageConditionViewSet = make_lookup_viewset(StorageCondition, StorageConditionSerializer)

_Converted = inline_serializer(
    "UomConvertResult",
    {
        "from": serializers.CharField(),
        "to": serializers.CharField(),
        "qty": serializers.CharField(),
        "result": serializers.CharField(),
        "rounded": serializers.CharField(),
    },
)


class UnitOfMeasureViewSet(make_lookup_viewset(UnitOfMeasure, UnitOfMeasureSerializer)):
    @extend_schema(
        tags=["Masters"],
        parameters=[
            OpenApiParameter("from", str, description="UOM id or code"),
            OpenApiParameter("to", str, description="UOM id or code"),
            OpenApiParameter("qty", str, description="Decimal quantity"),
        ],
        responses=_Converted,
    )
    @action(detail=False, methods=["get"])
    def convert(self, request):
        q = request.query_params
        a, b = selectors.find_uom(q.get("from", "")), selectors.find_uom(q.get("to", ""))
        if not a or not b:
            raise DomainError(
                "Unknown unit.",
                code="validation_error",
                status_code=400,
                details={
                    "from": ["Unknown unit."] if not a else [],
                    "to": ["Unknown unit."] if not b else [],
                },
            )
        try:
            qty = Decimal(q.get("qty", ""))
        except InvalidOperation:
            raise DomainError(
                "qty must be a number.",
                code="validation_error",
                status_code=400,
                details={"qty": ["Enter a number."]},
            ) from None
        result = selectors.convert_quantity(qty, a, b)
        if result is None:
            raise DomainError(
                f"No conversion between {a.code} and {b.code}.",
                code="no_conversion",
                status_code=status.HTTP_404_NOT_FOUND,
            )
        step = Decimal(1).scaleb(-b.decimals)
        return Response(
            {
                "from": a.code,
                "to": b.code,
                "qty": str(qty),
                "result": str(result),
                "rounded": str(result.quantize(step)),
            }
        )


@extend_schema(tags=["Masters"])
class UomConversionViewSet(viewsets.ModelViewSet):
    permission_classes = [IsAuthenticated, HasPermission]
    permission_map = {
        **dict.fromkeys(["list", "retrieve"], "catalog.uomconversion.view"),
        "create": "catalog.uomconversion.add",
        **dict.fromkeys(
            ["update", "partial_update", "activate", "deactivate"], "catalog.uomconversion.change"
        ),
        "destroy": "catalog.uomconversion.delete",
    }
    queryset = UomConversion.objects.select_related("from_uom", "to_uom")
    serializer_class = UomConversionSerializer
    filter_backends: list = []

    def create(self, request, *args, **kwargs):
        ser = self.get_serializer(data=request.data)
        ser.is_valid(raise_exception=True)
        data = {k: v for k, v in ser.validated_data.items() if k != "version"}
        obj = services.create_conversion(data, user=get_current_user(request))
        return Response(self.get_serializer(obj).data, status=status.HTTP_201_CREATED)

    def update(self, request, *args, **kwargs):
        instance = self.get_object()
        ser = self.get_serializer(instance, data=request.data, partial=kwargs.pop("partial", False))
        ser.is_valid(raise_exception=True)
        if ser.validated_data.get("version") is None:
            raise DomainError(
                "version is required.",
                code="validation_error",
                status_code=400,
                details={"version": ["This field is required."]},
            )
        data = {k: v for k, v in ser.validated_data.items() if k != "version"}
        obj = services.update_conversion(
            instance, data, version=ser.validated_data["version"], user=get_current_user(request)
        )
        return Response(self.get_serializer(obj).data)

    def destroy(self, request, *args, **kwargs):
        services.delete_conversion(self.get_object(), user=get_current_user(request))
        return Response(status=status.HTTP_204_NO_CONTENT)


@extend_schema(tags=["Items"])
class ItemViewSet(viewsets.ModelViewSet):
    permission_classes = [IsAuthenticated, HasPermission]
    permission_map = {
        **dict.fromkeys(["list", "retrieve"], "catalog.item.view"),
        "create": "catalog.item.add",
        **dict.fromkeys(
            ["update", "partial_update", "activate", "deactivate"], "catalog.item.change"
        ),
        "destroy": "catalog.item.delete",
    }
    serializer_class = ItemSerializer
    filter_backends: list = []
    queryset = Item.objects.all()

    def get_queryset(self):
        q = self.request.query_params
        flag = {"true": True, "false": False}
        return selectors.list_items(
            search=q.get("search", ""),
            is_active=flag.get(q.get("is_active", "")),
            can_sell=flag.get(q.get("can_sell", "")),
        )

    def create(self, request, *args, **kwargs):
        ser = self.get_serializer(data=request.data)
        ser.is_valid(raise_exception=True)
        item = services.create_item(ser.validated_data, user=get_current_user(request))
        return Response(self.get_serializer(item).data, status=status.HTTP_201_CREATED)

    def update(self, request, *args, **kwargs):
        instance = self.get_object()
        ser = self.get_serializer(instance, data=request.data, partial=kwargs.pop("partial", False))
        ser.is_valid(raise_exception=True)
        version = ser.validated_data.get("version")
        if version is None:
            raise DomainError(
                "version is required.",
                code="validation_error",
                details={"version": ["This field is required."]},
                status_code=400,
            )
        item = services.update_item(
            instance, ser.validated_data, version=version, user=get_current_user(request)
        )
        return Response(self.get_serializer(item).data)

    def destroy(self, request, *args, **kwargs):
        services.delete_item(self.get_object(), user=get_current_user(request))
        return Response(status=status.HTTP_204_NO_CONTENT)

    @extend_schema(request=None, responses=ItemSerializer)
    @action(detail=True, methods=["post"])
    def activate(self, request, pk=None):
        item = services.set_item_active(self.get_object(), True, user=get_current_user(request))
        return Response(self.get_serializer(item).data)

    @extend_schema(request=None, responses=ItemSerializer)
    @action(detail=True, methods=["post"])
    def deactivate(self, request, pk=None):
        item = services.set_item_active(self.get_object(), False, user=get_current_user(request))
        return Response(self.get_serializer(item).data)
