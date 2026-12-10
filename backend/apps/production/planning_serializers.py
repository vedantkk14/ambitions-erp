"""Planning input validation and explicit, read-only scheduling output."""

from decimal import Decimal

from django.db.models import Max
from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.core.api import BaseModelSerializer, VersionInputSerializer

from . import models, selectors
from .services import requests


class HistorySerializer(BaseModelSerializer):
    class Meta:
        model = models.StatusHistory
        fields = [
            "document_type",
            "document_id",
            "from_status",
            "to_status",
            "reason",
            "user",
            "at",
        ]


class BookingSerializer(BaseModelSerializer):
    start = serializers.SerializerMethodField()
    end = serializers.SerializerMethodField()

    def get_start(self, obj) -> str:
        return obj.period.lower.isoformat()

    def get_end(self, obj) -> str:
        return obj.period.upper.isoformat()

    class Meta:
        model = models.MachineBooking
        fields = ["machine", "start", "end", "at_risk", "risk_reason"]


class WorkOrderOperationSerializer(BaseModelSerializer):
    status = serializers.CharField(read_only=True)
    bookings = BookingSerializer(many=True, read_only=True)

    class Meta:
        model = models.WorkOrderOperation
        fields = [
            "sequence",
            "name",
            "work_centre",
            "setup_minutes",
            "run_minutes_per_unit",
            "is_qc_point",
            "instructions",
            "planned_machine",
            "planned_start",
            "planned_end",
            "actual_start",
            "actual_end",
            "status",
            "bookings",
        ]


class WorkOrderSerializer(BaseModelSerializer):
    status = serializers.CharField(read_only=True)
    priority = serializers.CharField(read_only=True)
    operations = WorkOrderOperationSerializer(many=True, read_only=True)
    at_risk_reasons = serializers.SerializerMethodField()
    at_risk = serializers.SerializerMethodField()

    def get_at_risk_reasons(self, obj) -> list[str]:
        return selectors.work_order_risk(obj)

    def get_at_risk(self, obj) -> bool:
        return bool(selectors.work_order_risk(obj))

    class Meta:
        model = models.WorkOrder
        fields = [
            "number",
            "production_request",
            "item",
            "qty",
            "uom",
            "qty_base",
            "bom",
            "routing",
            "status",
            "priority",
            "planned_start",
            "planned_end",
            "actual_start",
            "actual_end",
            "qty_good_base",
            "qty_rejected_base",
            "qty_scrap_base",
            "qty_accepted_base",
            "hold_reason",
            "close_reason",
            "at_risk",
            "at_risk_reasons",
            "operations",
        ]
        read_only_fields = fields


class RequestSerializer(BaseModelSerializer):
    status = serializers.CharField(read_only=True)
    engineering_reasons = serializers.SerializerMethodField()
    at_risk = serializers.SerializerMethodField()
    at_risk_reasons = serializers.SerializerMethodField()
    expected_completion = serializers.SerializerMethodField()

    def get_engineering_reasons(self, obj) -> list[str]:
        return selectors.engineering_reasons(obj)

    def get_at_risk_reasons(self, obj) -> list[str]:
        return selectors.request_risk(obj)

    def get_at_risk(self, obj) -> bool:
        return bool(selectors.request_risk(obj))

    def get_expected_completion(self, obj) -> str | None:
        end = obj.work_orders.exclude(status="CANCELLED").aggregate(end=Max("planned_end"))["end"]
        return end.isoformat() if end else None

    def create(self, validated_data):
        user = self.actor(validated_data)
        validated_data.pop("version", None)
        item, uom = validated_data.pop("item"), validated_data.pop("uom")
        validated_data.setdefault("source_line_id", None)
        return requests.create_request(item_id=item.pk, uom_id=uom.pk, user=user, **validated_data)

    def update(self, instance, validated_data):
        user = self.actor(validated_data)
        version = validated_data.pop("version")
        return requests.update_request(instance, validated_data, user=user, version=version)

    class Meta:
        model = models.ProductionRequest
        fields = [
            "number",
            "source_type",
            "source_id",
            "source_line_id",
            "item",
            "qty",
            "uom",
            "qty_base",
            "required_by",
            "priority",
            "status",
            "bom",
            "routing",
            "needs_engineering",
            "qty_planned_base",
            "qty_completed_base",
            "qty_accepted_base",
            "notes",
            "hold_reason",
            "cancel_reason",
            "at_risk",
            "at_risk_reasons",
            "engineering_reasons",
            "expected_completion",
        ]
        read_only_fields = [
            "number",
            "qty_base",
            "status",
            "bom",
            "routing",
            "needs_engineering",
            "qty_planned_base",
            "qty_completed_base",
            "qty_accepted_base",
            "hold_reason",
            "cancel_reason",
        ]
        # Source idempotency is handled under the source lock, not a unique precheck.
        validators = []


class RequestDetailSerializer(RequestSerializer):
    work_orders = WorkOrderSerializer(many=True, read_only=True)
    history = serializers.SerializerMethodField()

    @extend_schema_field(HistorySerializer(many=True))
    def get_history(self, obj):
        rows = models.StatusHistory.objects.filter(
            document_type="productionrequest", document_id=obj.pk
        )
        return HistorySerializer(rows, many=True).data

    class Meta(RequestSerializer.Meta):
        fields = [*RequestSerializer.Meta.fields, "work_orders", "history"]


class ReasonInput(VersionInputSerializer):
    reason = serializers.CharField(trim_whitespace=True, allow_blank=False)


class SplitInput(serializers.Serializer):
    qty = serializers.DecimalField(max_digits=18, decimal_places=4, min_value=Decimal("0.0001"))
    planned_start = serializers.DateTimeField(required=False, allow_null=True)
    machine_overrides = serializers.DictField(
        child=serializers.IntegerField(min_value=1), required=False
    )

    def validate_machine_overrides(self, value):
        if any(not key.isdigit() or int(key) < 1 for key in value):
            raise serializers.ValidationError("Keys must be operation sequence numbers.")
        return value


class PlanInput(VersionInputSerializer):
    splits = SplitInput(many=True, allow_empty=False, max_length=100)
    preview_signature = serializers.CharField(required=False, min_length=64, max_length=64)


class RescheduleInput(VersionInputSerializer):
    new_start = serializers.DateTimeField()


class PreviewOperationSerializer(serializers.Serializer):
    sequence = serializers.IntegerField()
    name = serializers.CharField()
    work_centre = serializers.IntegerField()
    planned_machine = serializers.IntegerField()
    planned_start = serializers.DateTimeField()
    planned_end = serializers.DateTimeField()
    is_qc_point = serializers.BooleanField()


class PreviewOrderSerializer(serializers.Serializer):
    qty = serializers.DecimalField(max_digits=18, decimal_places=4)
    qty_base = serializers.DecimalField(max_digits=18, decimal_places=4)
    planned_start = serializers.DateTimeField()
    planned_end = serializers.DateTimeField()
    at_risk_reasons = serializers.ListField(child=serializers.CharField())
    operations = PreviewOperationSerializer(many=True)


class PlanPreviewSerializer(serializers.Serializer):
    work_orders = PreviewOrderSerializer(many=True)
    signature = serializers.CharField()
    at_risk = serializers.BooleanField()


class CapacityInput(serializers.Serializer):
    work_centre_ids = serializers.ListField(
        child=serializers.IntegerField(min_value=1), required=False, default=list
    )
    date_from = serializers.DateField()
    date_to = serializers.DateField()


class CapacitySerializer(serializers.Serializer):
    work_centre_id = serializers.IntegerField()
    work_centre_name = serializers.CharField()
    date = serializers.DateField()
    available_minutes = serializers.DecimalField(max_digits=18, decimal_places=4)
    booked_minutes = serializers.DecimalField(max_digits=18, decimal_places=4)
    utilisation_pct = serializers.DecimalField(max_digits=18, decimal_places=4, allow_null=True)
