import re

from rest_framework import serializers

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
