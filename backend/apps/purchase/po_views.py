"""Purchase order endpoints under /api/v1/purchase/."""

from django.http import HttpResponse
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core.auth import HasPermission, get_current_user
from apps.core.exceptions import DomainError

from . import po_selectors as sel
from . import po_serializers as ser
from . import po_services as svc
from . import rfq_selectors
from .models import RFQ
from .views import Pagination

VIEW, CREATE, SEND, CANCEL = (
    "purchase_order.view",
    "purchase_order.create",
    "purchase_order.send",
    "purchase_order.cancel",
)
TAGS = ["Purchase orders"]
Object = OpenApiTypes.OBJECT
_LIST = [
    OpenApiParameter(n, str)
    for n in ("status", "supplier", "buyer", "overdue", "item", "date_from", "date_to")
] + [OpenApiParameter(n, str) for n in ("search", "ordering", "page", "page_size")]


def _find(number):
    found = sel.orders().filter(number=number).first()
    if found is None:
        raise DomainError("Unknown purchase order.", code="not_found", status_code=404)
    return found


class Base(APIView):
    permission_classes = [IsAuthenticated, HasPermission]
    permission_map = {"get": VIEW}

    @property
    def user(self):
        return get_current_user(self.request)

    def data(self, serializer_class):
        serializer = serializer_class(data=self.request.data)
        serializer.is_valid(raise_exception=True)
        return dict(serializer.validated_data)

    def detail(self, number, extra=None, status=200):
        body = sel.detail(_find(number), self.user)
        body["approval_limit_aed"] = svc.approval_limit_fils() // 100
        return Response({**body, **(extra or {})}, status=status)


def _filtered(q) -> list:
    """Every filter except status, so the tabs can count."""
    search = (q.get("search") or "").strip().lower()
    found = []
    for po in sel.orders():
        r = sel.row(po)
        text = [r["number"], r["supplier"], r["supplier_code"], r["rfq"], *r["items"]]
        if search and not any(search in v.lower() for v in text):
            continue
        if q.get("supplier") and q["supplier"] not in (r["supplier"], r["supplier_code"]):
            continue
        if q.get("buyer") and q["buyer"] != r["buyer"]:
            continue
        if q.get("item") and q["item"] not in r["items"]:
            continue
        if q.get("overdue") in ("true", "1") and not r["overdue"]:
            continue
        day = timezone.localtime(r["created_at"]).date()
        if q.get("date_from") and day.isoformat() < q["date_from"]:
            continue
        if q.get("date_to") and day.isoformat() > q["date_to"]:
            continue
        found.append(r)
    return found


def _order(rows, ordering):
    key, desc = ordering.lstrip("-"), ordering.startswith("-")
    key = "".join("_" + c.lower() if c.isupper() else c for c in key)

    def sort_key(r):
        value = r.get(key)
        return (value is None, value if value is not None else 0)

    return sorted(rows, key=sort_key, reverse=desc)


class POListView(Base):
    @extend_schema(
        operation_id="v1_purchase_orders_list", tags=TAGS, parameters=_LIST, responses=Object
    )
    def get(self, request):
        q = request.query_params
        rows = [r for r in _filtered(q) if not q.get("status") or r["status"] == q["status"]]
        paginator = Pagination()
        page = paginator.paginate_queryset(
            _order(rows, q.get("ordering") or "-number"), request, view=self
        )
        return paginator.get_paginated_response(page)


class POOverviewView(Base):
    @extend_schema(tags=TAGS, parameters=_LIST, responses=Object)
    def get(self, request):
        body = sel.overview()
        rows = _filtered(request.query_params)
        counts: dict = {}
        for r in rows:
            counts[r["status"]] = counts.get(r["status"], 0) + 1
        body["status_counts"] = counts
        return Response(body)


class POView(Base):
    permission_map = {"get": VIEW, "put": CREATE}

    @extend_schema(tags=TAGS, responses=Object)
    def get(self, request, number):
        return self.detail(number)

    @extend_schema(tags=TAGS, request=ser.POEditSerializer, responses=Object)
    def put(self, request, number):
        data = self.data(ser.POEditSerializer)
        svc.update_po(number, data, version=data.pop("version"), user=self.user)
        return self.detail(number)


class _Action(Base):
    permission_map = {"post": VIEW}
    serializer = ser.POVersionSerializer

    def run(self, number, data):
        raise NotImplementedError

    def post(self, request, number):
        data = self.data(self.serializer)
        extra = self.run(number, data)
        return self.detail(number, extra)


def _action(permission, serializer=ser.POVersionSerializer):
    def decorate(cls):
        cls.permission_map = {"post": permission}
        cls.serializer = serializer
        return extend_schema(tags=TAGS, request=serializer, responses=Object)(cls)

    return decorate


@_action(CREATE)
class SubmitView(_Action):
    def run(self, number, data):
        svc.submit_po(number, version=data["version"], user=self.user)


@_action(VIEW)
class ApproveView(_Action):
    def run(self, number, data):
        svc.approve_po(number, version=data["version"], user=self.user)


@_action(VIEW, ser.ReasonSerializer)
class RejectView(_Action):
    def run(self, number, data):
        svc.reject_po(number, data["reason"], version=data["version"], user=self.user)


@_action(SEND)
class SendView(_Action):
    def run(self, number, data):
        _po, warnings = svc.send_po(number, version=data["version"], user=self.user)
        return {"send_warnings": warnings}


@_action(CANCEL, ser.ReasonSerializer)
class CancelView(_Action):
    def run(self, number, data):
        svc.cancel_po(number, data["reason"], version=data["version"], user=self.user)


@_action(CANCEL, ser.ReasonSerializer)
class ShortCloseView(_Action):
    def run(self, number, data):
        svc.short_close_po(number, data["reason"], version=data["version"], user=self.user)


@_action(CREATE, ser.AmendSerializer)
class AmendView(_Action):
    def run(self, number, data):
        reason = data.pop("reason")
        svc.amend_po(number, data, reason, version=data.pop("version"), user=self.user)


class RevisionsView(Base):
    @extend_schema(tags=TAGS, responses=Object)
    def get(self, request, number):
        return Response(sel.revisions(_find(number)))


class PdfView(Base):
    @extend_schema(
        tags=TAGS,
        parameters=[OpenApiParameter("inline", bool)],
        responses={(200, "application/pdf"): OpenApiTypes.BINARY},
    )
    def get(self, request, number):
        po = _find(number)
        response = HttpResponse(svc.pdf_for(po), content_type="application/pdf")
        kind = "inline" if request.query_params.get("inline") == "1" else "attachment"
        response["Content-Disposition"] = f'{kind}; filename="{po.number}.pdf"'
        response["Cache-Control"] = "private, no-store"
        return response


class DirectView(Base):
    permission_map = {"post": CREATE}

    @extend_schema(tags=TAGS, request=ser.DirectSerializer, responses={201: Object})
    def post(self, request):
        data = self.data(ser.DirectSerializer)
        po = svc.create_po_direct(
            data["pr_line_ids"], data["supplier"], data["reason"], user=self.user
        )
        return self.detail(po.number, status=201)


class RfqPreviewView(Base):
    @extend_schema(tags=TAGS, responses=Object)
    def get(self, request, number):
        """What Create POs would make: one order per supplier with its lines and totals."""
        rfq = RFQ.objects.filter(number=number).first()
        if rfq is None:
            raise DomainError("Unknown RFQ.", code="not_found", status_code=404)
        groups = rfq_selectors.get_selected_lines_for_po(rfq)
        return Response(
            [
                {
                    "supplier_code": g["supplier_code"],
                    "supplier_name": g["supplier_name"],
                    "currency": g["currency"],
                    "payment_terms": g["payment_terms"],
                    "delivery_terms": g["delivery_terms"],
                    "quote_ref": g["quote_ref"],
                    "total_aed": sum(x["total_aed"] for x in g["lines"]),
                    "lines": [
                        {
                            "sku": x["sku"],
                            "qty": float(x["qty"]),
                            "uom": x["uom"],
                            "price_aed": float(x["price_aed"]),
                            "total_aed": x["total_aed"],
                            "expected_delivery": x["expected_delivery"],
                        }
                        for x in g["lines"]
                    ],
                }
                for g in groups
            ]
        )


class CreateFromRfqView(Base):
    permission_map = {"post": CREATE}

    @extend_schema(tags=TAGS, request=ser.POVersionSerializer, responses={201: Object})
    def post(self, request, number):
        data = self.data(ser.POVersionSerializer)
        orders = svc.create_pos_from_rfq(number, version=data["version"], user=self.user)
        return Response(
            {"orders": [sel.row(sel.orders().get(pk=o.pk)) for o in orders]}, status=201
        )
