"""Thin, permission-gated endpoints for milestone A."""

from drf_spectacular.utils import OpenApiParameter, extend_schema, extend_schema_view
from rest_framework.decorators import action
from rest_framework.response import Response

from apps.core.api import BaseModelViewSet, VersionInputSerializer
from apps.core.auth import get_current_user

from . import models, serializers
from .services import bom, masters, routing
from .services.idempotency import replay
from .services.lifecycle import set_engineering_active

IDEMPOTENCY = OpenApiParameter("Idempotency-Key", str, OpenApiParameter.HEADER, required=False)


@extend_schema_view(
    create=extend_schema(parameters=[IDEMPOTENCY]),
    activate=extend_schema(parameters=[IDEMPOTENCY]),
    deactivate=extend_schema(parameters=[IDEMPOTENCY]),
)
class ProductionViewSet(BaseModelViewSet):
    permission_map = {
        "list": "production.view",
        "retrieve": "production.view",
        "create": "production.masters.edit",
        "update": "production.masters.edit",
        "partial_update": "production.masters.edit",
        "destroy": "production.masters.edit",
        "activate": "production.masters.edit",
        "deactivate": "production.masters.edit",
    }
    ordering_fields = ["id", "created_at", "updated_at"]
    ordering = ["id"]

    def create(self, request, *args, **kwargs):
        parent_create = super().create
        return replay(request, lambda: parent_create(request, *args, **kwargs))

    def change_active(self, request, active, data):
        def perform():
            payload = VersionInputSerializer(data=data)
            payload.is_valid(raise_exception=True)
            row = self.get_object()
            service = (
                set_engineering_active
                if isinstance(
                    row, (models.BOM, models.BOMLine, models.Routing, models.RoutingOperation)
                )
                else masters.set_master_active
            )
            result = service(
                row,
                active,
                version=payload.validated_data["version"],
                user=get_current_user(request),
            )
            return Response(self.get_serializer(result).data)

        return replay(request, perform) if request.method == "POST" else perform()


class WorkCentreViewSet(ProductionViewSet):
    queryset = models.WorkCentre.objects.all()
    serializer_class = serializers.WorkCentreSerializer
    search_fields = ["code", "name"]
    filterset_fields = ["default_shift"]


class ShiftViewSet(ProductionViewSet):
    queryset = models.Shift.objects.all()
    serializer_class = serializers.ShiftSerializer
    search_fields = ["code", "name"]


class MachineViewSet(ProductionViewSet):
    queryset = models.Machine.objects.select_related("work_centre", "capacity_uom")
    serializer_class = serializers.MachineSerializer
    permission_map = {
        **ProductionViewSet.permission_map,
        "retrieve": "production.machines",
        "timeline": "production.machines",
        "change_status": "production.masters.edit",
    }
    search_fields = ["code", "name", "serial_no"]
    filterset_fields = ["work_centre", "status", "machine_type"]

    @extend_schema(
        request=serializers.MachineStatusInput,
        responses=serializers.MachineSerializer,
        parameters=[IDEMPOTENCY],
    )
    @action(detail=True, methods=["post"], url_path="change-status")
    def change_status(self, request, pk=None):
        def perform():
            payload = serializers.MachineStatusInput(data=request.data)
            payload.is_valid(raise_exception=True)
            row = masters.set_machine_status(
                self.get_object(), user=get_current_user(request), **payload.validated_data
            )
            return Response(self.get_serializer(row).data)

        return replay(request, perform)

    @extend_schema(responses=serializers.MachineStatusLogSerializer(many=True))
    @action(detail=True, methods=["get"])
    def timeline(self, request, pk=None):
        rows = self.get_object().status_logs.all()
        return self.get_paginated_response(
            serializers.MachineStatusLogSerializer(self.paginate_queryset(rows), many=True).data
        )


class OperatorViewSet(ProductionViewSet):
    queryset = models.Operator.objects.all()
    serializer_class = serializers.OperatorSerializer
    search_fields = ["employee_code", "full_name"]
    filterset_fields = ["primary_work_centre", "shift"]


class ReasonCodeViewSet(ProductionViewSet):
    queryset = models.ReasonCode.objects.all()
    serializer_class = serializers.ReasonCodeSerializer
    search_fields = ["code", "name"]
    filterset_fields = ["category"]


class CalendarViewSet(ProductionViewSet):
    queryset = models.WorkingCalendar.objects.all()
    serializer_class = serializers.CalendarSerializer
    permission_map = {**ProductionViewSet.permission_map, "windows": "production.view"}

    @extend_schema(
        parameters=[
            OpenApiParameter("work_centre", int, required=True),
            OpenApiParameter("start_dt", str, required=True),
            OpenApiParameter("end_dt", str, required=True),
        ],
        responses=serializers.WorkingWindowSerializer(many=True),
    )
    @action(detail=False, methods=["get"])
    def windows(self, request):
        payload = serializers.WorkingWindowInput(data=request.query_params)
        payload.is_valid(raise_exception=True)
        windows = masters.working_windows(**payload.validated_data)
        return Response(
            serializers.WorkingWindowSerializer(
                [{"start": a, "end": b} for a, b in windows], many=True
            ).data
        )


class HolidayViewSet(ProductionViewSet):
    queryset = models.Holiday.objects.all()
    serializer_class = serializers.HolidaySerializer
    search_fields = ["name"]
    filterset_fields = {"date": ["gte", "lte"]}
    ordering_fields = ["date", "id"]


class EngineeringViewSet(ProductionViewSet):
    edit_permission = "routing.edit"
    permission_map = {
        **ProductionViewSet.permission_map,
        **{
            key: "routing.edit"
            for key in ["create", "update", "partial_update", "destroy", "deactivate", "copy"]
        },
        "activate": "routing.activate",
        "restore": "routing.edit",
    }
    filterset_fields = {"item": ["exact"], "status": ["exact"], "effective_from": ["gte", "lte"]}
    search_fields = ["item__code", "item__name", "notes"]
    ordering_fields = ["revision", "created_at", "effective_from", "id"]
    activator = staticmethod(routing.activate_routing)
    copier = staticmethod(routing.copy_routing)

    @extend_schema(request=VersionInputSerializer, parameters=[IDEMPOTENCY])
    @action(detail=True, methods=["post"])
    def restore(self, request, pk=None):
        return self.change_active(request, True, request.data)

    @extend_schema(request=VersionInputSerializer, parameters=[IDEMPOTENCY])
    @action(detail=True, methods=["post"])
    def activate(self, request, pk=None):
        def perform():
            payload = VersionInputSerializer(data=request.data)
            payload.is_valid(raise_exception=True)
            row = self.activator(
                self.get_object(), user=get_current_user(request), **payload.validated_data
            )
            return Response(self.get_serializer(row).data)

        return replay(request, perform)

    @extend_schema(request=None, parameters=[IDEMPOTENCY])
    @action(detail=True, methods=["post"])
    def copy(self, request, pk=None):
        return replay(
            request,
            lambda: Response(
                self.get_serializer(
                    self.copier(self.get_object(), user=get_current_user(request))
                ).data,
                status=201,
            ),
        )


class RoutingViewSet(EngineeringViewSet):
    queryset = models.Routing.objects.select_related("item")
    serializer_class = serializers.RoutingSerializer


class BOMViewSet(EngineeringViewSet):
    queryset = models.BOM.objects.select_related("item", "base_uom", "routing")
    serializer_class = serializers.BOMSerializer
    permission_map = {
        **EngineeringViewSet.permission_map,
        **{
            key: "bom.edit"
            for key in ["create", "update", "partial_update", "destroy", "deactivate", "copy"]
        },
        "activate": "bom.activate",
        "restore": "bom.edit",
        "explode": "production.view",
        "where_used": "production.view",
    }
    activator = staticmethod(bom.activate_bom)
    copier = staticmethod(bom.copy_bom)

    @extend_schema(
        request=serializers.ExplosionInput,
        responses=serializers.RequirementSerializer(many=True),
        parameters=[IDEMPOTENCY],
    )
    @action(detail=True, methods=["post"])
    def explode(self, request, pk=None):
        def perform():
            payload = serializers.ExplosionInput(data=request.data)
            payload.is_valid(raise_exception=True)
            row = self.get_object()
            values = payload.validated_data
            rows = bom.explode_bom(
                row.item_id,
                values["quantity"],
                values.get("uom_id"),
                bom_id=row.pk,
                multi_level=values["multi_level"],
            )
            return Response(serializers.RequirementSerializer(rows, many=True).data)

        return replay(request, perform)

    @extend_schema(responses=serializers.BOMLineSerializer(many=True))
    @action(detail=True, methods=["get"], url_path="where-used")
    def where_used(self, request, pk=None):
        rows = (
            models.BOMLine.objects.active()
            .filter(component_id=self.get_object().item_id, bom__is_active=True)
            .order_by("bom_id", "sequence")
        )
        return self.get_paginated_response(
            serializers.BOMLineSerializer(self.paginate_queryset(rows), many=True).data
        )


class OperationViewSet(ProductionViewSet):
    queryset = models.RoutingOperation.objects.all()
    serializer_class = serializers.OperationSerializer
    filterset_fields = ["routing", "work_centre"]
    search_fields = ["name"]
    permission_map = {
        key: ("production.view" if key in {"list", "retrieve"} else "routing.edit")
        for key in ProductionViewSet.permission_map
    }


class BOMLineViewSet(ProductionViewSet):
    queryset = models.BOMLine.objects.all()
    serializer_class = serializers.BOMLineSerializer
    filterset_fields = ["bom", "component"]
    search_fields = ["component__code", "component__name"]
    permission_map = {
        key: ("production.view" if key in {"list", "retrieve"} else "bom.edit")
        for key in ProductionViewSet.permission_map
    }
