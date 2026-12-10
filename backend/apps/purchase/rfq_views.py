"""RFQ endpoints under /api/v1/purchase/."""

import base64
import mimetypes
from decimal import Decimal

from django.utils import timezone
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core.auth import HasPermission, get_current_user, has_permission
from apps.core.exceptions import DomainError

from . import document_services, rfq_selectors, rfq_services, selectors
from . import rfq_serializers as s
from .models import RFQ, ItemSupplier, RFQSupplier, Supplier
from .views import Pagination

VIEW, CREATE, SEND, SELECT = "rfq.view", "rfq.create", "rfq.send", "rfq.select"
TAGS = ["RFQ"]


def _name(user):
    return (getattr(user, "full_name", "") or user.email) if user else "System"


def _numbers(value):
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, dict):
        return {k: _numbers(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_numbers(v) for v in value]
    return value


def _row(rfq) -> dict:
    lines = [x for x in rfq.lines.all() if x.is_active or rfq.status == "CANCELLED"]
    entries = [e for e in rfq.suppliers.all() if e.is_active]
    waiting = any(e.status in ("PENDING", "SENT") for e in entries)
    return {
        "number": rfq.number,
        "title": rfq.title,
        "status": rfq.status,
        "reply_by": rfq.reply_by,
        "overdue": waiting
        and rfq.status not in ("EVALUATED", "CLOSED", "CANCELLED")
        and rfq.reply_by < timezone.localdate(),
        "items": sorted({x.item.code for x in lines}),
        "suppliers": [e.supplier.name for e in entries],
        "replied": sum(e.status not in ("PENDING", "SENT", "NO_RESPONSE") for e in entries),
        "created_by": _name(rfq.created_by),
        "created_at": rfq.created_at,
        "version": rfq.version,
    }


def _find(number) -> RFQ:
    rfq = rfq_selectors.rfqs().filter(number=number).first()
    if rfq is None:
        raise DomainError("Unknown RFQ.", code="not_found", status_code=404)
    return rfq


def _entry(rfq, pk) -> RFQSupplier:
    entry = next((e for e in rfq_selectors.suppliers_of(rfq) if e.pk == pk), None)
    if entry is None:
        raise DomainError("That supplier is not on this RFQ.", code="not_found", status_code=404)
    return entry


def _actions(rfq, user) -> list[str]:
    actions = []
    live = rfq.status in rfq_services.LIVE
    if (live or rfq.status == "DRAFT") and has_permission(user, SEND):
        actions.append("send")
    if live and has_permission(user, SEND):
        actions.append("chase")
    if live and has_permission(user, CREATE):
        actions.append("quote")
    if live and has_permission(user, SELECT):
        actions.append("select")
    if rfq.status not in ("CANCELLED", "CLOSED") and has_permission(user, CREATE):
        actions.append("cancel")
    return actions


def _supplier_entry(entry) -> dict:
    quotes = [q for q in entry.quote_lines.all() if q.is_active]
    terms = ItemSupplier.objects.filter(supplier=entry.supplier, is_active=True)
    return {
        "id": entry.pk,
        "supplier_id": entry.supplier_id,
        "code": entry.supplier.code,
        "name": entry.supplier.name,
        "supplier_status": entry.supplier.status,
        "email": entry.supplier.email,
        "status": entry.status,
        "sent_at": entry.sent_at,
        "received_at": entry.received_at,
        "reminders_sent": entry.reminders_sent,
        "entry_method": entry.entry_method,
        "entered_by": _name(entry.entered_by) if entry.received_at else "",
        "quote_ref": entry.quote_ref,
        "quote_date": entry.quote_date,
        "valid_until": entry.valid_until,
        "currency": (entry.currency or entry.supplier.currency).code,
        "payment_terms": entry.payment_terms or entry.supplier.payment_terms,
        "delivery_terms": entry.delivery_terms,
        "attachment_name": entry.attachment_name,
        "lead_time_days": entry.supplier.lead_time_days,
        "item_lead_times": {
            m.item.ref: m.lead_time_days
            for m in terms.select_related("item")
            if m.lead_time_days is not None
        },
        "quotes": [
            {
                "rfq_line": q.rfq_line_id,
                "can_supply": q.can_supply,
                "unit_price": q.unit_price,
                "quoted_uom": q.quoted_uom,
                "conversion": float(q.conversion),
                "lead_time_days": q.lead_time_days,
                "remarks": q.remarks,
            }
            for q in quotes
        ],
    }


def _detail(number, user, warnings=()) -> dict:
    found = RFQ.objects.filter(number=number).first()
    if found:
        rfq_services.expire_quotes(found)
    rfq = _find(number)
    lines = rfq_selectors.lines_of(rfq)
    return {
        **_row(rfq),
        "terms": rfq.terms,
        "delivery_location": rfq.delivery_location.name if rfq.delivery_location else "",
        "lines": [
            {
                "id": x.pk,
                "item_ref": x.item.ref,
                "sku": x.item.code,
                "name": x.item.name,
                "qty": float(x.qty),
                "uom": x.uom,
                "required_by": x.required_by,
                "pr_number": x.pr_line.requisition.number,
                "sources": sorted({k.source_id for k in x.pr_line.shortages.all()}),
            }
            for x in lines
        ],
        "entries": [_supplier_entry(e) for e in rfq_selectors.suppliers_of(rfq)],
        "events": [
            {"id": str(e.pk), "action": e.action, "note": e.note, "by": _name(e.by), "at": e.at}
            for e in rfq.events.select_related("by")
        ],
        "selected": _numbers(rfq_selectors.get_selected_lines_for_po(rfq)),
        "actions": _actions(rfq, user),
        "warnings": list(warnings),
    }


class RFQBaseView(APIView):
    permission_classes = [IsAuthenticated, HasPermission]
    permission_map = {"get": VIEW}

    def data(self, serializer_class):
        serializer = serializer_class(data=self.request.data)
        serializer.is_valid(raise_exception=True)
        return dict(serializer.validated_data)

    def detail(self, number, warnings=(), status=200):
        return Response(_detail(number, get_current_user(self.request), warnings), status=status)


_LIST_PARAMS = [
    OpenApiParameter(n, str)
    for n in ("status", "supplier", "item", "reply_by", "search", "ordering", "page", "page_size")
]


def _filtered(q) -> list[dict]:
    """Every filter except status, so the tabs can count."""
    rows = [_row(r) for r in rfq_selectors.rfqs()]
    search = (q.get("search") or "").strip().lower()

    def keep(r):
        text = [r["number"], r["title"], *r["items"], *r["suppliers"]]
        return (
            (not search or any(search in v.lower() for v in text))
            and (not q.get("supplier") or q["supplier"] in r["suppliers"])
            and (not q.get("item") or q["item"] in r["items"])
            and (not q.get("reply_by") or r["reply_by"].isoformat() <= q["reply_by"])
        )

    return [r for r in rows if keep(r)]


class RFQListView(RFQBaseView):
    permission_map = {"get": VIEW, "post": CREATE}

    @extend_schema(tags=TAGS, parameters=_LIST_PARAMS, responses=s.RFQRowSerializer(many=True))
    def get(self, request):
        rfq_services.expire_quotes()
        q = request.query_params
        rows = [r for r in _filtered(q) if not q.get("status") or r["status"] == q["status"]]
        ordering = q.get("ordering") or "-number"
        key = "reply_by" if ordering.lstrip("-") == "replyBy" else "number"
        rows.sort(key=lambda r: r[key], reverse=ordering.startswith("-"))
        paginator = Pagination()
        page = paginator.paginate_queryset(rows, request, view=self)
        return paginator.get_paginated_response(page)

    @extend_schema(tags=TAGS, request=s.CreateRFQSerializer, responses={201: s.RFQDetailSerializer})
    def post(self, request):
        data = self.data(s.CreateRFQSerializer)
        rfq = rfq_services.create_rfq(
            data.pop("pr_line_ids"), user=get_current_user(request), **data
        )
        return self.detail(rfq.number, status=201)


class RFQOverviewView(RFQBaseView):
    @extend_schema(tags=TAGS, parameters=_LIST_PARAMS, responses=s.RFQOverviewSerializer)
    def get(self, request):
        rows = _filtered(request.query_params)
        counts: dict = {"all": len(rows)}
        for r in rows:
            counts[r["status"]] = counts.get(r["status"], 0) + 1
        return Response(
            {
                "status_counts": counts,
                "awaiting": counts.get("SENT", 0) + counts.get("PARTLY_RECEIVED", 0),
                "ready": counts.get("ALL_RECEIVED", 0),
                "overdue": sum(r["overdue"] for r in rows),
                "suppliers": sorted({n for r in _filtered({}) for n in r["suppliers"]}),
            }
        )


class OpenLinesView(RFQBaseView):
    permission_map = {"get": CREATE}

    @extend_schema(tags=TAGS, responses=s.OpenLineSerializer(many=True))
    def get(self, request):
        """Approved requisition lines not yet in an RFQ."""
        rows = [x for x in selectors.get_approved_pr_lines() if not x["rfq_number"]]
        names = {
            x.pk: x.item.name
            for x in selectors.active_lines().filter(pk__in=[r["line_id"] for r in rows])
        }
        return Response(
            [
                {
                    "line_id": r["line_id"],
                    "pr_number": r["pr_number"],
                    "item_ref": r["item_ref"],
                    "sku": r["sku"],
                    "name": names[r["line_id"]],
                    "qty": float(r["qty_open"]),
                    "uom": r["uom"],
                    "required_by": r["required_by"],
                    "priority": r["priority"],
                }
                for r in rows
            ]
        )


class SupplierListView(RFQBaseView):
    permission_map = {"get": VIEW}

    @extend_schema(
        tags=TAGS,
        parameters=[OpenApiParameter("items", str)],
        responses=s.SupplierOptionSerializer(many=True),
    )
    def get(self, request):
        """Suppliers usable on an RFQ; those mapped to `items` (refs) come first."""
        from apps.inventory.selectors import get_item

        refs = [x for x in request.query_params.get("items", "").split(",") if x]
        suggested = rfq_selectors.suggest_suppliers([get_item(r).pk for r in refs])
        known = {r["id"] for r in suggested}
        others = (
            Supplier.objects.filter(is_active=True)
            .exclude(status=Supplier.Status.BLACKLISTED)
            .exclude(pk__in=known)
            .select_related("currency")
        )
        return Response(
            suggested
            + [
                {
                    "id": x.pk,
                    "code": x.code,
                    "name": x.name,
                    "country": x.country,
                    "email": x.email,
                    "currency": x.currency.code,
                    "lead_time_days": x.lead_time_days,
                    "status": x.status,
                    "on_hold": x.status == Supplier.Status.ON_HOLD,
                    "preferred": False,
                    "items": [],
                }
                for x in others
            ]
        )


class RFQView(RFQBaseView):
    @extend_schema(tags=TAGS, responses=s.RFQDetailSerializer)
    def get(self, request, number):
        return self.detail(number)


class CompareView(RFQBaseView):
    @extend_schema(tags=TAGS, responses=s.CompareSerializer)
    def get(self, request, number):
        rfq_services.expire_quotes(_find(number))
        return Response(_numbers(rfq_selectors.compare_rfq(_find(number))))


class SendView(RFQBaseView):
    permission_map = {"post": SEND}

    @extend_schema(tags=TAGS, request=s.SendSerializer, responses=s.RFQDetailSerializer)
    def post(self, request, number):
        data = self.data(s.SendSerializer)
        warnings = rfq_services.send_rfq(
            number, data.pop("supplier_ids"), user=get_current_user(request), **data
        )
        return self.detail(number, warnings)


class SelectView(RFQBaseView):
    permission_map = {"post": SELECT}

    @extend_schema(tags=TAGS, request=s.SelectSerializer, responses=s.RFQDetailSerializer)
    def post(self, request, number):
        data = self.data(s.SelectSerializer)
        rfq_services.select_winners(
            number, data.pop("selections"), user=get_current_user(request), **data
        )
        return self.detail(number)


class SelectRecommendedView(RFQBaseView):
    permission_map = {"post": SELECT}

    @extend_schema(
        tags=TAGS, request=s.SelectRecommendedSerializer, responses=s.RFQDetailSerializer
    )
    def post(self, request, number):
        rfq_services.select_recommended(
            number, user=get_current_user(request), **self.data(s.SelectRecommendedSerializer)
        )
        return self.detail(number)


class CancelView(RFQBaseView):
    permission_map = {"post": CREATE}

    @extend_schema(tags=TAGS, request=s.RFQVersionSerializer, responses=s.RFQDetailSerializer)
    def post(self, request, number):
        rfq_services.cancel_rfq(
            number, user=get_current_user(request), **self.data(s.RFQVersionSerializer)
        )
        return self.detail(number)


class QuoteView(RFQBaseView):
    permission_map = {"post": CREATE}

    @extend_schema(tags=TAGS, request=s.QuoteSerializer, responses=s.RFQDetailSerializer)
    def post(self, request, number, entry):
        data = self.data(s.QuoteSerializer)
        rfq_services.record_quote(
            number,
            entry,
            data.pop("header"),
            data.pop("lines"),
            user=get_current_user(request),
            **data,
        )
        return self.detail(number)


class ImportView(RFQBaseView):
    permission_map = {"post": CREATE}

    @extend_schema(tags=TAGS, request=s.ImportSerializer, responses=s.RFQDetailSerializer)
    def post(self, request, number, entry):
        data = self.data(s.ImportSerializer)
        rfq_services.import_quote_excel(
            number,
            entry,
            version=data["version"],
            user=get_current_user(request),
            **data["file"],
        )
        return self.detail(number)


class FileView(RFQBaseView):
    @extend_schema(tags=TAGS, responses=s.DownloadSerializer)
    def get(self, request, number, entry, kind):
        """`kind`: pdf, template or attachment."""
        rfq = _find(number)
        supplier = _entry(rfq, entry)
        if kind == "pdf":
            name, content = f"{rfq.number}.pdf", rfq_services.pdf_for(rfq, supplier)
        elif kind == "template":
            name = f"{rfq.number}-{supplier.supplier.code}.xlsx"
            content = rfq_services.template_for(rfq, supplier)
        elif kind == "attachment" and (
            found := document_services.quotation_for(rfq.number, supplier.supplier)
        ):
            with found.file.open("rb") as handle:
                name, content = found.original_name, handle.read()
        else:
            raise DomainError("No such file.", code="not_found", status_code=404)
        return Response(
            {
                "name": name,
                "content_type": mimetypes.guess_type(name)[0] or "application/octet-stream",
                "content": base64.b64encode(content).decode(),
            }
        )


class _EntryAction(RFQBaseView):
    permission_map = {"post": SEND}
    run = staticmethod(lambda *a, **k: None)

    def post(self, request, number, entry):
        data = self.data(s.RFQVersionSerializer)
        warnings = type(self).run(number, entry, user=get_current_user(request), **data)
        return self.detail(number, warnings or ())


def _schema():
    return extend_schema(tags=TAGS, request=s.RFQVersionSerializer, responses=s.RFQDetailSerializer)


@_schema()
class RemindView(_EntryAction):
    run = staticmethod(rfq_services.send_reminder)


@_schema()
class NoResponseView(_EntryAction):
    run = staticmethod(rfq_services.mark_no_response)


@_schema()
class DeclineView(_EntryAction):
    run = staticmethod(rfq_services.mark_declined)
