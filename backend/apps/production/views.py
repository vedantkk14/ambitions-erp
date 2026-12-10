"""Thin, permission-gated endpoints for milestone A."""

from drf_spectacular.utils import OpenApiParameter, extend_schema, extend_schema_view
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core.api import BaseModelViewSet, VersionInputSerializer
from apps.core.auth import HasPermission, get_current_user

from . import (
    materials_serializers,
    models,
    output_serializers,
    planning_serializers,
    selectors,
    serializers,
)
from .services import (
    bom,
    completion,
    dashboard,
    execution,
    masters,
    materials,
    output,
    planning,
    qc,
    routing,
    workflow,
)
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


@extend_schema_view(
    create=extend_schema(parameters=[IDEMPOTENCY]),
    cancel=extend_schema(parameters=[IDEMPOTENCY]),
    hold=extend_schema(parameters=[IDEMPOTENCY]),
    resume=extend_schema(parameters=[IDEMPOTENCY]),
    short_close=extend_schema(parameters=[IDEMPOTENCY]),
    plan=extend_schema(parameters=[IDEMPOTENCY]),
)
class ProductionRequestViewSet(BaseModelViewSet):
    queryset = models.ProductionRequest.objects.select_related("item", "uom", "bom", "routing")
    serializer_class = planning_serializers.RequestSerializer
    permission_map = {
        "list": "production.view",
        "retrieve": "production.view",
        "create": "production_request.create",
        "update": "production_request.create",
        "partial_update": "production_request.create",
        "cancel": "production_request.cancel",
        "hold": "production_request.cancel",
        "resume": "production_request.cancel",
        "short_close": "production_request.cancel",
        "plan": "production.plan",
        "preview": "production.plan",
    }
    filterset_fields = {
        "status": ["exact"],
        "source_type": ["exact"],
        "item": ["exact"],
        "priority": ["exact"],
        "needs_engineering": ["exact"],
        "required_by": ["gte", "lte"],
    }
    search_fields = ["number", "notes"]
    ordering_fields = ["required_by", "priority", "created_at", "id"]
    ordering = ["-created_at", "-id"]

    def get_serializer_class(self):
        if self.action == "retrieve":
            return planning_serializers.RequestDetailSerializer
        return super().get_serializer_class()

    def get_queryset(self):
        queryset = super().get_queryset()
        if self.action != "list":
            return queryset
        at_risk = self.request.query_params.get("at_risk")
        if at_risk in {"true", "false"}:
            ids = [
                row.pk
                for row in queryset.only("pk")
                if bool(selectors.request_risk(row)) == (at_risk == "true")
            ]
            queryset = queryset.filter(pk__in=ids)
        return queryset

    def create(self, request, *args, **kwargs):
        parent_create = super().create
        return replay(request, lambda: parent_create(request, *args, **kwargs))

    @extend_schema(request=planning_serializers.ReasonInput, parameters=[IDEMPOTENCY])
    @action(detail=True, methods=["post"])
    def cancel(self, request, pk=None):
        def perform():
            payload = planning_serializers.ReasonInput(data=request.data)
            payload.is_valid(raise_exception=True)
            row = workflow.cancel_request(
                self.get_object(), user=get_current_user(request), **payload.validated_data
            )
            return Response(self.get_serializer(row).data)

        return replay(request, perform)

    @extend_schema(request=planning_serializers.ReasonInput, parameters=[IDEMPOTENCY])
    @action(detail=True, methods=["post"])
    def hold(self, request, pk=None):
        def perform():
            payload = planning_serializers.ReasonInput(data=request.data)
            payload.is_valid(raise_exception=True)
            row = workflow.hold_request(
                self.get_object(), user=get_current_user(request), **payload.validated_data
            )
            return Response(self.get_serializer(row).data)

        return replay(request, perform)

    @extend_schema(request=VersionInputSerializer, parameters=[IDEMPOTENCY])
    @action(detail=True, methods=["post"])
    def resume(self, request, pk=None):
        def perform():
            payload = VersionInputSerializer(data=request.data)
            payload.is_valid(raise_exception=True)
            row = workflow.resume_request(
                self.get_object(), user=get_current_user(request), **payload.validated_data
            )
            return Response(self.get_serializer(row).data)

        return replay(request, perform)

    @extend_schema(request=planning_serializers.ReasonInput, parameters=[IDEMPOTENCY])
    @action(detail=True, methods=["post"], url_path="short-close")
    def short_close(self, request, pk=None):
        def perform():
            payload = planning_serializers.ReasonInput(data=request.data)
            payload.is_valid(raise_exception=True)
            row = workflow.short_close_request(
                self.get_object(), user=get_current_user(request), **payload.validated_data
            )
            return Response(self.get_serializer(row).data)

        return replay(request, perform)

    @extend_schema(
        request=planning_serializers.PlanInput,
        responses=planning_serializers.WorkOrderSerializer(many=True),
        parameters=[IDEMPOTENCY],
    )
    @action(detail=True, methods=["post"])
    def plan(self, request, pk=None):
        def perform():
            payload = planning_serializers.PlanInput(data=request.data)
            payload.is_valid(raise_exception=True)
            values = payload.validated_data
            orders = planning.plan_request(
                self.get_object(),
                values["splits"],
                user=get_current_user(request),
                version=values["version"],
                preview_signature=values.get("preview_signature"),
            )
            return Response(
                planning_serializers.WorkOrderSerializer(orders, many=True).data, status=201
            )

        return replay(request, perform)

    @extend_schema(
        request=planning_serializers.PlanInput, responses=planning_serializers.PlanPreviewSerializer
    )
    @action(detail=True, methods=["post"])
    def preview(self, request, pk=None):
        payload = planning_serializers.PlanInput(data=request.data)
        payload.is_valid(raise_exception=True)
        values = payload.validated_data
        data = planning.preview_plan(
            self.get_object(),
            values["splits"],
            user=get_current_user(request),
            version=values["version"],
        )
        return Response(data)


@extend_schema_view(
    reschedule=extend_schema(parameters=[IDEMPOTENCY]),
    hold=extend_schema(parameters=[IDEMPOTENCY]),
    resume=extend_schema(parameters=[IDEMPOTENCY]),
    cancel=extend_schema(parameters=[IDEMPOTENCY]),
)
class WorkOrderViewSet(BaseModelViewSet):
    queryset = models.WorkOrder.objects.select_related(
        "production_request",
        "item",
        "uom",
        "bom",
        "routing",
    ).prefetch_related("operations__bookings")
    serializer_class = planning_serializers.WorkOrderSerializer
    permission_map = {
        "list": "production.view",
        "retrieve": "production.view",
        "reschedule": "production.plan",
        "hold": "work_order.hold",
        "resume": "work_order.hold",
        "cancel": "work_order.hold",
        "capacity": "production.view",
        "create_material_request": "material.request",
        "release": "work_order.release",
        "short_close": "work_order.close",
        "close": "work_order.close",
        "cost": "production.cost",
        "create_qc_inspection": "qc.inspect",
    }
    filterset_fields = {
        "status": ["exact"],
        "item": ["exact"],
        "priority": ["exact"],
        "production_request": ["exact"],
        "planned_start": ["gte", "lte"],
    }
    search_fields = ["number"]
    ordering_fields = ["planned_start", "priority", "created_at", "id"]
    ordering = ["-created_at", "-id"]

    @extend_schema(request=planning_serializers.RescheduleInput, parameters=[IDEMPOTENCY])
    @action(detail=True, methods=["post"])
    def reschedule(self, request, pk=None):
        def perform():
            payload = planning_serializers.RescheduleInput(data=request.data)
            payload.is_valid(raise_exception=True)
            values = payload.validated_data
            row = planning.reschedule_work_order(
                self.get_object(),
                values["new_start"],
                user=get_current_user(request),
                version=values["version"],
            )
            return Response(self.get_serializer(row).data)

        return replay(request, perform)

    @extend_schema(request=planning_serializers.ReasonInput, parameters=[IDEMPOTENCY])
    @action(detail=True, methods=["post"])
    def hold(self, request, pk=None):
        def perform():
            payload = planning_serializers.ReasonInput(data=request.data)
            payload.is_valid(raise_exception=True)
            row = workflow.hold_work_order(
                self.get_object(), user=get_current_user(request), **payload.validated_data
            )
            return Response(self.get_serializer(row).data)

        return replay(request, perform)

    @extend_schema(request=VersionInputSerializer, parameters=[IDEMPOTENCY])
    @action(detail=True, methods=["post"])
    def resume(self, request, pk=None):
        def perform():
            payload = VersionInputSerializer(data=request.data)
            payload.is_valid(raise_exception=True)
            row = workflow.resume_work_order(
                self.get_object(), user=get_current_user(request), **payload.validated_data
            )
            return Response(self.get_serializer(row).data)

        return replay(request, perform)

    @extend_schema(request=planning_serializers.ReasonInput, parameters=[IDEMPOTENCY])
    @action(detail=True, methods=["post"])
    def cancel(self, request, pk=None):
        def perform():
            payload = planning_serializers.ReasonInput(data=request.data)
            payload.is_valid(raise_exception=True)
            row = workflow.cancel_work_order(
                self.get_object(), user=get_current_user(request), **payload.validated_data
            )
            return Response(self.get_serializer(row).data)

        return replay(request, perform)

    @extend_schema(
        request=planning_serializers.CapacityInput,
        responses=planning_serializers.CapacitySerializer(many=True),
    )
    @action(detail=False, methods=["get"])
    def capacity(self, request):
        payload = planning_serializers.CapacityInput(data=request.query_params)
        payload.is_valid(raise_exception=True)
        values = payload.validated_data
        rows = planning.capacity_load(
            values["work_centre_ids"], values["date_from"], values["date_to"]
        )
        return Response(planning_serializers.CapacitySerializer(rows, many=True).data)

    @extend_schema(
        request=None,
        responses=materials_serializers.MaterialRequestSerializer,
        parameters=[IDEMPOTENCY],
    )
    @action(detail=True, methods=["post"], url_path="create-material-request")
    def create_material_request(self, request, pk=None):
        def perform():
            mr = materials.create_material_request(
                self.get_object(), user=get_current_user(request)
            )
            return Response(materials_serializers.MaterialRequestSerializer(mr).data, status=201)

        return replay(request, perform)

    @extend_schema(request=materials_serializers.ReleaseInput, parameters=[IDEMPOTENCY])
    @action(detail=True, methods=["post"])
    def release(self, request, pk=None):
        def perform():
            payload = materials_serializers.ReleaseInput(data=request.data)
            payload.is_valid(raise_exception=True)
            row = execution.release_work_order(
                self.get_object(), user=get_current_user(request), **payload.validated_data
            )
            return Response(self.get_serializer(row).data)

        return replay(request, perform)

    @extend_schema(request=output_serializers.ShortCloseInput, parameters=[IDEMPOTENCY])
    @action(detail=True, methods=["post"], url_path="short-close")
    def short_close(self, request, pk=None):
        def perform():
            payload = output_serializers.ShortCloseInput(data=request.data)
            payload.is_valid(raise_exception=True)
            row = completion.short_close_work_order(
                self.get_object(), user=get_current_user(request), **payload.validated_data
            )
            return Response(self.get_serializer(row).data)

        return replay(request, perform)

    @extend_schema(request=output_serializers.CloseWorkOrderInput, parameters=[IDEMPOTENCY])
    @action(detail=True, methods=["post"])
    def close(self, request, pk=None):
        def perform():
            payload = output_serializers.CloseWorkOrderInput(data=request.data)
            payload.is_valid(raise_exception=True)
            row = completion.close_work_order(
                self.get_object(), user=get_current_user(request), **payload.validated_data
            )
            return Response(self.get_serializer(row).data)

        return replay(request, perform)

    @extend_schema(request=None, responses=output_serializers.WorkOrderCostSerializer)
    @action(detail=True, methods=["get"])
    def cost(self, request, pk=None):
        data = completion.work_order_cost(self.get_object())
        return Response(output_serializers.WorkOrderCostSerializer(data).data)

    @extend_schema(
        request=output_serializers.CreateQCInspectionInput,
        responses=output_serializers.QCInspectionSerializer,
        parameters=[IDEMPOTENCY],
    )
    @action(detail=True, methods=["post"], url_path="create-qc-inspection")
    def create_qc_inspection(self, request, pk=None):
        def perform():
            payload = output_serializers.CreateQCInspectionInput(data=request.data)
            payload.is_valid(raise_exception=True)
            row = qc.create_qc_inspection(
                self.get_object(), user=get_current_user(request), **payload.validated_data
            )
            return Response(output_serializers.QCInspectionSerializer(row).data, status=201)

        return replay(request, perform)


class MaterialRequestViewSet(BaseModelViewSet):
    queryset = models.MaterialRequest.objects.select_related("work_order").prefetch_related(
        "lines__item"
    )
    serializer_class = materials_serializers.MaterialRequestSerializer
    permission_map = {
        "list": "production.view",
        "retrieve": "production.view",
        "check": "material.request",
    }
    filterset_fields = {"status": ["exact"], "work_order": ["exact"]}
    search_fields = ["number"]
    ordering_fields = ["created_at", "id"]
    ordering = ["-created_at", "-id"]

    @extend_schema(request=None, parameters=[IDEMPOTENCY])
    @action(detail=True, methods=["post"])
    def check(self, request, pk=None):
        def perform():
            row = materials.check_and_reserve(self.get_object(), user=get_current_user(request))
            return Response(self.get_serializer(row).data)

        return replay(request, perform)


class MaterialRequestLineViewSet(BaseModelViewSet):
    queryset = models.MaterialRequestLine.objects.select_related("material_request", "item", "uom")
    serializer_class = materials_serializers.MaterialRequestLineSerializer
    permission_map = {
        "list": "production.view",
        "retrieve": "production.view",
        "issue": "material.issue",
        "return_material": "material.issue",
    }
    filterset_fields = {"material_request": ["exact"], "status": ["exact"], "item": ["exact"]}
    ordering_fields = ["operation_sequence", "id"]
    ordering = ["operation_sequence", "id"]

    @extend_schema(request=materials_serializers.IssueInput, parameters=[IDEMPOTENCY])
    @action(detail=True, methods=["post"])
    def issue(self, request, pk=None):
        def perform():
            payload = materials_serializers.IssueInput(data=request.data)
            payload.is_valid(raise_exception=True)
            row = materials.issue_material(
                self.get_object(), user=get_current_user(request), **payload.validated_data
            )
            return Response(self.get_serializer(row).data)

        return replay(request, perform)

    @extend_schema(request=materials_serializers.ReturnInput, parameters=[IDEMPOTENCY])
    @action(detail=True, methods=["post"], url_path="return")
    def return_material(self, request, pk=None):
        def perform():
            payload = materials_serializers.ReturnInput(data=request.data)
            payload.is_valid(raise_exception=True)
            row = materials.return_material(
                self.get_object(), user=get_current_user(request), **payload.validated_data
            )
            return Response(self.get_serializer(row).data)

        return replay(request, perform)


class JobCardViewSet(BaseModelViewSet):
    queryset = models.JobCard.objects.select_related(
        "work_order", "operation", "machine", "shift"
    ).prefetch_related("operators", "time_logs")
    serializer_class = materials_serializers.JobCardSerializer
    permission_map = {
        "list": "production.view",
        "retrieve": "production.view",
        "assign": "job_card.execute",
        "start": "job_card.execute",
        "pause": "job_card.execute",
        "resume": "job_card.execute",
        "complete": "job_card.execute",
        "cancel": "job_card.execute",
        "record_output": "output.record",
    }
    filterset_fields = {
        "status": ["exact"],
        "work_order": ["exact"],
        "machine": ["exact"],
    }
    search_fields = ["number"]
    ordering_fields = ["planned_start", "id"]
    ordering = ["planned_start", "id"]

    @extend_schema(request=materials_serializers.AssignInput, parameters=[IDEMPOTENCY])
    @action(detail=True, methods=["post"])
    def assign(self, request, pk=None):
        def perform():
            payload = materials_serializers.AssignInput(data=request.data)
            payload.is_valid(raise_exception=True)
            row = execution.assign_job_card(
                self.get_object(), user=get_current_user(request), **payload.validated_data
            )
            return Response(self.get_serializer(row).data)

        return replay(request, perform)

    @extend_schema(request=VersionInputSerializer, parameters=[IDEMPOTENCY])
    @action(detail=True, methods=["post"])
    def start(self, request, pk=None):
        def perform():
            payload = VersionInputSerializer(data=request.data)
            payload.is_valid(raise_exception=True)
            row = execution.start_job_card(
                self.get_object(), user=get_current_user(request), **payload.validated_data
            )
            return Response(self.get_serializer(row).data)

        return replay(request, perform)

    @extend_schema(request=materials_serializers.PauseInput, parameters=[IDEMPOTENCY])
    @action(detail=True, methods=["post"])
    def pause(self, request, pk=None):
        def perform():
            payload = materials_serializers.PauseInput(data=request.data)
            payload.is_valid(raise_exception=True)
            row = execution.pause_job_card(
                self.get_object(), user=get_current_user(request), **payload.validated_data
            )
            return Response(self.get_serializer(row).data)

        return replay(request, perform)

    @extend_schema(request=VersionInputSerializer, parameters=[IDEMPOTENCY])
    @action(detail=True, methods=["post"])
    def resume(self, request, pk=None):
        def perform():
            payload = VersionInputSerializer(data=request.data)
            payload.is_valid(raise_exception=True)
            row = execution.resume_job_card(
                self.get_object(), user=get_current_user(request), **payload.validated_data
            )
            return Response(self.get_serializer(row).data)

        return replay(request, perform)

    @extend_schema(request=VersionInputSerializer, parameters=[IDEMPOTENCY])
    @action(detail=True, methods=["post"])
    def complete(self, request, pk=None):
        def perform():
            payload = VersionInputSerializer(data=request.data)
            payload.is_valid(raise_exception=True)
            row = execution.complete_job_card(
                self.get_object(), user=get_current_user(request), **payload.validated_data
            )
            return Response(self.get_serializer(row).data)

        return replay(request, perform)

    @extend_schema(request=planning_serializers.ReasonInput, parameters=[IDEMPOTENCY])
    @action(detail=True, methods=["post"])
    def cancel(self, request, pk=None):
        def perform():
            payload = planning_serializers.ReasonInput(data=request.data)
            payload.is_valid(raise_exception=True)
            row = execution.cancel_job_card(
                self.get_object(), user=get_current_user(request), **payload.validated_data
            )
            return Response(self.get_serializer(row).data)

        return replay(request, perform)

    @extend_schema(
        request=output_serializers.OutputInput,
        responses=output_serializers.ProductionOutputSerializer,
        parameters=[IDEMPOTENCY],
    )
    @action(detail=True, methods=["post"], url_path="record-output")
    def record_output(self, request, pk=None):
        def perform():
            payload = output_serializers.OutputInput(data=request.data)
            payload.is_valid(raise_exception=True)
            row = output.record_output(
                self.get_object(), user=get_current_user(request), **payload.validated_data
            )
            return Response(output_serializers.ProductionOutputSerializer(row).data, status=201)

        return replay(request, perform)


class ProductionOutputViewSet(BaseModelViewSet):
    queryset = models.ProductionOutput.objects.select_related(
        "job_card", "shift", "rejected_reason", "scrap_reason", "corrects"
    )
    serializer_class = output_serializers.ProductionOutputSerializer
    permission_map = {
        "list": "production.view",
        "retrieve": "production.view",
        "dispose": "output.record",
        "correct": "output.record",
    }
    filterset_fields = {"job_card": ["exact"], "is_correction": ["exact"]}
    ordering_fields = ["at", "id"]
    ordering = ["-at", "-id"]

    @extend_schema(request=output_serializers.DisposeInput, parameters=[IDEMPOTENCY])
    @action(detail=True, methods=["post"])
    def dispose(self, request, pk=None):
        def perform():
            payload = output_serializers.DisposeInput(data=request.data)
            payload.is_valid(raise_exception=True)
            row = output.dispose_rejection(
                self.get_object(), user=get_current_user(request), **payload.validated_data
            )
            return Response(self.get_serializer(row).data)

        return replay(request, perform)

    @extend_schema(request=output_serializers.CorrectInput, parameters=[IDEMPOTENCY])
    @action(detail=True, methods=["post"])
    def correct(self, request, pk=None):
        def perform():
            payload = output_serializers.CorrectInput(data=request.data)
            payload.is_valid(raise_exception=True)
            row = output.correct_output(
                self.get_object(), user=get_current_user(request), **payload.validated_data
            )
            return Response(self.get_serializer(row).data, status=201)

        return replay(request, perform)


class QCInspectionViewSet(BaseModelViewSet):
    queryset = models.QCInspection.objects.select_related(
        "work_order", "inspector"
    ).prefetch_related("results__parameter")
    serializer_class = output_serializers.QCInspectionSerializer
    permission_map = {
        "list": "production.view",
        "retrieve": "production.view",
        "complete": "qc.inspect",
    }
    filterset_fields = {"work_order": ["exact"], "status": ["exact"]}
    ordering_fields = ["created_at", "id"]
    ordering = ["-created_at", "-id"]

    @extend_schema(request=output_serializers.CompleteQCInspectionInput, parameters=[IDEMPOTENCY])
    @action(detail=True, methods=["post"])
    def complete(self, request, pk=None):
        def perform():
            payload = output_serializers.CompleteQCInspectionInput(data=request.data)
            payload.is_valid(raise_exception=True)
            values = payload.validated_data
            results = values.pop("results")
            row = qc.complete_qc_inspection(
                self.get_object(), results, user=get_current_user(request), **values
            )
            return Response(self.get_serializer(row).data)

        return replay(request, perform)


class DashboardView(APIView):
    permission_classes = [IsAuthenticated, HasPermission]
    required_permission = "production.view"

    @extend_schema(
        parameters=[
            OpenApiParameter("date_from", str, OpenApiParameter.QUERY, required=False),
            OpenApiParameter("date_to", str, OpenApiParameter.QUERY, required=False),
            OpenApiParameter("shift", int, OpenApiParameter.QUERY, required=False),
            OpenApiParameter("work_centre", int, OpenApiParameter.QUERY, required=False),
        ],
        responses=output_serializers.DashboardSerializer,
    )
    def get(self, request):
        payload = output_serializers.DashboardQuerySerializer(data=request.query_params)
        payload.is_valid(raise_exception=True)
        data = dashboard.dashboard(**payload.validated_data)
        return Response(output_serializers.DashboardSerializer(data).data)
