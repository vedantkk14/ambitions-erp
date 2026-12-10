"""Client enquiry endpoints. Field names are camelCase to match the web client's types."""

from datetime import timedelta

from django.db.models import Count, F, Q
from django.utils import timezone
from drf_spectacular.utils import OpenApiParameter, extend_schema, inline_serializer
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.accounts.selectors import identity_name, salespeople
from apps.core.auth import HasPermission
from apps.core.models import Country

from . import enquiry_dashboard
from . import enquiry_rules as rules
from . import enquiry_services as services
from .actor import get_actor
from .models import Enquiry, EnquirySource, EnquiryStatus, Quotation
from .quotation_api import customer_document

PAGE_SIZE = 20
EXPORT_LIMIT = 5000
SORTS = {
    "-created": ["-created_at", "-id"],
    "created": ["created_at", "id"],
    "followUp": [F("follow_up_at").asc(nulls_last=True), "-created_at"],
    "-activity": ["-last_activity_at", "-id"],
    "name": ["name", "id"],
}


class EnquiryWriteSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=120)
    mobileCountryId = serializers.PrimaryKeyRelatedField(
        queryset=Country.objects.all(),
        source="mobile_country",
        allow_null=True,
        required=False,
        default=None,
    )
    mobile = serializers.CharField(max_length=40)
    email = serializers.EmailField(allow_blank=True, required=False, default="", max_length=254)
    sourceId = serializers.PrimaryKeyRelatedField(
        queryset=EnquirySource.objects.filter(is_active=True), source="source"
    )
    requirements = serializers.CharField(
        allow_blank=True, required=False, default="", max_length=500
    )
    followUpAt = serializers.DateTimeField(
        source="follow_up_at", allow_null=True, required=False, default=None
    )
    confirmDuplicate = serializers.BooleanField(default=False)
    version = serializers.IntegerField(required=False)

    def validate_name(self, value):
        if not value.strip():
            raise serializers.ValidationError("Enter a name.")
        return value


def _when(value):
    return timezone.localtime(value).isoformat() if value else None


def document(e, proposed=None, now=None, quotes=None):
    now = now or timezone.now()
    days = rules.overdue_days(e, now)
    return {
        "id": e.pk,
        "number": e.number,
        "name": e.name,
        "mobile": rules.display(e.mobile_country, e.mobile),
        "mobileCountryId": e.mobile_country_id,
        "mobileNational": e.mobile,
        "email": e.email,
        "sourceId": e.source_id,
        "sourceName": e.source.name,
        "requirements": e.requirements,
        "statusId": e.status_id,
        "statusName": e.status.name,
        "statusColor": e.status.color,
        "statusStage": e.status.stage,
        "followUpAt": _when(e.follow_up_at),
        "overdue": days is not None,
        "overdueDays": days or 0,
        "customerId": e.customer.code if e.customer_id else None,
        "customerName": e.customer.name if e.customer_id else None,
        "quotationCount": (quotes or {}).get(e.pk, 0),
        "assignedTo": e.assigned_to or None,
        "assignedToName": identity_name(e.assigned_to) if e.assigned_to else None,
        "proposedValue": (proposed or {}).get(e.number.upper(), 0),
        "createdAt": _when(e.created_at),
        "lastActivityAt": _when(e.last_activity_at),
        "version": e.version,
    }


def _filtered(params, *, with_status=True):
    qs = Enquiry.objects.select_related("status", "source", "mobile_country", "customer")
    now = timezone.now()
    search = params.get("q", "").strip()
    if search:
        digits = rules.digits(search)
        match = Q(name__icontains=search) | Q(email__icontains=search) | Q(number__icontains=search)
        if digits:
            match |= Q(mobile__contains=digits.lstrip("0") or digits)
        qs = qs.filter(match)
    if with_status and params.get("status", "all") not in ("", "all"):
        qs = qs.filter(status_id=params["status"]) if params["status"].isdigit() else qs.none()
    assigned = params.get("assigned", "")
    if assigned == "none":
        qs = qs.filter(assigned_to="")
    elif assigned:
        qs = qs.filter(assigned_to=assigned)
    if params.get("source", "").isdigit():
        qs = qs.filter(source_id=params["source"])
    open_ = Q(status__stage="open")
    today = timezone.localdate()
    follow = params.get("followup", "")
    if follow == "overdue":
        qs = qs.filter(open_, follow_up_at__lt=now)
    elif follow == "today":
        qs = qs.filter(open_, follow_up_at__date=today, follow_up_at__gte=now)
    elif follow == "week":
        qs = qs.filter(
            open_, follow_up_at__gte=now, follow_up_at__date__lte=today + timedelta(days=7)
        )
    elif follow == "none":
        qs = qs.filter(follow_up_at__isnull=True)
    for key, lookup in (("from", "created_at__date__gte"), ("to", "created_at__date__lte")):
        if params.get(key):
            qs = qs.filter(**{lookup: serializers.DateField().to_internal_value(params[key])})
    return qs.order_by(*SORTS.get(params.get("sort", "-created"), SORTS["-created"]))


def _rows(qs):
    rows = list(qs)
    proposed = services.proposed_values(e.number.upper() for e in rows)
    now = timezone.now()
    quotes = dict(
        Quotation.objects.filter(enquiry_id__in=[e.pk for e in rows], superseded_by__isnull=True)
        .values_list("enquiry_id")
        .annotate(n=Count("id"))
    )
    return [document(e, proposed, now, quotes) for e in rows]


_Doc = inline_serializer("EnquiryDocument", {"id": serializers.IntegerField()})
_Check = inline_serializer(
    "EnquiryMobileCheck",
    {
        "mobile": serializers.CharField(),
        "mobileCountryId": serializers.IntegerField(required=False, allow_null=True),
        "excludeId": serializers.IntegerField(required=False, allow_null=True),
    },
)
_StatusRequest = inline_serializer("EnquiryStatusRequest", {"statusId": serializers.IntegerField()})
_AssignRequest = inline_serializer(
    "EnquiryAssignRequest", {"userId": serializers.CharField(allow_null=True, allow_blank=True)}
)
_ImportRequest = inline_serializer(
    "EnquiryImportRequest", {"rows": serializers.ListField(child=serializers.DictField())}
)
_FILTERS = [
    OpenApiParameter(name, str)
    for name in ["q", "status", "assigned", "source", "followup", "from", "to", "sort", "page"]
]


@extend_schema(tags=["Enquiries"])
class EnquiryViewSet(viewsets.ViewSet):
    lookup_value_regex = r"\d+"
    serializer_class = EnquiryWriteSerializer
    permission_classes = [IsAuthenticated, HasPermission]
    permission_map = {
        **dict.fromkeys(
            ["list", "retrieve", "export", "dashboard", "options", "lookups", "check_mobile"],
            "sales.enquiry.view",
        ),
        **dict.fromkeys(["create", "import_rows", "convert_to_customer"], "sales.enquiry.add"),
        **dict.fromkeys(["update", "set_status", "assign"], "sales.enquiry.change"),
        "destroy": "sales.enquiry.delete",
    }

    @extend_schema(parameters=_FILTERS, responses=_Doc)
    def list(self, request):
        p = request.query_params
        rows = _filtered(p)
        counts = {
            str(r["status_id"]): r["n"]
            for r in _filtered(p, with_status=False)
            .order_by()
            .values("status_id")
            .annotate(n=Count("id"))
        }
        counts["all"] = sum(counts.values())
        count = rows.count()
        pages = max(1, -(-count // PAGE_SIZE))
        raw = p.get("page", "1")
        page = min(max(1, int(raw) if raw.isdigit() else 1), pages)
        url = request.build_absolute_uri(request.path)
        window = rows[(page - 1) * PAGE_SIZE : page * PAGE_SIZE]
        now = timezone.now()
        return Response(
            {
                "count": count,
                "next": f"{url}?page={page + 1}" if page < pages else None,
                "previous": f"{url}?page={page - 1}" if page > 1 else None,
                "results": _rows(window),
                "status_counts": counts,
                "total": Enquiry.objects.count(),
                "overdue_count": Enquiry.objects.filter(
                    status__stage="open", follow_up_at__lt=now
                ).count(),
            }
        )

    @extend_schema(parameters=_FILTERS, responses=_Doc)
    @action(detail=False, methods=["get"])
    def export(self, request):
        return Response({"results": _rows(_filtered(request.query_params)[:EXPORT_LIMIT])})

    @extend_schema(responses=_Doc)
    def retrieve(self, request, pk=None):
        return Response(_rows([services.get_enquiry(pk)])[0])

    def _save(self, request, pk=None):
        ser = EnquiryWriteSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        data = dict(ser.validated_data)
        confirm, version = data.pop("confirmDuplicate"), data.pop("version", None)
        actor = get_actor(request)
        if pk:
            row = services.update_enquiry(
                pk, data, actor=actor, version=version, confirm_duplicate=confirm
            )
        else:
            row = services.create_enquiry(data, actor=actor, confirm_duplicate=confirm)
        return _rows([services.get_enquiry(row.pk)])[0]

    @extend_schema(request=EnquiryWriteSerializer, responses=_Doc)
    def create(self, request):
        return Response(self._save(request), status=status.HTTP_201_CREATED)

    @extend_schema(request=EnquiryWriteSerializer, responses=_Doc)
    def update(self, request, pk=None):
        return Response(self._save(request, pk=pk))

    @extend_schema(responses={204: None})
    def destroy(self, request, pk=None):
        services.delete_enquiry(pk, actor=get_actor(request))
        return Response(status=status.HTTP_204_NO_CONTENT)

    @extend_schema(request=_StatusRequest, responses=_Doc)
    @action(detail=True, methods=["post"], url_path="status")
    def set_status(self, request, pk=None):
        status_id = request.data.get("statusId")
        row = services.set_status(pk, status_id, actor=get_actor(request))
        return Response(_rows([services.get_enquiry(row.pk)])[0])

    @extend_schema(request=_AssignRequest, responses=_Doc)
    @action(detail=True, methods=["post"])
    def assign(self, request, pk=None):
        row = services.assign(pk, request.data.get("userId") or "", actor=get_actor(request))
        return Response(_rows([services.get_enquiry(row.pk)])[0])

    @extend_schema(request=_Check, responses=_Doc)
    @action(detail=False, methods=["post"], url_path="check-mobile")
    def check_mobile(self, request):
        """Tidy a typed number and list the enquiries that already use it."""
        country_id = request.data.get("mobileCountryId")
        exclude = request.data.get("excludeId")
        country = Country.objects.filter(pk=country_id).first() if country_id else None
        found_country, national = services.read_mobile(request.data.get("mobile", ""), country)
        found = services.duplicates(found_country, national, exclude_pk=exclude)
        return Response(
            {
                "mobileCountryId": found_country.pk,
                "mobileNational": national,
                "mobile": rules.display(found_country, national),
                "duplicates": [
                    {"id": e.pk, "number": e.number, "name": e.name, "status": e.status.name}
                    for e in found
                ],
            }
        )

    @extend_schema(request=_ImportRequest, responses=_Doc)
    @action(detail=False, methods=["post"], url_path="import")
    def import_rows(self, request):
        rows = request.data.get("rows")
        if not isinstance(rows, list) or not rows or len(rows) > 500:
            raise serializers.ValidationError({"rows": ["Send between 1 and 500 rows."]})
        return Response(services.import_rows(rows, actor=get_actor(request)))

    @extend_schema(responses=_Doc)
    @action(detail=True, methods=["post"], url_path="convert-to-customer")
    def convert_to_customer(self, request, pk=None):
        """Create a customer (with one contact) from the enquiry's client."""
        row, customer = services.convert_to_customer(pk, actor=get_actor(request))
        return Response(
            {
                "enquiry": _rows([services.get_enquiry(row.pk)])[0],
                "customer": customer_document(customer),
            }
        )

    @extend_schema(responses=_Doc)
    @action(detail=False, methods=["get"])
    def dashboard(self, request):
        """KPIs, trends and breakdowns for the Enquiry Dashboard."""
        today = timezone.localdate()
        needs_attention = Enquiry.objects.filter(
            status__stage="open", follow_up_at__date__lte=today
        ).order_by("follow_up_at")[:8]
        return Response({**enquiry_dashboard.build(), "attention": _rows(needs_attention)})

    @extend_schema(responses=_Doc)
    @action(detail=False, methods=["get"])
    def options(self, request):
        """Light list for pickers (e.g. the quotation form); lost enquiries are left out."""
        rows = (
            Enquiry.objects.select_related("status", "customer", "mobile_country")
            .exclude(status__stage="lost")
            .order_by("-created_at", "-id")[:300]
        )
        return Response(
            [
                {
                    "id": e.pk,
                    "number": e.number,
                    "name": e.name,
                    "mobile": rules.display(e.mobile_country, e.mobile),
                    "statusName": e.status.name,
                    "customerId": e.customer.code if e.customer_id else None,
                }
                for e in rows
            ]
        )

    @extend_schema(responses=_Doc)
    @action(detail=False, methods=["get"])
    def lookups(self, request):
        return Response(
            {
                "salespeople": [
                    {"id": str(user.pk), "name": user.full_name or user.email}
                    for user in salespeople()
                ],
                "openStages": [EnquiryStatus.Stage.OPEN.value],
            }
        )
