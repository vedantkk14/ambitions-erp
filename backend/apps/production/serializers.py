"""Explicit API fields; writes delegate to production services."""

from decimal import Decimal

from rest_framework import serializers

from apps.core.api import BaseModelSerializer

from . import models, selectors
from .services import bom, masters, routing


class MasterSerializer(BaseModelSerializer):
    def create(self, validated_data):
        user = self.actor(validated_data)
        validated_data.pop("version", None)
        return masters.write_master(self.Meta.model, validated_data, user=user)

    def update(self, instance, validated_data):
        user = self.actor(validated_data)
        return masters.write_master(
            self.Meta.model,
            validated_data,
            instance=instance,
            version=validated_data.pop("version"),
            user=user,
        )


class ShiftSerializer(MasterSerializer):
    class Meta:
        model = models.Shift
        fields = ["code", "name", "start_time", "end_time", "break_minutes"]


class WorkCentreSerializer(MasterSerializer):
    class Meta:
        model = models.WorkCentre
        fields = ["code", "name", "description", "wip_location", "default_shift"]


class MachineSerializer(MasterSerializer):
    status_since = serializers.SerializerMethodField()

    def get_status_since(self, obj) -> str:
        return selectors.machine_status_since(obj).isoformat()

    status = serializers.CharField(
        read_only=True,
        help_text=(
            "AVAILABLE, RUNNING, IDLE, BREAKDOWN, MAINTENANCE or RETIRED. "
            "Change with POST change-status."
        ),
    )

    class Meta:
        model = models.Machine
        fields = [
            "code",
            "name",
            "work_centre",
            "machine_type",
            "make",
            "model",
            "serial_no",
            "capacity_per_hour",
            "capacity_uom",
            "status",
            "status_since",
        ]
        read_only_fields = ["status"]


class OperatorSerializer(MasterSerializer):
    class Meta:
        model = models.Operator
        fields = [
            "employee_code",
            "full_name",
            "phone",
            "user",
            "primary_work_centre",
            "shift",
            "skills",
        ]


class ReasonCodeSerializer(MasterSerializer):
    class Meta:
        model = models.ReasonCode
        fields = ["category", "code", "name", "requires_note"]


class CalendarSerializer(MasterSerializer):
    class Meta:
        model = models.WorkingCalendar
        fields = ["working_weekdays", "active_shifts"]


class HolidaySerializer(MasterSerializer):
    class Meta:
        model = models.Holiday
        fields = ["date", "name"]


class MachineStatusLogSerializer(BaseModelSerializer):
    class Meta:
        model = models.MachineStatusLog
        fields = [
            "machine",
            "from_status",
            "to_status",
            "reason",
            "note",
            "started_at",
            "ended_at",
            "user",
        ]


class MachineStatusInput(serializers.Serializer):
    version = serializers.IntegerField(min_value=1)
    to = serializers.ChoiceField(choices=models.Machine.Status.choices)
    reason_code = serializers.PrimaryKeyRelatedField(
        queryset=models.ReasonCode.objects.active(), required=False, allow_null=True
    )
    note = serializers.CharField(required=False, allow_blank=True, default="")


class DocumentSerializer(BaseModelSerializer):
    writer = None

    def create(self, validated_data):
        user = self.actor(validated_data)
        validated_data.pop("version", None)
        return self.writer(validated_data, user=user)

    def update(self, instance, validated_data):
        user = self.actor(validated_data)
        return self.writer(
            validated_data, instance=instance, version=validated_data.pop("version"), user=user
        )


class RoutingSerializer(DocumentSerializer):
    status = serializers.CharField(
        read_only=True, help_text="DRAFT, ACTIVE or ARCHIVED. Change with POST activate."
    )
    writer = staticmethod(routing.write_routing)

    class Meta:
        model = models.Routing
        fields = ["item", "revision", "status", "effective_from", "notes"]
        read_only_fields = ["revision", "status"]


class OperationSerializer(DocumentSerializer):
    writer = staticmethod(routing.write_operation)

    class Meta:
        model = models.RoutingOperation
        fields = [
            "routing",
            "sequence",
            "name",
            "work_centre",
            "default_machine",
            "setup_minutes",
            "run_minutes_per_unit",
            "is_qc_point",
            "instructions",
        ]


class BOMSerializer(DocumentSerializer):
    status = serializers.CharField(
        read_only=True, help_text="DRAFT, ACTIVE or ARCHIVED. Change with POST activate."
    )
    writer = staticmethod(bom.write_bom)

    class Meta:
        model = models.BOM
        fields = [
            "item",
            "revision",
            "status",
            "base_quantity",
            "base_uom",
            "qty_base",
            "routing",
            "effective_from",
            "notes",
        ]
        read_only_fields = ["revision", "status", "qty_base"]


class BOMLineSerializer(DocumentSerializer):
    writer = staticmethod(bom.write_line)

    class Meta:
        model = models.BOMLine
        fields = [
            "bom",
            "sequence",
            "component",
            "quantity",
            "uom",
            "qty_base",
            "scrap_pct",
            "operation_sequence",
            "notes",
        ]
        read_only_fields = ["qty_base"]


class ExplosionInput(serializers.Serializer):
    quantity = serializers.DecimalField(
        max_digits=18, decimal_places=4, min_value=Decimal("0.0001")
    )
    uom_id = serializers.IntegerField(required=False, min_value=1)
    multi_level = serializers.BooleanField(default=False)


class RequirementSerializer(serializers.Serializer):
    item_id = serializers.IntegerField()
    item_code = serializers.CharField()
    qty_base = serializers.DecimalField(max_digits=18, decimal_places=4)
    uom_id = serializers.IntegerField()
    operation_sequence = serializers.IntegerField(allow_null=True)
    level = serializers.IntegerField()
    path = serializers.ListField(child=serializers.IntegerField())


class WorkingWindowInput(serializers.Serializer):
    work_centre = serializers.PrimaryKeyRelatedField(queryset=models.WorkCentre.objects.active())
    start_dt = serializers.DateTimeField()
    end_dt = serializers.DateTimeField()


class WorkingWindowSerializer(serializers.Serializer):
    start = serializers.DateTimeField()
    end = serializers.DateTimeField()
