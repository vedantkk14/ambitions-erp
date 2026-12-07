from zoneinfo import ZoneInfo

from django.utils import timezone
from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView


class HealthView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []

    @extend_schema(
        operation_id="health_retrieve",
        summary="Service health and current time in Dubai",
        tags=["Health"],
        responses=inline_serializer(
            name="HealthResponse",
            fields={
                "status": serializers.ChoiceField(choices=["ok"]),
                "time": serializers.DateTimeField(),
            },
        ),
    )
    def get(self, request):
        now = timezone.localtime(timezone.now(), ZoneInfo("Asia/Dubai"))
        return Response({"status": "ok", "time": now.isoformat()})
