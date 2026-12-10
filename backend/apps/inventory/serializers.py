from rest_framework import serializers

from .models import StockImport


class ImportRowSerializer(serializers.Serializer):
    sku = serializers.CharField(max_length=40)
    location = serializers.CharField(max_length=40)
    batch = serializers.CharField(max_length=60, allow_blank=True, required=False, default="")
    qty = serializers.DecimalField(max_digits=18, decimal_places=3)
    unit_cost = serializers.IntegerField(min_value=0, allow_null=True, required=False)


class ImportRequestSerializer(serializers.Serializer):
    file_name = serializers.CharField(max_length=255)
    size = serializers.IntegerField(min_value=0)
    failed = serializers.IntegerField(min_value=0, required=False, default=0)
    error_csv = serializers.CharField(allow_blank=True, required=False, default="")
    rows = ImportRowSerializer(many=True, max_length=5000)


class StockImportSerializer(serializers.ModelSerializer):
    user = serializers.SerializerMethodField()

    class Meta:
        model = StockImport
        fields = [
            "id",
            "file_name",
            "size",
            "ok_rows",
            "failed_rows",
            "skus",
            "error_csv",
            "created_at",
            "user",
        ]

    def get_user(self, obj) -> str:
        user = obj.created_by
        return (getattr(user, "full_name", "") or user.email) if user else "System"


class StockRowSerializer(serializers.Serializer):
    """One item with its quantities. Quantities are in the base unit; money in fils."""

    id = serializers.CharField()
    sku = serializers.CharField()
    name = serializers.CharField()
    type = serializers.CharField()
    spec = serializers.CharField(allow_blank=True)
    uom = serializers.CharField()
    batch_tracked = serializers.BooleanField()
    reorder_level = serializers.FloatField(allow_null=True)
    location = serializers.CharField(allow_blank=True)
    stock = serializers.ListField(child=serializers.DictField())
    on_hand = serializers.FloatField()
    locked = serializers.FloatField()
    in_inspection = serializers.FloatField()
    available = serializers.FloatField()
    on_order = serializers.FloatField()
    status = serializers.CharField()
    unit_cost = serializers.IntegerField(allow_null=True)
    value = serializers.IntegerField(allow_null=True)
    updated_at = serializers.DateTimeField(allow_null=True)


class MovementSerializer(serializers.Serializer):
    id = serializers.CharField()
    item_id = serializers.CharField()
    sku = serializers.CharField()
    name = serializers.CharField()
    uom = serializers.CharField()
    location = serializers.CharField()
    batch = serializers.CharField(allow_blank=True)
    qty = serializers.FloatField()
    unit_cost = serializers.IntegerField(allow_null=True)
    type = serializers.CharField()
    source_type = serializers.CharField()
    source_id = serializers.CharField()
    source_line_id = serializers.CharField(allow_blank=True)
    created_at = serializers.DateTimeField()
    created_by = serializers.CharField()
    balance = serializers.FloatField(allow_null=True)


class StockDetailSerializer(StockRowSerializer):
    movements = MovementSerializer(many=True)
