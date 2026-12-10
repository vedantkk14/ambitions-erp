"""Quotation endpoints. Field names are camelCase to match the web client's document types."""

from decimal import Decimal

from django.utils import timezone
from drf_spectacular.utils import OpenApiParameter, extend_schema, inline_serializer
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.accounts.selectors import identity_name, salespeople
from apps.catalog.selectors import convert_quantity, list_items
from apps.core.auth import HasPermission
from apps.core.models import Country, Location, StateCounty
from apps.core.selectors import currency_rates

from . import quotation_services as services
from . import rules, selectors
from .actor import get_actor
from .models import Customer, Enquiry, EnquirySector, JobType, ScopeOfWork

PAGE_SIZE = 20


def _decimal(digits=18, places=2, low="0", high=None, **kwargs):
    return serializers.DecimalField(
        max_digits=digits,
        decimal_places=places,
        min_value=Decimal(low),
        max_value=None if high is None else Decimal(high),
        **kwargs,
    )


class LineSerializer(serializers.Serializer):
    itemId = serializers.CharField(allow_null=True, required=False)
    description = serializers.CharField(max_length=300)
    specification = serializers.CharField(allow_blank=True, required=False)
    section = serializers.ChoiceField(
        choices=["Supply", "Installation"], allow_null=True, required=False
    )
    uom = serializers.CharField(max_length=16)
    uomId = serializers.IntegerField(allow_null=True, required=False)
    qty = _decimal(places=3, low="0.001")
    unitPrice = _decimal()
    discountPct = _decimal(digits=5, high="100")
    vatPct = _decimal(digits=5, high="100")
    unitCost = _decimal()


def customer_document(c):
    return {
        "id": c.code,
        "name": c.name,
        "country": c.country,
        "city": c.city,
        "trn": c.trn or None,
        "paymentTerms": c.payment_terms,
        "status": c.status,
        "contacts": [
            {"id": str(p.pk), "name": p.name, "email": p.email, "phone": p.phone}
            for p in c.contacts.all()
        ],
    }


def _optional(model, source):
    return serializers.PrimaryKeyRelatedField(
        queryset=model.objects.all(), source=source, allow_null=True, required=False, default=None
    )


def _text(source=None, **kwargs):
    if source:
        kwargs["source"] = source
    return serializers.CharField(allow_blank=True, required=False, default="", **kwargs)


class QuotationWriteSerializer(serializers.Serializer):
    customerId = serializers.SlugRelatedField(
        slug_field="code", queryset=Customer.objects.all(), source="customer"
    )
    contactId = serializers.CharField(
        source="contact_id", allow_null=True, allow_blank=True, required=False, default=None
    )
    projectName = _text("project_name", max_length=200)
    siteLocation = _text("site_location", max_length=200)
    enquiryRef = _text("enquiry_ref", max_length=60)
    enquiryId = _optional(Enquiry, "enquiry")
    sectorId = _optional(EnquirySector, "sector")
    jobTypeId = _optional(JobType, "job_type")
    scopeOfWorkId = _optional(ScopeOfWork, "scope_of_work")
    salespersonId = serializers.CharField(source="salesperson_id", max_length=40)
    date = serializers.DateField()
    validUntil = serializers.DateField(source="valid_until")
    currency = serializers.CharField(min_length=3, max_length=3)
    exchangeRate = _decimal(places=6, low="0.000001", source="exchange_rate", required=False)
    siteCountryId = _optional(Country, "site_country")
    siteStateId = _optional(StateCounty, "site_state")
    issuingLocationId = _optional(Location, "issuing_location")
    priceBasis = serializers.ChoiceField(choices=rules.PRICE_BASES, source="price_basis")
    paymentTerms = _text("payment_terms", max_length=300)
    deliveryPeriod = _text("delivery_period", max_length=120)
    useSections = serializers.BooleanField(source="use_sections", default=False)
    lines = LineSerializer(many=True, allow_empty=False)
    termsTemplate = _text("terms_template", max_length=40)
    terms = _text()
    notes = _text()
    attachments = serializers.ListField(child=serializers.DictField(), required=False, default=list)
    submit = serializers.BooleanField(default=False)
    version = serializers.IntegerField(required=False)

    def validate_salespersonId(self, value):
        if not value.isdigit() or not salespeople().filter(pk=value).exists():
            raise serializers.ValidationError("Choose an active salesperson.")
        return value

    def validate(self, attrs):
        if attrs["valid_until"] < attrs["date"]:
            raise serializers.ValidationError({"validUntil": ["Must be on or after the date."]})
        state, country = attrs["site_state"], attrs["site_country"]
        if state and (country is None or state.country_id != country.pk):
            raise serializers.ValidationError(
                {"siteStateId": ["Choose a state of the chosen country."]}
            )
        attrs["currency"] = attrs["currency"].upper()
        attrs["exchange_rate"] = services.resolve_rate(
            attrs["currency"], attrs.get("exchange_rate")
        )
        return attrs


class RepriceLineSerializer(serializers.Serializer):
    itemId = serializers.CharField(allow_null=True, required=False)
    unitPrice = _decimal(allow_null=True)
    unitCost = _decimal(allow_null=True)


class RepriceSerializer(serializers.Serializer):
    fromRate = _decimal(places=6, low="0.000001")
    toCurrency = serializers.CharField(min_length=3, max_length=3)
    toRate = _decimal(places=6, low="0.000001", required=False, allow_null=True)
    lines = RepriceLineSerializer(many=True)


def _line(line):
    return {
        "id": str(line.pk),
        "itemId": line.item.ref if line.item_id else None,
        "description": line.description,
        "specification": line.specification,
        "section": line.section or None,
        "uom": line.uom_symbol,
        "uomId": line.uom_id,
        "qty": float(line.qty),
        "unitPrice": float(line.unit_price),
        "discountPct": float(line.discount_pct),
        "vatPct": float(line.vat_pct),
        "unitCost": float(line.unit_cost),
    }


def _name(user_id):
    return identity_name(user_id)


def _when(value):
    return timezone.localtime(value).isoformat()


def document(q):
    return {
        "id": str(q.pk),
        "number": q.number,
        "revision": q.revision,
        "status": q.status,
        "customerId": q.customer.code,
        "customerName": q.customer.name,
        "contactId": str(q.contact_id) if q.contact_id else None,
        "projectName": q.project_name,
        "siteLocation": q.site_location,
        "enquiryRef": q.enquiry_ref,
        "enquiryId": q.enquiry_id,
        "sectorId": q.sector_id,
        "jobTypeId": q.job_type_id,
        "scopeOfWorkId": q.scope_of_work_id,
        "salespersonId": q.salesperson_id,
        "salespersonName": _name(q.salesperson_id),
        "date": q.date.isoformat(),
        "validUntil": q.valid_until.isoformat(),
        "currency": q.currency,
        "exchangeRate": float(q.exchange_rate),
        "siteCountryId": q.site_country_id,
        "siteStateId": q.site_state_id,
        "issuingLocationId": q.issuing_location_id,
        "priceBasis": q.price_basis,
        "paymentTerms": q.payment_terms,
        "deliveryPeriod": q.delivery_period,
        "useSections": q.use_sections,
        "lines": [_line(line) for line in q.lines.select_related("item")],
        "termsTemplate": q.terms_template,
        "terms": q.terms,
        "notes": q.notes,
        "attachments": q.attachments,
        "createdBy": q.created_by,
        "createdByName": _name(q.created_by),
        "createdAt": _when(q.created_at),
        "updatedAt": _when(q.updated_at),
        "version": q.version,
        "supersededBy": str(q.superseded_by_id) if q.superseded_by_id else None,
        "lostReason": {"reason": q.lost_reason, "note": q.lost_note} if q.lost_reason else None,
        "salesOrderRef": q.sales_order_ref or None,
        "salesOrderId": q.sales_order_id or None,
        "activity": [
            {
                "id": str(a.pk),
                "at": _when(a.at),
                "userName": a.user_name,
                "action": a.action,
                **({"note": a.note} if a.note else {}),
            }
            for a in q.activity.all()
        ],
    }


def _total(q):
    return rules.totals(q.lines.all())["total"]


def _aed(q):
    return round(_total(q) * float(q.exchange_rate))


def _row(q):
    return {
        "id": str(q.pk),
        "number": q.number,
        "revision": q.revision,
        "date": q.date.isoformat(),
        "validUntil": q.valid_until.isoformat(),
        "customerName": q.customer.name,
        "projectName": q.project_name,
        "salespersonId": q.salesperson_id,
        "salespersonName": _name(q.salesperson_id),
        "currency": q.currency,
        "exchangeRate": float(q.exchange_rate),
        "status": q.status,
        "salesOrderRef": q.sales_order_ref or None,
        "grandTotal": _total(q),
    }


_Doc = inline_serializer("QuotationDocument", {"id": serializers.CharField()})
_ActionRequest = inline_serializer(
    "QuotationActionRequest",
    {
        "action": serializers.CharField(),
        "reason": serializers.CharField(required=False),
        "note": serializers.CharField(required=False),
    },
)
_LinkRequest = inline_serializer(
    "QuotationLinkRequest",
    {"salesOrderId": serializers.CharField(), "salesOrderRef": serializers.CharField()},
)


@extend_schema(tags=["Quotations"])
class QuotationViewSet(viewsets.ViewSet):
    permission_classes = [IsAuthenticated, HasPermission]
    permission_map = {
        **dict.fromkeys(
            ["list", "retrieve", "summary", "lookups", "latest", "revisions", "run_action"],
            "quotation.view",
        ),
        "create": "quotation.create",
        "reprice": "quotation.create",
        "update": "quotation.edit",
        "convertible": "quotation.convert",
        "link_order": "quotation.convert",
    }
    lookup_value_regex = r"\d+"
    serializer_class = QuotationWriteSerializer

    @extend_schema(
        parameters=[
            OpenApiParameter(name, str)
            for name in ["q", "status", "sp", "from", "to", "cur", "sort", "page"]
        ],
        responses=_Doc,
    )
    def list(self, request):
        services.expire_overdue()
        p = request.query_params
        dates = serializers.DateField()
        quotes = list(
            selectors.latest_quotations(
                search=p.get("q", "").strip(),
                salesperson=p.get("sp", ""),
                date_from=dates.to_internal_value(p["from"]) if p.get("from") else None,
                date_to=dates.to_internal_value(p["to"]) if p.get("to") else None,
                currency=p.get("cur", ""),
            )
        )
        counts = {"all": len(quotes)}
        for q in quotes:
            counts[q.status] = counts.get(q.status, 0) + 1
        wanted = p.get("status", "all")
        rows = [q for q in quotes if wanted in ("all", q.status)]
        sort = p.get("sort", "-date")
        keys = {
            "grandTotal": _aed,
            "customer": lambda q: q.customer.name.lower(),
            "validUntil": lambda q: q.valid_until,
            "number": lambda q: q.number,
        }
        rows.sort(key=lambda q: q.number, reverse=True)
        rows.sort(key=keys.get(sort.lstrip("-"), lambda q: q.date), reverse=sort.startswith("-"))
        pages = max(1, -(-len(rows) // PAGE_SIZE))
        raw = p.get("page", "1")
        page = min(max(1, int(raw) if raw.isdigit() else 1), pages)
        url = request.build_absolute_uri(request.path)
        return Response(
            {
                "count": len(rows),
                "next": f"{url}?page={page + 1}" if page < pages else None,
                "previous": f"{url}?page={page - 1}" if page > 1 else None,
                "results": [_row(q) for q in rows[(page - 1) * PAGE_SIZE : page * PAGE_SIZE]],
                "status_counts": counts,
            }
        )

    @extend_schema(responses=_Doc)
    def retrieve(self, request, pk=None):
        services.expire_overdue()
        return Response(document(services.get_quotation(pk)))

    def _save(self, request, pk=None):
        ser = QuotationWriteSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        data = dict(ser.validated_data)
        submit, version = data.pop("submit"), data.pop("version", None)
        quote = services.save_quotation(
            data, actor=get_actor(request), pk=pk, version=version, submit=submit
        )
        return document(quote)

    @extend_schema(request=QuotationWriteSerializer, responses=_Doc)
    def create(self, request):
        return Response(self._save(request), status=status.HTTP_201_CREATED)

    @extend_schema(request=QuotationWriteSerializer, responses=_Doc)
    def update(self, request, pk=None):
        return Response(self._save(request, pk=pk))

    @extend_schema(request=_ActionRequest, responses=_Doc)
    @action(detail=True, methods=["post"], url_path="action")
    def run_action(self, request, pk=None):
        quote = services.act(
            pk,
            request.data.get("action", ""),
            actor=get_actor(request),
            reason=request.data.get("reason", ""),
            note=request.data.get("note", ""),
        )
        return Response(document(quote))

    @extend_schema(responses=_Doc)
    @action(detail=True, methods=["get"])
    def revisions(self, request, pk=None):
        number = services.get_quotation(pk).number
        rows = selectors.quotations().filter(number=number).order_by("revision")
        return Response(
            [
                {
                    "id": str(q.pk),
                    "revision": q.revision,
                    "status": q.status,
                    "date": q.date.isoformat(),
                    "currency": q.currency,
                    "grandTotal": _total(q),
                    "createdAt": _when(q.created_at),
                    "createdByName": _name(q.created_by),
                    "isCurrent": q.superseded_by_id is None,
                }
                for q in rows
            ]
        )

    @extend_schema(responses=_Doc)
    @action(detail=True, methods=["get"])
    def latest(self, request, pk=None):
        q = selectors.latest_revision(services.get_quotation(pk))
        return Response({"id": str(q.pk), "number": q.number, "revision": q.revision})

    @extend_schema(responses=_Doc)
    @action(detail=True, methods=["get"])
    def convertible(self, request, pk=None):
        return Response(document(services.convertible(pk)))

    @extend_schema(request=_LinkRequest, responses=_Doc)
    @action(detail=True, methods=["post"], url_path="link-order")
    def link_order(self, request, pk=None):
        order_id = str(request.data.get("salesOrderId", ""))
        number = str(request.data.get("salesOrderRef", ""))
        if not order_id or not number:
            raise serializers.ValidationError({"salesOrderId": ["Order id and number required."]})
        quote = services.link_sales_order(
            pk, order_id=order_id, order_number=number, actor=get_actor(request)
        )
        return Response(document(quote))

    @extend_schema(request=RepriceSerializer, responses=_Doc)
    @action(detail=False, methods=["post"])
    def reprice(self, request):
        ser = RepriceSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        data = ser.validated_data
        result = services.reprice(
            from_rate=data["fromRate"],
            to_currency=data["toCurrency"].upper(),
            to_rate=data.get("toRate"),
            lines=data["lines"],
        )
        return Response(
            {
                "exchangeRate": float(result["exchangeRate"]),
                "lines": [
                    {k: None if v is None else float(v) for k, v in line.items()}
                    for line in result["lines"]
                ],
            }
        )

    @extend_schema(responses=_Doc)
    @action(detail=False, methods=["get"])
    def summary(self, request):
        services.expire_overdue()
        today = timezone.localdate()
        quotes = list(selectors.latest_quotations())
        open_states = ("draft", "pending_approval", "approved", "sent")
        open_quotes = [q for q in quotes if q.status in open_states]
        recent = [q for q in quotes if (today - q.date).days <= 90]
        won = sum(q.status == "won" for q in recent)
        decided = won + sum(q.status == "lost" for q in recent)
        return Response(
            {
                "openValue": sum(_aed(q) for q in open_quotes),
                "openCount": len(open_quotes),
                "pendingApproval": sum(q.status == "pending_approval" for q in quotes),
                "winRate": won / decided * 100 if decided else None,
                "wonCount": won,
                "decidedCount": decided,
                "expiringSoon": sum(
                    q.status in open_states[1:]
                    and 0 <= (q.valid_until - today).days <= rules.EXPIRY_WARNING_DAYS
                    for q in quotes
                ),
            }
        )

    @extend_schema(responses=_Doc)
    @action(detail=False, methods=["get"])
    def lookups(self, request):
        customers = [customer_document(c) for c in selectors.customers()]
        items = [
            {
                "id": i.ref,
                "code": i.code,
                "name": i.name,
                "specification": i.specification,
                "uom": i.sales_uom.symbol,
                "isStocked": i.item_type.is_stocked,
                "baseUom": i.base_uom.symbol,
                "salesToBaseFactor": convert_quantity(Decimal(1), i.sales_uom, i.base_uom),
                "itemTypeId": i.item_type_id,
                "materialTypeId": i.material_type_id,
                "baseUomId": i.base_uom_id,
                "salesUomId": i.sales_uom_id,
                "storageConditionId": i.storage_condition_id,
                "unitPrice": float(i.unit_price),
                "unitCost": float(i.unit_cost),
            }
            for i in list_items(is_active=True)
        ]
        return Response(
            {
                "customers": customers,
                "items": items,
                "termsTemplates": rules.TERMS_TEMPLATES,
                "salespeople": [
                    {"id": str(user.pk), "name": user.full_name or user.email}
                    for user in salespeople()
                ],
                "exchangeRates": {code: float(rate) for code, rate in currency_rates().items()},
            }
        )
