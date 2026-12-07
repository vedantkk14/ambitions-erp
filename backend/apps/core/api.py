"""Permission-gated CRUD with audit attribution and version preconditions."""

from django.db import transaction
from drf_spectacular.utils import extend_schema
from rest_framework import serializers, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from .auth import HasPermission
from .services import set_active, versioned_update


class ActorSerializer(serializers.Serializer):
    id = serializers.IntegerField(read_only=True)
    full_name = serializers.CharField(read_only=True)


class VersionInputSerializer(serializers.Serializer):
    version = serializers.IntegerField(min_value=1)


class BaseModelSerializer(serializers.ModelSerializer):
    id = serializers.ReadOnlyField()
    version = serializers.IntegerField(min_value=1, required=False)
    is_active = serializers.BooleanField(read_only=True)
    created_at = serializers.DateTimeField(read_only=True)
    updated_at = serializers.DateTimeField(read_only=True)
    created_by = ActorSerializer(read_only=True)
    updated_by = ActorSerializer(read_only=True)
    audit_fields = (
        "id",
        "version",
        "is_active",
        "created_at",
        "updated_at",
        "created_by",
        "updated_by",
    )

    def __init_subclass__(cls, **kwargs):
        super().__init_subclass__(**kwargs)
        fields = getattr(getattr(cls, "Meta", None), "fields", None)
        if fields == "__all__":
            raise TypeError("BaseModelSerializer subclasses must list explicit fields.")

    def get_field_names(self, declared_fields, info):
        fields = super().get_field_names(declared_fields, info)
        return list(dict.fromkeys([*fields, *self.audit_fields]))

    def to_internal_value(self, data):
        if self.instance is not None and "version" not in data:
            raise serializers.ValidationError({"version": ["This field is required."]})
        return super().to_internal_value(data)

    def actor(self, validated_data):
        request = self.context.get("request")
        return validated_data.pop("user", getattr(request, "user", None))

    @transaction.atomic
    def create(self, validated_data):
        user = self.actor(validated_data)
        validated_data.pop("version", None)
        # Attribute the first save without a second version bump.
        model = self.Meta.model
        relations = {
            key: validated_data.pop(key)
            for key in list(validated_data)
            if model._meta.get_field(key).many_to_many
        }
        instance = model(**validated_data)
        instance.save(user=user)
        for key, value in relations.items():
            getattr(instance, key).set(value)
        return instance

    def update(self, instance, validated_data):
        user = self.actor(validated_data)
        return versioned_update(
            instance,
            instance.pk,
            expected_version=validated_data.pop("version"),
            changes=validated_data,
            user=user,
        )


class BaseModelViewSet(viewsets.ModelViewSet):
    permission_classes = [IsAuthenticated, HasPermission]

    def get_queryset(self):
        queryset = super().get_queryset()
        if self.action != "list":
            return queryset
        value = self.request.query_params.get("is_active", "true")
        if value not in {"true", "false", "all"}:
            raise serializers.ValidationError({"is_active": "Use true, false or all."})
        return queryset if value == "all" else queryset.filter(is_active=value == "true")

    def perform_create(self, serializer):
        serializer.save(user=self.request.user)

    def perform_update(self, serializer):
        serializer.save(user=self.request.user)

    def change_active(self, request, active, data):
        version = VersionInputSerializer(data=data)
        version.is_valid(raise_exception=True)
        instance = set_active(
            self.get_object(),
            active,
            expected_version=version.validated_data["version"],
            user=request.user,
        )
        return Response(self.get_serializer(instance).data)

    def destroy(self, request, *args, **kwargs):
        return self.change_active(request, False, request.query_params)

    @extend_schema(request=VersionInputSerializer)
    @action(detail=True, methods=["post"])
    def deactivate(self, request, *args, **kwargs):
        return self.change_active(request, False, request.data)

    @extend_schema(request=VersionInputSerializer)
    @action(detail=True, methods=["post"])
    def activate(self, request, *args, **kwargs):
        return self.change_active(request, True, request.data)
