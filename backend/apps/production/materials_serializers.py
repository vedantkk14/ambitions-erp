"""Milestone C: material requests, job cards and execution — input/output shapes."""

from decimal import Decimal

from rest_framework import serializers

from apps.core.api import BaseModelSerializer, VersionInputSerializer
from apps.core.models import Location

from . import models


class MaterialIssueSerializer(BaseModelSerializer):
    class Meta:
        model = models.MaterialIssue
        fields = ["id", "mr_line", "qty_base", "location", "reason", "at"]
        read_only_fields = fields


class MaterialReturnSerializer(BaseModelSerializer):
    class Meta:
        model = models.MaterialReturn
        fields = ["id", "mr_line", "qty_base", "location", "reason", "at"]
        read_only_fields = fields


class MaterialRequestLineSerializer(BaseModelSerializer):
    status = serializers.CharField(read_only=True)
    available_to_issue = serializers.SerializerMethodField()
    available_to_return = serializers.SerializerMethodField()
    wip_base = serializers.SerializerMethodField()

    def get_available_to_issue(self, obj) -> str:
        return str(obj.reserved_base - obj.issued_base)

    def get_available_to_return(self, obj) -> str:
        return str(obj.issued_base - obj.consumed_base - obj.returned_base)

    def get_wip_base(self, obj) -> str:
        return str(obj.issued_base - obj.consumed_base - obj.returned_base)

    class Meta:
        model = models.MaterialRequestLine
        fields = [
            "id",
            "operation_sequence",
            "item",
            "uom",
            "required_base",
            "reserved_base",
            "issued_base",
            "returned_base",
            "consumed_base",
            "shortage_base",
            "purchase_ref",
            "status",
            "available_to_issue",
            "available_to_return",
            "wip_base",
        ]
        read_only_fields = fields


class MaterialRequestSerializer(BaseModelSerializer):
    status = serializers.CharField(read_only=True)
    lines = MaterialRequestLineSerializer(many=True, read_only=True)

    class Meta:
        model = models.MaterialRequest
        fields = ["id", "number", "work_order", "status", "lines"]
        read_only_fields = fields


class IssueInput(VersionInputSerializer):
    qty = serializers.DecimalField(max_digits=18, decimal_places=4, min_value=Decimal("0.0001"))
    location = serializers.PrimaryKeyRelatedField(
        queryset=Location.objects.filter(is_active=True),
        required=False,
        allow_null=True,
    )
    reason = serializers.CharField(required=False, allow_blank=True, default="")


class ReturnInput(VersionInputSerializer):
    qty = serializers.DecimalField(max_digits=18, decimal_places=4, min_value=Decimal("0.0001"))
    location = serializers.PrimaryKeyRelatedField(
        queryset=Location.objects.filter(is_active=True),
        required=False,
        allow_null=True,
    )
    reason = serializers.CharField(trim_whitespace=True, allow_blank=False)


class ReleaseInput(VersionInputSerializer):
    release_short = serializers.BooleanField(required=False, default=False)


class JobCardTimeLogSerializer(BaseModelSerializer):
    class Meta:
        model = models.JobCardTimeLog
        fields = ["id", "started_at", "ended_at"]
        read_only_fields = fields


class JobCardSerializer(BaseModelSerializer):
    status = serializers.CharField(read_only=True)
    time_logs = JobCardTimeLogSerializer(many=True, read_only=True)

    class Meta:
        model = models.JobCard
        fields = [
            "id",
            "number",
            "work_order",
            "operation",
            "planned_qty_base",
            "machine",
            "shift",
            "operators",
            "planned_start",
            "planned_end",
            "actual_start",
            "actual_end",
            "status",
            "hold_reason",
            "is_rework",
            "rework_of",
            "time_logs",
        ]
        read_only_fields = fields


class AssignInput(VersionInputSerializer):
    machine = serializers.PrimaryKeyRelatedField(
        queryset=models.Machine.objects.active(), required=False, allow_null=True
    )
    operators = serializers.PrimaryKeyRelatedField(
        queryset=models.Operator.objects.active(), many=True, required=False
    )
    shift = serializers.PrimaryKeyRelatedField(
        queryset=models.Shift.objects.active(), required=False, allow_null=True
    )


class PauseInput(VersionInputSerializer):
    reason_code = serializers.PrimaryKeyRelatedField(queryset=models.ReasonCode.objects.active())
    note = serializers.CharField(required=False, allow_blank=True, default="")
