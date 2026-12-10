"""Milestone D: output/rejection, QC and completion — input/output shapes."""

from decimal import Decimal

from rest_framework import serializers

from apps.core.api import BaseModelSerializer, VersionInputSerializer
from apps.core.models import Location

from . import models

NON_NEGATIVE = Decimal("0")


class ProductionOutputSerializer(BaseModelSerializer):
    class Meta:
        model = models.ProductionOutput
        fields = [
            "id",
            "job_card",
            "shift",
            "good_base",
            "rejected_base",
            "scrap_base",
            "rejected_disposed_base",
            "rejected_reason",
            "scrap_reason",
            "note",
            "is_correction",
            "corrects",
            "at",
        ]
        read_only_fields = fields


class OutputInput(VersionInputSerializer):
    good = serializers.DecimalField(
        max_digits=18, decimal_places=4, min_value=NON_NEGATIVE, required=False, default=0
    )
    rejected = serializers.DecimalField(
        max_digits=18, decimal_places=4, min_value=NON_NEGATIVE, required=False, default=0
    )
    scrap = serializers.DecimalField(
        max_digits=18, decimal_places=4, min_value=NON_NEGATIVE, required=False, default=0
    )
    shift = serializers.PrimaryKeyRelatedField(
        queryset=models.Shift.objects.active(), required=False, allow_null=True
    )
    rejected_reason = serializers.PrimaryKeyRelatedField(
        queryset=models.ReasonCode.objects.active(), required=False, allow_null=True
    )
    scrap_reason = serializers.PrimaryKeyRelatedField(
        queryset=models.ReasonCode.objects.active(), required=False, allow_null=True
    )
    note = serializers.CharField(required=False, allow_blank=True, default="")


class DisposeInput(VersionInputSerializer):
    qty = serializers.DecimalField(max_digits=18, decimal_places=4, min_value=Decimal("0.0001"))
    action = serializers.ChoiceField(choices=["REWORK", "SCRAP"])
    reason = serializers.CharField(trim_whitespace=True, allow_blank=False)
    rework_operation = serializers.PrimaryKeyRelatedField(
        queryset=models.WorkOrderOperation.objects.active(), required=False, allow_null=True
    )
    location = serializers.PrimaryKeyRelatedField(
        queryset=Location.objects.filter(is_active=True), required=False, allow_null=True
    )


class CorrectInput(VersionInputSerializer):
    reason = serializers.CharField(trim_whitespace=True, allow_blank=False)


class QCChecklistParameterSerializer(BaseModelSerializer):
    class Meta:
        model = models.QCChecklistParameter
        fields = [
            "id",
            "item_type",
            "material_type",
            "parameter",
            "method",
            "min_value",
            "max_value",
            "unit",
            "mandatory",
            "sequence",
        ]
        read_only_fields = fields


class QCResultSerializer(BaseModelSerializer):
    parameter_detail = QCChecklistParameterSerializer(source="parameter", read_only=True)

    class Meta:
        model = models.QCResult
        fields = ["id", "inspection", "parameter", "parameter_detail", "value", "passed"]
        read_only_fields = fields


class QCInspectionSerializer(BaseModelSerializer):
    status = serializers.CharField(read_only=True)
    results = QCResultSerializer(many=True, read_only=True)

    class Meta:
        model = models.QCInspection
        fields = [
            "id",
            "number",
            "work_order",
            "qty_base",
            "accepted_base",
            "rework_base",
            "scrap_base",
            "status",
            "inspector",
            "override_reason",
            "at",
            "results",
        ]
        read_only_fields = fields


class CreateQCInspectionInput(VersionInputSerializer):
    qty = serializers.DecimalField(max_digits=18, decimal_places=4, min_value=Decimal("0.0001"))


class QCResultInput(serializers.Serializer):
    result_id = serializers.IntegerField()
    value = serializers.CharField(required=False, allow_blank=True, default="")
    passed = serializers.BooleanField()


class CompleteQCInspectionInput(VersionInputSerializer):
    results = QCResultInput(many=True, required=False, default=list)
    accepted = serializers.DecimalField(
        max_digits=18, decimal_places=4, min_value=NON_NEGATIVE, required=False, default=0
    )
    rework = serializers.DecimalField(
        max_digits=18, decimal_places=4, min_value=NON_NEGATIVE, required=False, default=0
    )
    scrap = serializers.DecimalField(
        max_digits=18, decimal_places=4, min_value=NON_NEGATIVE, required=False, default=0
    )
    rework_operation = serializers.PrimaryKeyRelatedField(
        queryset=models.WorkOrderOperation.objects.active(), required=False, allow_null=True
    )
    scrap_reason = serializers.PrimaryKeyRelatedField(
        queryset=models.ReasonCode.objects.active(), required=False, allow_null=True
    )
    override_reason = serializers.CharField(required=False, allow_blank=True, default="")
    location = serializers.PrimaryKeyRelatedField(
        queryset=Location.objects.filter(is_active=True), required=False, allow_null=True
    )


class ShortCloseInput(VersionInputSerializer):
    reason = serializers.CharField(trim_whitespace=True, allow_blank=False)


class CloseWorkOrderInput(VersionInputSerializer):
    return_location = serializers.PrimaryKeyRelatedField(
        queryset=Location.objects.filter(is_active=True), required=False, allow_null=True
    )


class WorkOrderCostSerializer(serializers.Serializer):
    material_cost = serializers.DecimalField(max_digits=18, decimal_places=2)
    labour_cost = serializers.DecimalField(max_digits=18, decimal_places=2)
    total_cost = serializers.DecimalField(max_digits=18, decimal_places=2)


class DashboardQuerySerializer(serializers.Serializer):
    date_from = serializers.DateField(required=False, allow_null=True, default=None)
    date_to = serializers.DateField(required=False, allow_null=True, default=None)
    shift = serializers.PrimaryKeyRelatedField(
        queryset=models.Shift.objects.active(), required=False, allow_null=True, default=None
    )
    work_centre = serializers.PrimaryKeyRelatedField(
        queryset=models.WorkCentre.objects.active(), required=False, allow_null=True, default=None
    )


class MachineBoardRowSerializer(serializers.Serializer):
    machine_id = serializers.IntegerField()
    code = serializers.CharField()
    name = serializers.CharField()
    work_centre_name = serializers.CharField()
    status = serializers.CharField()
    current_job_card = serializers.CharField(allow_null=True)
    current_operators = serializers.ListField(child=serializers.CharField())
    status_since = serializers.DateTimeField(allow_null=True)
    status_reason = serializers.CharField(allow_null=True)


class RiskWorkOrderSerializer(serializers.Serializer):
    work_order_id = serializers.IntegerField()
    number = serializers.CharField()
    status = serializers.CharField()
    reasons = serializers.ListField(child=serializers.CharField())
    item_code = serializers.CharField()
    item_name = serializers.CharField()
    qty_base = serializers.DecimalField(max_digits=18, decimal_places=4)
    qty_accepted_base = serializers.DecimalField(max_digits=18, decimal_places=4)
    uom_code = serializers.CharField()
    uom_decimals = serializers.IntegerField()
    required_by = serializers.DateField()


class LossRowSerializer(serializers.Serializer):
    reason = serializers.CharField()
    category = serializers.CharField()
    qty_base = serializers.DecimalField(max_digits=18, decimal_places=4)


class DowntimeRowSerializer(serializers.Serializer):
    reason = serializers.CharField()
    minutes = serializers.DecimalField(max_digits=18, decimal_places=1)


class OutputPerDaySerializer(serializers.Serializer):
    date = serializers.DateField()
    good_base = serializers.DecimalField(max_digits=18, decimal_places=4)
    rejected_base = serializers.DecimalField(max_digits=18, decimal_places=4)
    scrap_base = serializers.DecimalField(max_digits=18, decimal_places=4)


class OutputSeriesBucketSerializer(serializers.Serializer):
    bucket_start = serializers.DateTimeField()
    good_base = serializers.DecimalField(max_digits=18, decimal_places=4)
    rejected_base = serializers.DecimalField(max_digits=18, decimal_places=4)
    scrap_base = serializers.DecimalField(max_digits=18, decimal_places=4)


class DashboardSerializer(serializers.Serializer):
    planned_base = serializers.DecimalField(max_digits=18, decimal_places=4)
    good_base = serializers.DecimalField(max_digits=18, decimal_places=4)
    rejected_base = serializers.DecimalField(max_digits=18, decimal_places=4)
    scrap_base = serializers.DecimalField(max_digits=18, decimal_places=4)
    accepted_base = serializers.DecimalField(max_digits=18, decimal_places=4)
    rejection_pct = serializers.DecimalField(max_digits=7, decimal_places=2)
    scrap_pct = serializers.DecimalField(max_digits=7, decimal_places=2)
    on_time_pct = serializers.DecimalField(max_digits=7, decimal_places=2)
    availability_pct = serializers.DecimalField(max_digits=7, decimal_places=2)
    performance_pct = serializers.DecimalField(max_digits=7, decimal_places=2)
    quality_pct = serializers.DecimalField(max_digits=7, decimal_places=2)
    oee_pct = serializers.DecimalField(max_digits=7, decimal_places=2)
    machines = MachineBoardRowSerializer(many=True)
    at_risk_work_orders = RiskWorkOrderSerializer(many=True)
    losses = LossRowSerializer(many=True)
    downtime = DowntimeRowSerializer(many=True)
    downtime_total_minutes = serializers.DecimalField(max_digits=18, decimal_places=1)
    output_per_day = OutputPerDaySerializer(many=True)
    granularity = serializers.ChoiceField(choices=["hour", "day"])
    output_series = OutputSeriesBucketSerializer(many=True)
