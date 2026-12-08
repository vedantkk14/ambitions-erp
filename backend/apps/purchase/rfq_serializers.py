import base64
import binascii

from rest_framework import serializers


class FileSerializer(serializers.Serializer):
    """A file inside JSON: `content` is base64."""

    name = serializers.CharField(max_length=200)
    content = serializers.CharField(max_length=7_200_000)

    def validate_content(self, value):
        try:
            return base64.b64decode(value, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise serializers.ValidationError("The file could not be read.") from exc


class CreateRFQSerializer(serializers.Serializer):
    pr_line_ids = serializers.ListField(
        child=serializers.IntegerField(), min_length=1, max_length=200
    )
    title = serializers.CharField(required=False, allow_blank=True, max_length=160)
    reply_by = serializers.DateField(required=False)
    delivery_location = serializers.CharField(required=False, allow_blank=True)
    terms = serializers.CharField(required=False, allow_blank=True)


class RFQVersionSerializer(serializers.Serializer):
    version = serializers.IntegerField(min_value=1)


class SendSerializer(RFQVersionSerializer):
    supplier_ids = serializers.ListField(
        child=serializers.IntegerField(), min_length=1, max_length=50
    )


class QuoteHeaderSerializer(serializers.Serializer):
    quote_ref = serializers.CharField(required=False, allow_blank=True, max_length=60)
    quote_date = serializers.DateField(required=False, allow_null=True)
    valid_until = serializers.DateField(required=False, allow_null=True)
    currency = serializers.CharField(required=False, allow_blank=True, max_length=3)
    payment_terms = serializers.CharField(required=False, allow_blank=True, max_length=40)
    delivery_terms = serializers.CharField(required=False, allow_blank=True, max_length=80)


class QuoteLineSerializer(serializers.Serializer):
    rfq_line = serializers.IntegerField()
    can_supply = serializers.BooleanField(default=True)
    unit_price = serializers.IntegerField(required=False, allow_null=True, min_value=0)
    quoted_uom = serializers.CharField(required=False, allow_blank=True, max_length=16)
    conversion = serializers.DecimalField(
        max_digits=18, decimal_places=6, required=False, allow_null=True
    )
    lead_time_days = serializers.IntegerField(
        required=False, allow_null=True, min_value=0, max_value=3650
    )
    remarks = serializers.CharField(required=False, allow_blank=True, max_length=255)


class QuoteSerializer(RFQVersionSerializer):
    header = QuoteHeaderSerializer()
    lines = QuoteLineSerializer(many=True)
    attachment = FileSerializer(required=False, allow_null=True)


class ImportSerializer(RFQVersionSerializer):
    file = FileSerializer()


class SelectionSerializer(serializers.Serializer):
    rfq_line = serializers.IntegerField()
    rfq_supplier = serializers.IntegerField()
    qty = serializers.DecimalField(max_digits=18, decimal_places=3)
    reason = serializers.CharField(required=False, allow_blank=True, max_length=500)


class SelectSerializer(RFQVersionSerializer):
    selections = SelectionSerializer(many=True)


class SelectRecommendedSerializer(RFQVersionSerializer):
    reason = serializers.CharField(required=False, allow_blank=True, max_length=500)


class RFQRowSerializer(serializers.Serializer):
    number = serializers.CharField()
    title = serializers.CharField()
    status = serializers.CharField()
    reply_by = serializers.DateField()
    overdue = serializers.BooleanField()
    items = serializers.ListField(child=serializers.CharField())
    suppliers = serializers.ListField(child=serializers.CharField())
    replied = serializers.IntegerField()
    created_by = serializers.CharField()
    created_at = serializers.DateTimeField()
    version = serializers.IntegerField()


class RFQDetailSerializer(RFQRowSerializer):
    terms = serializers.CharField(allow_blank=True)
    delivery_location = serializers.CharField(allow_blank=True)
    lines = serializers.ListField(child=serializers.DictField())
    entries = serializers.ListField(child=serializers.DictField())
    events = serializers.ListField(child=serializers.DictField())
    selected = serializers.ListField(child=serializers.DictField())
    actions = serializers.ListField(child=serializers.CharField())
    warnings = serializers.ListField(child=serializers.CharField())


class RFQOverviewSerializer(serializers.Serializer):
    status_counts = serializers.DictField(child=serializers.IntegerField())
    awaiting = serializers.IntegerField()
    ready = serializers.IntegerField()
    overdue = serializers.IntegerField()
    suppliers = serializers.ListField(child=serializers.CharField())


class CompareSerializer(serializers.Serializer):
    suppliers = serializers.ListField(child=serializers.DictField())
    lines = serializers.ListField(child=serializers.DictField())


class SupplierOptionSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    code = serializers.CharField()
    name = serializers.CharField()
    country = serializers.CharField(allow_blank=True)
    email = serializers.CharField(allow_blank=True)
    currency = serializers.CharField()
    lead_time_days = serializers.IntegerField()
    status = serializers.CharField()
    on_hold = serializers.BooleanField()
    preferred = serializers.BooleanField()
    items = serializers.ListField(child=serializers.CharField())


class OpenLineSerializer(serializers.Serializer):
    line_id = serializers.IntegerField()
    pr_number = serializers.CharField()
    item_ref = serializers.CharField()
    sku = serializers.CharField()
    name = serializers.CharField()
    qty = serializers.FloatField()
    uom = serializers.CharField()
    required_by = serializers.DateField(allow_null=True)
    priority = serializers.CharField()


class DownloadSerializer(serializers.Serializer):
    name = serializers.CharField()
    content_type = serializers.CharField()
    content = serializers.CharField(help_text="base64")
