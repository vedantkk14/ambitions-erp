import re
from decimal import Decimal

from django.utils import timezone
from rest_framework import serializers

from .models import Country, Currency, Location, StateCounty
from .selectors import lookup_usage

CODE_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.\-]*$")


class LookupSerializer(serializers.ModelSerializer):
    """Base for master serializers. Subclass Meta must set `model` and extend `fields`."""

    code = serializers.CharField(max_length=40)
    usage_count = serializers.SerializerMethodField()
    version = serializers.IntegerField(required=False, min_value=1)

    class Meta:
        fields = [
            "id",
            "code",
            "name",
            "description",
            "sort_order",
            "is_active",
            "is_default",
            "is_system",
            "usage_count",
            "created_at",
            "updated_at",
            "version",
        ]
        read_only_fields = ["id", "is_system", "created_at", "updated_at"]
        # Uniqueness (code, single default) is enforced by core.services with proper error codes.
        extra_kwargs = {"is_default": {"validators": []}}

    def validate_code(self, value):
        value = value.strip().upper()
        if not CODE_RE.match(value):
            raise serializers.ValidationError(
                "Use letters, digits, dash, underscore or dot; no spaces."
            )
        return value

    def validate_name(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Name is required.")
        return value

    def get_usage_count(self, obj) -> int:
        return lookup_usage(type(obj), obj.pk)["total"]


def _fields(*extra):
    return [*LookupSerializer.Meta.fields, *extra]


class CurrencySerializer(LookupSerializer):
    rate_to_aed = serializers.DecimalField(
        max_digits=18, decimal_places=6, min_value=Decimal("0.000001")
    )

    class Meta(LookupSerializer.Meta):
        model = Currency
        fields = _fields("symbol", "rate_to_aed", "rate_updated_at")
        read_only_fields = [*LookupSerializer.Meta.read_only_fields, "rate_updated_at"]

    def validate_code(self, value):
        value = super().validate_code(value)
        if not re.fullmatch(r"[A-Z]{3}", value):
            raise serializers.ValidationError("Use the 3-letter ISO code, e.g. INR.")
        return value

    def validate(self, attrs):
        rate = attrs.get("rate_to_aed")
        if rate is None:
            return attrs
        if attrs.get("code", getattr(self.instance, "code", "")) == "AED" and rate != 1:
            raise serializers.ValidationError({"rate_to_aed": ["AED is the base currency: 1."]})
        if self.instance is None or self.instance.rate_to_aed != rate:
            attrs["rate_updated_at"] = timezone.now()
        return attrs


class CountrySerializer(LookupSerializer):
    class Meta(LookupSerializer.Meta):
        model = Country
        fields = _fields("capital", "dial_code", "internet_code", "currency")


class StateCountySerializer(LookupSerializer):
    class Meta(LookupSerializer.Meta):
        model = StateCounty
        fields = _fields("country")


class LocationSerializer(LookupSerializer):
    class Meta(LookupSerializer.Meta):
        model = Location
        fields = _fields(
            "location_type",
            "warehouse_name",
            "contact_number",
            "contact_number_2",
            "email",
            "fax",
            "country",
            "state",
            "division",
            "address_line1",
            "address_line2",
            "address_line3",
            "po_box",
            "postal_code",
            "company_name",
            "location_number",
        )

    def validate(self, attrs):
        country = attrs.get("country", getattr(self.instance, "country", None))
        state = attrs.get("state", getattr(self.instance, "state", None))
        if state and (country is None or state.country_id != country.pk):
            raise serializers.ValidationError({"state": ["Choose a state of the chosen country."]})
        return attrs
