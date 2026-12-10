"""File endpoints under /api/v1/purchase/documents/. Files are only ever served here."""

from django.http import FileResponse
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core.auth import get_current_user
from apps.core.exceptions import DomainError

from . import document_services as docs
from .models import Document

TAGS = ["Documents"]

_FIELDS = {
    "id": serializers.IntegerField(),
    "doc_type": serializers.CharField(),
    "name": serializers.CharField(),
    "content_type": serializers.CharField(),
    "size": serializers.IntegerField(),
    "supplier_id": serializers.IntegerField(allow_null=True),
    "supplier": serializers.CharField(),
    "uploaded_by": serializers.CharField(),
    "uploaded_at": serializers.DateTimeField(),
    "can_delete": serializers.BooleanField(),
}
DocumentSerializer = inline_serializer("PurchaseDocument", _FIELDS)
DocumentListSerializer = inline_serializer("PurchaseDocumentRow", _FIELDS, many=True)
UploadSerializer = inline_serializer(
    "PurchaseDocumentUpload",
    {
        "owner_type": serializers.ChoiceField(choices=Document.Owner.choices),
        "owner_id": serializers.CharField(max_length=30),
        "file": serializers.FileField(),
    },
)


class DocumentListView(APIView):
    """Access follows the document the files belong to (RFQ or purchase order permissions)."""

    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser]

    @extend_schema(
        tags=TAGS,
        parameters=[OpenApiParameter("owner_type", str), OpenApiParameter("owner_id", str)],
        responses=DocumentListSerializer,
    )
    def get(self, request):
        owner_type = request.query_params.get("owner_type", "")
        owner_id = request.query_params.get("owner_id", "")
        return Response(docs.documents_for(owner_type, owner_id, user=get_current_user(request)))

    @extend_schema(
        tags=TAGS, request={"multipart/form-data": UploadSerializer}, responses=DocumentSerializer
    )
    def post(self, request):
        files = request.FILES.getlist("file")
        if len(files) != 1:
            raise DomainError("Send one file.", code="attachment_required", status_code=400)
        upload = files[0]
        if upload.size > docs.MAX_BYTES:
            raise DomainError(
                f"{upload.name} is larger than 10 MB.", code="attachment_too_large", status_code=400
            )
        user = get_current_user(request)
        owner_type = request.data.get("owner_type", "")
        owner_id = request.data.get("owner_id", "")
        document = docs.upload_other(owner_type, owner_id, upload.name, upload.read(), user=user)
        rows = docs.documents_for(owner_type, owner_id, user=user)
        return Response(next(r for r in rows if r["id"] == document.pk), status=201)


class DocumentView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(tags=TAGS, responses={204: None})
    def delete(self, request, pk):
        docs.delete_document(pk, user=get_current_user(request))
        return Response(status=204)


class DocumentDownloadView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(
        tags=TAGS,
        parameters=[OpenApiParameter("inline", bool, description="Show in the browser")],
        responses={(200, "application/octet-stream"): OpenApiTypes.BINARY},
    )
    def get(self, request, pk):
        document = docs.open_document(pk, user=get_current_user(request))
        response = FileResponse(
            document.file.open("rb"),
            as_attachment=request.query_params.get("inline") != "1",
            filename=document.original_name,
            content_type=document.content_type or "application/octet-stream",
        )
        response["X-Content-Type-Options"] = "nosniff"
        response["Cache-Control"] = "private, no-store"
        return response
