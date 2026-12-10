"""Input rules for purchase orders."""

from rest_framework import serializers

from .models import PurchaseOrderLine


class LineEditSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    qty = serializers.DecimalField(max_digits=18, decimal_places=3, required=False)
    unit_price = serializers.IntegerField(min_value=0, required=False)
    discount_pct = serializers.DecimalField(max_digits=5, decimal_places=2, required=False)
    vat_code = serializers.CharField(max_length=16, required=False)
    expected_delivery = serializers.DateField(required=False, allow_null=True)
    over_reason = serializers.CharField(max_length=255, required=False, allow_blank=True)

    def validate_vat_code(self, value):
        if value not in PurchaseOrderLine.Vat.values:
            raise serializers.ValidationError("Choose VAT 5%, zero rated or reverse charge.")
        return value


class POEditSerializer(serializers.Serializer):
    version = serializers.IntegerField()
    payment_terms = serializers.CharField(max_length=40, required=False, allow_blank=True)
    delivery_terms = serializers.CharField(max_length=80, required=False, allow_blank=True)
    delivery_location = serializers.CharField(max_length=20, required=False, allow_blank=True)
    expected_delivery = serializers.DateField(required=False, allow_null=True)
    notes = serializers.CharField(required=False, allow_blank=True)
    other_charges = serializers.IntegerField(min_value=0, required=False)
    lines = LineEditSerializer(many=True, required=False)


class AmendSerializer(POEditSerializer):
    reason = serializers.CharField(max_length=500)


class POVersionSerializer(serializers.Serializer):
    version = serializers.IntegerField()


class ReasonSerializer(POVersionSerializer):
    reason = serializers.CharField(max_length=500, allow_blank=True, default="")


class DirectSerializer(serializers.Serializer):
    pr_line_ids = serializers.ListField(child=serializers.IntegerField(), min_length=1)
    supplier = serializers.CharField(max_length=20)
    reason = serializers.CharField(max_length=500, allow_blank=True, default="")
