"""One viewset factory for every master. Business rules live in `core.services`."""

from django.shortcuts import get_object_or_404
from drf_spectacular.utils import (
    OpenApiParameter,
    extend_schema,
    extend_schema_view,
    inline_serializer,
)
from rest_framework import mixins, serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from . import selectors, services
from .auth import HasPermission, get_current_user
from .exceptions import DomainError


def _bool(value):
    if value is None or value == "":
        return None
    return str(value).lower() in {"1", "true", "yes"}


def _version(request):
    raw = request.data.get("version") if hasattr(request.data, "get") else None
    if raw in (None, ""):
        raw = request.query_params.get("version")
    if raw in (None, ""):
        return None
    try:
        return int(raw)
    except (TypeError, ValueError):
        raise DomainError(
            "version must be an integer.",
            code="validation_error",
            details={"version": ["Must be an integer."]},
            status_code=400,
        ) from None


_IdList = inline_serializer(
    "ReorderRequest", {"ids": serializers.ListField(child=serializers.IntegerField())}
)
_Usage = inline_serializer(
    "LookupUsage",
    {
        "total": serializers.IntegerField(),
        "used_in": serializers.ListField(child=serializers.DictField()),
    },
)


def make_lookup_viewset(model, serializer):
    """Build a paginated CRUD viewset plus activate/deactivate/set-default/reorder/usage."""

    code = f"{model._meta.app_label}.{model._meta.model_name}"

    class LookupViewSet(
        mixins.ListModelMixin,
        mixins.RetrieveModelMixin,
        mixins.CreateModelMixin,
        mixins.UpdateModelMixin,
        mixins.DestroyModelMixin,
        viewsets.GenericViewSet,
    ):
        queryset = model._default_manager.all()
        serializer_class = serializer
        filter_backends: list = []
        permission_classes = [IsAuthenticated, HasPermission]
        permission_map = {
            **dict.fromkeys(["list", "retrieve", "usage", "convert"], f"{code}.view"),
            "create": f"{code}.add",
            **dict.fromkeys(
                ["update", "partial_update", "activate", "deactivate", "set_default", "reorder"],
                f"{code}.change",
            ),
            "destroy": f"{code}.delete",
        }

        def get_queryset(self):
            if self.action == "list":
                return selectors.list_lookups(
                    model,
                    search=self.request.query_params.get("search"),
                    is_active=_bool(self.request.query_params.get("is_active")),
                )
            return model._default_manager.all()

        def _save(self, ser, creating, instance=None):
            ser.is_valid(raise_exception=True)
            data = dict(ser.validated_data)
            data.pop("version", None)
            if creating:
                return services.create_lookup(model, data, user=get_current_user(self.request))
            return services.update_lookup(
                instance,
                data,
                version=ser.validated_data.get("version"),
                user=get_current_user(self.request),
            )

        def create(self, request, *args, **kwargs):
            obj = self._save(self.get_serializer(data=request.data), True)
            return Response(self.get_serializer(obj).data, status=status.HTTP_201_CREATED)

        def update(self, request, *args, **kwargs):
            instance = self.get_object()
            partial = kwargs.pop("partial", False)
            ser = self.get_serializer(instance, data=request.data, partial=partial)
            if request.data.get("version") in (None, ""):
                raise DomainError(
                    "version is required.",
                    code="validation_error",
                    details={"version": ["This field is required."]},
                    status_code=400,
                )
            obj = self._save(ser, False, instance)
            return Response(self.get_serializer(obj).data)

        def destroy(self, request, *args, **kwargs):
            services.delete_lookup(
                self.get_object(),
                version=_version(request),
                user=get_current_user(request),
            )
            return Response(status=status.HTTP_204_NO_CONTENT)

        @extend_schema(tags=["Masters"], request=None, responses=serializer)
        @action(detail=True, methods=["post"])
        def activate(self, request, pk=None):
            obj = services.set_lookup_active(
                self.get_object(), True, version=_version(request), user=get_current_user(request)
            )
            return Response(self.get_serializer(obj).data)

        @extend_schema(tags=["Masters"], request=None, responses=serializer)
        @action(detail=True, methods=["post"])
        def deactivate(self, request, pk=None):
            obj = services.set_lookup_active(
                self.get_object(), False, version=_version(request), user=get_current_user(request)
            )
            return Response(self.get_serializer(obj).data)

        @extend_schema(tags=["Masters"], request=None, responses=serializer)
        @action(detail=True, methods=["post"], url_path="set-default")
        def set_default(self, request, pk=None):
            obj = services.set_default(
                self.get_object(), version=_version(request), user=get_current_user(request)
            )
            return Response(self.get_serializer(obj).data)

        @extend_schema(tags=["Masters"], request=_IdList, responses=serializer(many=True))
        @action(detail=False, methods=["post"])
        def reorder(self, request):
            ids = request.data.get("ids")
            if not isinstance(ids, list) or not all(isinstance(i, int) for i in ids):
                raise DomainError(
                    "ids must be a list of integers.",
                    code="validation_error",
                    details={"ids": ["Expected a list of integers."]},
                    status_code=400,
                )
            rows = services.reorder(model, ids, user=get_current_user(request))
            return Response(self.get_serializer(rows, many=True).data)

        @extend_schema(tags=["Masters"], responses=_Usage)
        @action(detail=True, methods=["get"])
        def usage(self, request, pk=None):
            return Response(selectors.lookup_usage(model, get_object_or_404(model, pk=pk).pk))

    LookupViewSet.__name__ = f"{model.__name__}ViewSet"
    LookupViewSet.__qualname__ = LookupViewSet.__name__
    extend_schema_view(
        list=extend_schema(
            tags=["Masters"],
            parameters=[
                OpenApiParameter("search", str, description="Matches code or name"),
                OpenApiParameter("is_active", bool),
            ],
        ),
        retrieve=extend_schema(tags=["Masters"]),
        create=extend_schema(tags=["Masters"]),
        update=extend_schema(tags=["Masters"]),
        partial_update=extend_schema(tags=["Masters"]),
        destroy=extend_schema(tags=["Masters"]),
    )(LookupViewSet)
    return LookupViewSet
