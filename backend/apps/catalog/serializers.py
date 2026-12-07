from decimal import Decimal

from rest_framework import serializers

from apps.core.serializers import LookupSerializer

from .models import (
    Item,
    ItemType,
    MaterialType,
    StorageCondition,
    UnitOfMeasure,
    UomConversion,
)


def _meta(model, *extra):
    return type(
        "Meta",
        (LookupSerializer.Meta,),
        {"model": model, "fields": [*LookupSerializer.Meta.fields, *extra]},
    )


class ItemTypeSerializer(LookupSerializer):
    Meta = _meta(ItemType, "is_stocked", "can_purchase", "can_sell", "can_produce")


class MaterialTypeSerializer(LookupSerializer):
    Meta = _meta(MaterialType)


class StorageConditionSerializer(LookupSerializer):
    Meta = _meta(StorageCondition, "handling_notes")


class UnitOfMeasureSerializer(LookupSerializer):
    Meta = _meta(UnitOfMeasure, "symbol", "category", "decimals")


class UomConversionSerializer(serializers.ModelSerializer):
    from_code = serializers.CharField(source="from_uom.code", read_only=True)
    to_code = serializers.CharField(source="to_uom.code", read_only=True)
    version = serializers.IntegerField(required=False, min_value=1)

    class Meta:
        model = UomConversion
        fields = [
            "id",
            "from_uom",
            "to_uom",
            "from_code",
            "to_code",
            "factor",
            "created_at",
            "updated_at",
            "version",
        ]
        read_only_fields = ["id", "created_at", "updated_at"]

    def validate(self, attrs):
        a = attrs.get("from_uom") or getattr(self.instance, "from_uom", None)
        b = attrs.get("to_uom") or getattr(self.instance, "to_uom", None)
        if a and b:
            if a.pk == b.pk:
                raise serializers.ValidationError({"to_uom": ["Pick two different units."]})
            if a.category != b.category:
                raise serializers.ValidationError(
                    {"to_uom": ["Units must be in the same category."]}
                )
        return attrs


class ItemSerializer(serializers.ModelSerializer):
    code = serializers.CharField(max_length=40)
    unit_price = serializers.DecimalField(max_digits=18, decimal_places=2, min_value=Decimal("0"))
    unit_cost = serializers.DecimalField(max_digits=18, decimal_places=2, min_value=Decimal("0"))
    version = serializers.IntegerField(required=False, min_value=1)

    class Meta:
        model = Item
        fields = [
            "id",
            "ref",
            "code",
            "name",
            "specification",
            "item_type",
            "material_type",
            "base_uom",
            "sales_uom",
            "storage_condition",
            "unit_price",
            "unit_cost",
            "is_active",
            "version",
        ]
        read_only_fields = ["id", "ref", "is_active"]
