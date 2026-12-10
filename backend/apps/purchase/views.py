"""Purchase requisition endpoints under /api/v1/purchase/."""

from decimal import Decimal

from django.db import transaction
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core.auth import HasPermission, get_current_user, has_permission
from apps.core.exceptions import DomainError
from apps.core.pagination import StandardPagination
from apps.inventory import services as inventory

from . import selectors, services
from . import serializers as s
from .models import PurchaseRequisition

VIEW = "purchase_requisition.view"
CREATE = "purchase_requisition.create"
APPROVE = ("purchase_requisition.approve", "purchase_requisition.approve_unlimited")


def _name(user):
    return (getattr(user, "full_name", "") or user.email) if user else "System"


def _numbers(row: dict) -> dict:
    return {k: float(v) if isinstance(v, Decimal) else v for k, v in row.items()}


def _row(pr) -> dict:
    return {
        "number": pr.number,
        "status": pr.status,
        "priority": pr.priority,
        "department": pr.department,
        "purpose": pr.purpose,
        "requested_by": _name(pr.requested_by),
        "required_by": pr.required_by,
        "est_total": pr.est_total,
        "line_count": len(pr.current_lines),
        "items": [x.item.code for x in pr.current_lines],
        "created_at": pr.created_at,
        "version": pr.version,
    }


def _line(line) -> dict:
    links = [x for x in line.shortages.all() if x.is_active]
    if line.requisition.status == "CANCELLED":
        links = list(line.shortages.all())  # history: what it used to cover
    return {
        "id": line.pk,
        "item_ref": line.item.ref,
        "sku": line.item.code,
        "name": line.item.name,
        "qty": float(line.qty),
        "uom": line.uom,
        "required_by": line.required_by,
        "est_rate": line.est_rate,
        "est_amount": line.est_amount,
        "suggested_supplier": line.suggested_supplier,
        "source": line.source,
        "shortage_qty": float(selectors.covered_qty(line)),
        "shortages": [
            {"shortage_id": str(x.shortage_id), "source_id": x.source_id, "qty": float(x.qty)}
            for x in links
        ],
        "qty_ordered": float(line.qty_ordered),
        "rfq_number": selectors.rfq_number_of(line),
        "notes": line.notes,
    }


def _actions(pr, user, block) -> list[str]:
    actions = []
    if has_permission(user, CREATE):
        if pr.status in PurchaseRequisition.EDITABLE:
            actions += ["edit", "submit", "recheck"]
        if pr.status in ("DRAFT", "SUBMITTED", "APPROVED", "REJECTED"):
            actions.append("cancel")
    if pr.status == "SUBMITTED" and any(has_permission(user, code) for code in APPROVE):
        actions.append("reject")
        if not block:
            actions.append("approve")
    return actions


def _detail(number, user) -> dict:
    pr = selectors.requisitions().filter(number=number).first()
    if pr is None:
        raise DomainError("Unknown requisition.", code="not_found", status_code=404)
    block = selectors.approval_block(pr, user) if pr.status == "SUBMITTED" else ""
    for line in pr.current_lines:
        line.requisition = pr
    return {
        **_row(pr),
        "lines": [_line(x) for x in pr.current_lines],
        "events": [
            {
                "id": str(e.pk),
                "action": e.action,
                "note": e.note,
                "by": _name(e.by),
                "at": e.at,
            }
            for e in pr.events.select_related("by")
        ],
        "reject_reason": pr.reject_reason,
        "submitted_by": _name(pr.submitted_by) if pr.submitted_at else "",
        "submitted_at": pr.submitted_at,
        "approved_by": _name(pr.approved_by) if pr.approved_at else "",
        "approved_at": pr.approved_at,
        "actions": _actions(pr, user, block),
        "approval_block": block,
    }


class PRView(APIView):
    permission_classes = [IsAuthenticated, HasPermission]
    permission_map = {"get": VIEW, "post": CREATE, "put": CREATE}

    def data(self, serializer_class, **kwargs):
        serializer = serializer_class(data=self.request.data, **kwargs)
        serializer.is_valid(raise_exception=True)
        return dict(serializer.validated_data)

    def detail(self, number, status=200):
        return Response(_detail(number, get_current_user(self.request)), status=status)


_LIST_PARAMS = [
    OpenApiParameter(n, str)
    for n in (
        "status",
        "priority",
        "requester",
        "item",
        "date_from",
        "date_to",
        "search",
        "ordering",
        "page",
        "page_size",
    )
]


class Pagination(StandardPagination):
    max_page_size = 1000


def _filtered(q) -> list[dict]:
    """Every filter except status, so the tabs can count."""
    rows = [_row(pr) for pr in selectors.requisitions()]
    search = (q.get("search") or "").strip().lower()
    item = (q.get("item") or "").strip().lower()

    def keep(r):
        day = r["created_at"].date().isoformat()
        text = [r["number"], r["purpose"], r["department"], r["requested_by"], *r["items"]]
        return (
            (not search or any(search in v.lower() for v in text))
            and (not q.get("priority") or r["priority"] == q["priority"])
            and (not q.get("requester") or r["requested_by"] == q["requester"])
            and (not item or any(item in code.lower() for code in r["items"]))
            and (not q.get("date_from") or day >= q["date_from"])
            and (not q.get("date_to") or day <= q["date_to"])
        )

    return [r for r in rows if keep(r)]


class RequisitionListView(PRView):
    @extend_schema(
        tags=["Purchase requisitions"],
        parameters=_LIST_PARAMS,
        responses=s.RequisitionRowSerializer(many=True),
    )
    def get(self, request):
        q = request.query_params
        rows = [r for r in _filtered(q) if not q.get("status") or r["status"] == q["status"]]
        ordering = q.get("ordering") or "-number"
        key = {"requiredBy": "required_by", "estTotal": "est_total"}.get(
            ordering.lstrip("-"), "number"
        )
        rows.sort(key=lambda r: str(r[key] or "") if key != "est_total" else r[key])
        if ordering.startswith("-"):
            rows.reverse()
        paginator = Pagination()
        page = paginator.paginate_queryset(rows, request, view=self)
        return paginator.get_paginated_response(page)

    @extend_schema(
        tags=["Purchase requisitions"],
        request=s.CreateSerializer,
        responses={201: s.RequisitionSerializer},
    )
    def post(self, request):
        """Manual or low-stock requisition."""
        data = self.data(s.CreateSerializer)
        pr = services.create_pr(data.pop("lines"), user=get_current_user(request), **data)
        return self.detail(pr.number, 201)


class OverviewView(PRView):
    @extend_schema(
        tags=["Purchase requisitions"], parameters=_LIST_PARAMS, responses=s.OverviewSerializer
    )
    def get(self, request):
        rows = _filtered(request.query_params)
        counts: dict = {"all": len(rows)}
        for r in rows:
            counts[r["status"]] = counts.get(r["status"], 0) + 1
        every = _filtered({})
        return Response(
            {
                "status_counts": counts,
                "est_value": sum(
                    r["est_total"] for r in rows if r["status"] not in ("CANCELLED", "CLOSED")
                ),
                "requesters": sorted({r["requested_by"] for r in every}),
            }
        )


class FromShortagesView(PRView):
    @extend_schema(
        tags=["Purchase requisitions"],
        parameters=[OpenApiParameter("ids", str)],
        responses=s.ProposedLineSerializer(many=True),
    )
    def get(self, request):
        """Preview of the lines that `ids` (comma separated) would produce."""
        raw = request.query_params.get("ids", "")
        ids = [int(x) for x in raw.split(",") if x.strip().isdigit()]
        with transaction.atomic():
            groups = services.group_shortages(inventory.claim_shortages(ids))
        return Response(
            [
                {
                    "item_ref": g["item"].ref,
                    "sku": g["item"].code,
                    "name": g["item"].name,
                    "uom": g["uom"],
                    "qty": float(g["qty"]),
                    "required_by": g["required_by"],
                    "sources": sorted({x.source_id for x in g["shortages"]}),
                }
                for g in groups
            ]
        )

    @extend_schema(
        tags=["Purchase requisitions"],
        request=s.FromShortagesSerializer,
        responses={201: s.RequisitionSerializer},
    )
    def post(self, request):
        data = self.data(s.FromShortagesSerializer)
        pr = services.create_pr_from_shortages(
            data.pop("shortage_ids"), user=get_current_user(request), **data
        )
        return self.detail(pr.number, 201)


class RequisitionView(PRView):
    @extend_schema(tags=["Purchase requisitions"], responses=s.RequisitionSerializer)
    def get(self, request, number):
        return self.detail(number)

    @extend_schema(
        tags=["Purchase requisitions"],
        request=s.UpdateSerializer,
        responses=s.RequisitionSerializer,
    )
    def put(self, request, number):
        services.update_pr(number, user=get_current_user(request), **self.data(s.UpdateSerializer))
        return self.detail(number)


class _ActionView(PRView):
    input_class = s.VersionSerializer

    def run(self, number, user, data):
        raise NotImplementedError

    def post(self, request, number):
        self.run(number, get_current_user(request), self.data(self.input_class))
        return self.detail(number)


def _schema(request_serializer):
    return extend_schema(
        tags=["Purchase requisitions"],
        request=request_serializer,
        responses=s.RequisitionSerializer,
    )


@_schema(s.VersionSerializer)
class SubmitView(_ActionView):
    def run(self, number, user, data):
        services.submit_pr(number, user=user, **data)


@_schema(s.VersionSerializer)
class ApproveView(_ActionView):
    # `approval_block` decides who may approve; reading the document is the entry ticket.
    permission_map = {"post": VIEW}

    def run(self, number, user, data):
        services.approve_pr(number, user=user, **data)


@_schema(s.RejectSerializer)
class RejectView(_ActionView):
    permission_map = {"post": VIEW}
    input_class = s.RejectSerializer

    def run(self, number, user, data):
        if not any(has_permission(user, code) for code in APPROVE):
            raise DomainError(
                "You cannot reject requisitions.", code="permission_denied", status_code=403
            )
        services.reject_pr(number, user=user, **data)


@_schema(s.VersionSerializer)
class CancelView(_ActionView):
    def run(self, number, user, data):
        services.cancel_pr(number, user=user, **data)


@_schema(s.LockInsteadSerializer)
class LockInsteadView(_ActionView):
    input_class = s.LockInsteadSerializer

    def run(self, number, user, data):
        if not has_permission(user, "inventory.lock"):
            raise DomainError("You cannot lock stock.", code="permission_denied", status_code=403)
        services.lock_instead(number, data.pop("line_id"), user=user, **data)


def _draft_row(line) -> dict:
    return {
        "id": line.pk,
        "number": line.requisition.number,
        "status": line.requisition.status,
        "version": line.requisition.version,
        "item_ref": line.item.ref,
        "sku": line.item.code,
        "name": line.item.name,
        "qty": float(line.qty),
        "uom": line.uom,
        "required_by": line.required_by,
        "sources": [
            {
                "source_type": x.source_type,
                "source_id": x.source_id,
                "source_line_id": x.source_line_id,
                "qty": float(x.qty),
            }
            for x in line.sources.all()
        ],
    }


class DraftRequestsView(PRView):
    @extend_schema(tags=["Purchase requisitions"], responses=s.DraftLineSerializer(many=True))
    def get(self, request):
        return Response([_draft_row(x) for x in selectors.draft_requests()])


@_schema(s.VersionSerializer)
class DraftApproveView(_ActionView):
    permission_map = {"post": VIEW}

    def run(self, number, user, data):
        if not any(has_permission(user, code) for code in APPROVE):
            raise DomainError(
                "You cannot approve requisitions.", code="permission_denied", status_code=403
            )
        services.approve_draft_requisition(number, user=user, **data)


@_schema(s.RejectSerializer)
class DraftRejectView(_ActionView):
    permission_map = {"post": VIEW}
    input_class = s.RejectSerializer

    def run(self, number, user, data):
        if not any(has_permission(user, code) for code in APPROVE):
            raise DomainError(
                "You cannot reject requisitions.", code="permission_denied", status_code=403
            )
        services.reject_draft_requisition(number, user=user, **data)


class DraftMergeView(PRView):
    permission_map = {"post": VIEW}

    @extend_schema(
        tags=["Purchase requisitions"],
        request=s.MergeSerializer,
        responses={201: s.RequisitionSerializer},
    )
    def post(self, request):
        user = get_current_user(request)
        if not any(has_permission(user, code) for code in APPROVE):
            raise DomainError(
                "You cannot merge requisitions.", code="permission_denied", status_code=403
            )
        data = self.data(s.MergeSerializer)
        pr = services.merge_draft_lines(data["line_ids"], user=user)
        return self.detail(pr.number, 201)


class RecheckView(PRView):
    @extend_schema(tags=["Purchase requisitions"], responses=s.RecheckSerializer(many=True))
    def get(self, request, number):
        pr = PurchaseRequisition.objects.filter(number=number).first()
        if pr is None:
            raise DomainError("Unknown requisition.", code="not_found", status_code=404)
        return Response([_numbers(r) for r in services.recheck_stock(pr)])


class LowStockView(PRView):
    @extend_schema(tags=["Purchase requisitions"], responses=s.LowStockSerializer(many=True))
    def get(self, request):
        return Response([_numbers(r) for r in selectors.suggest_low_stock_lines()])


class ItemOptionsView(PRView):
    @extend_schema(tags=["Purchase requisitions"], responses=s.StockItemSerializer(many=True))
    def get(self, request):
        return Response([_numbers(r) for r in selectors.item_options()])
