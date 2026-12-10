from rest_framework import serializers

from .models import PurchaseRequisition, PurchaseRequisitionLine


class LineInputSerializer(serializers.Serializer):
    id = serializers.IntegerField(required=False, allow_null=True)
    item_ref = serializers.CharField()
    qty = serializers.DecimalField(max_digits=18, decimal_places=3)
    uom = serializers.CharField(required=False)
    required_by = serializers.DateField(required=False, allow_null=True)
    est_rate = serializers.IntegerField(required=False, allow_null=True, min_value=0)
    source = serializers.ChoiceField(choices=["LOW_STOCK", "MANUAL"], required=False)
    notes = serializers.CharField(required=False, allow_blank=True, max_length=255)


class HeaderSerializer(serializers.Serializer):
    department = serializers.CharField(required=False, allow_blank=True, max_length=80)
    purpose = serializers.CharField(required=False, allow_blank=True)
    priority = serializers.ChoiceField(choices=PurchaseRequisition.Priority.values, required=False)


class CreateSerializer(HeaderSerializer):
    lines = LineInputSerializer(many=True)


class FromShortagesSerializer(HeaderSerializer):
    shortage_ids = serializers.ListField(
        child=serializers.IntegerField(), min_length=1, max_length=200
    )


class UpdateSerializer(HeaderSerializer):
    version = serializers.IntegerField(min_value=1)
    lines = LineInputSerializer(many=True, required=False)


class VersionSerializer(serializers.Serializer):
    version = serializers.IntegerField(min_value=1)


class RejectSerializer(VersionSerializer):
    reason = serializers.CharField(max_length=500)


class LockInsteadSerializer(VersionSerializer):
    line_id = serializers.IntegerField()


class SourceLinkSerializer(serializers.Serializer):
    shortage_id = serializers.CharField()
    source_id = serializers.CharField()
    qty = serializers.FloatField()


class LineSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    item_ref = serializers.CharField()
    sku = serializers.CharField()
    name = serializers.CharField()
    qty = serializers.FloatField()
    uom = serializers.CharField()
    required_by = serializers.DateField(allow_null=True)
    est_rate = serializers.IntegerField(allow_null=True)
    est_amount = serializers.IntegerField(allow_null=True)
    suggested_supplier = serializers.CharField(allow_blank=True)
    source = serializers.ChoiceField(choices=PurchaseRequisitionLine.Source.choices)
    shortage_qty = serializers.FloatField()
    shortages = SourceLinkSerializer(many=True)
    qty_ordered = serializers.FloatField()
    rfq_number = serializers.CharField(allow_blank=True)
    notes = serializers.CharField(allow_blank=True)


class RequisitionRowSerializer(serializers.Serializer):
    number = serializers.CharField()
    status = serializers.CharField(help_text=", ".join(PurchaseRequisition.Status.values))
    priority = serializers.CharField()
    department = serializers.CharField(allow_blank=True)
    purpose = serializers.CharField(allow_blank=True)
    requested_by = serializers.CharField()
    required_by = serializers.DateField(allow_null=True)
    est_total = serializers.IntegerField()
    line_count = serializers.IntegerField()
    items = serializers.ListField(child=serializers.CharField())
    created_at = serializers.DateTimeField()
    version = serializers.IntegerField()


class EventSerializer(serializers.Serializer):
    id = serializers.CharField()
    action = serializers.CharField()
    note = serializers.CharField(allow_blank=True)
    by = serializers.CharField()
    at = serializers.DateTimeField()


class RequisitionSerializer(RequisitionRowSerializer):
    lines = LineSerializer(many=True)
    events = EventSerializer(many=True)
    reject_reason = serializers.CharField(allow_blank=True)
    submitted_by = serializers.CharField(allow_blank=True)
    submitted_at = serializers.DateTimeField(allow_null=True)
    approved_by = serializers.CharField(allow_blank=True)
    approved_at = serializers.DateTimeField(allow_null=True)
    actions = serializers.ListField(child=serializers.CharField())
    approval_block = serializers.CharField(allow_blank=True)


class OverviewSerializer(serializers.Serializer):
    status_counts = serializers.DictField(child=serializers.IntegerField())
    est_value = serializers.IntegerField()
    requesters = serializers.ListField(child=serializers.CharField())


class StockItemSerializer(serializers.Serializer):
    item_ref = serializers.CharField()
    sku = serializers.CharField()
    name = serializers.CharField()
    uom = serializers.CharField()
    on_hand = serializers.FloatField()
    locked = serializers.FloatField()
    available = serializers.FloatField()


class LowStockSerializer(serializers.Serializer):
    item_ref = serializers.CharField()
    sku = serializers.CharField()
    name = serializers.CharField()
    uom = serializers.CharField()
    available = serializers.FloatField()
    on_order = serializers.FloatField()
    reorder_level = serializers.FloatField()
    max_level = serializers.FloatField(allow_null=True)
    qty = serializers.FloatField()


class ProposedLineSerializer(serializers.Serializer):
    item_ref = serializers.CharField()
    sku = serializers.CharField()
    name = serializers.CharField()
    uom = serializers.CharField()
    qty = serializers.FloatField()
    required_by = serializers.DateField(allow_null=True)
    sources = serializers.ListField(child=serializers.CharField())


class RequestSourceSerializer(serializers.Serializer):
    source_type = serializers.CharField()
    source_id = serializers.CharField()
    source_line_id = serializers.CharField(allow_blank=True)
    qty = serializers.FloatField()


class DraftLineSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    number = serializers.CharField()
    status = serializers.CharField()
    version = serializers.IntegerField()
    item_ref = serializers.CharField()
    sku = serializers.CharField()
    name = serializers.CharField()
    qty = serializers.FloatField()
    uom = serializers.CharField()
    required_by = serializers.DateField(allow_null=True)
    sources = RequestSourceSerializer(many=True)


class MergeSerializer(serializers.Serializer):
    line_ids = serializers.ListField(child=serializers.IntegerField(), min_length=2, max_length=50)


class RecheckSerializer(serializers.Serializer):
    line_id = serializers.IntegerField()
    item_ref = serializers.CharField()
    sku = serializers.CharField()
    uom = serializers.CharField()
    qty = serializers.FloatField()
    shortage = serializers.FloatField()
    available = serializers.FloatField()
    lockable = serializers.FloatField()
