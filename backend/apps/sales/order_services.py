"""Sales order writes. Confirm/cancel/dispatch are the only place stock moves for a sale.

Credit holds, advance payments, invoicing and amendment diffing are not built yet; this
covers the document lifecycle and its real inventory/production integration.
"""

from datetime import date
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import NotFound

from apps.catalog.selectors import items_by_ref, uoms_by_id
from apps.core.exceptions import DomainError
from apps.inventory.selectors import to_base_qty
from apps.production.services import cancel_production_request, create_production_request

from . import quotation_services, selectors
from .integrations import inventory as inventory_integration
from .models import (
    CustomerContact,
    DocumentSequence,
    SalesOrder,
    SalesOrderActivity,
    SalesOrderLine,
)

ZERO = Decimal(0)


def _today() -> date:
    return timezone.localdate()


def _error(message, code="invalid", status=400, details=None):
    return DomainError(message, code=code, status_code=status, details=details)


def _log(order, user_name, action, note=""):
    SalesOrderActivity.objects.create(
        order=order, user_name=user_name, action=action, note=note or ""
    )


def _touch(order):
    order.version += 1
    order.save()


def _next_number() -> str:
    year = _today().year
    row, _ = DocumentSequence.objects.select_for_update().get_or_create(
        key=f"SO-{year}", defaults={"last": 0}
    )
    row.last += 1
    row.save(update_fields=["last"])
    return f"SO-{year}-{row.last:04d}"


def _user_for(actor):
    """The real Django user behind `actor`, for FKs on models other apps write to."""
    if actor.id is None:
        return None
    return get_user_model().objects.filter(pk=actor.id).first()


def get_sales_order(pk, *, lock=False) -> SalesOrder:
    qs = SalesOrder.objects.select_for_update() if lock else selectors.sales_orders()
    order = qs.filter(pk=pk).first() if str(pk).isdigit() else None
    if order is None:
        raise NotFound("This sales order doesn't exist.")
    return order


def _build_lines(order, lines: list[dict]) -> list[SalesOrderLine]:
    items = items_by_ref([line.get("itemId") for line in lines])
    uoms = uoms_by_id([line.get("uomId") for line in lines])
    built = []
    for position, line in enumerate(lines):
        ref, uom_id = line.get("itemId"), line.get("uomId")
        if ref and ref not in items:
            raise _error(f"Line {position + 1}: that item no longer exists.")
        if uom_id and uom_id not in uoms:
            raise _error(f"Line {position + 1}: that unit no longer exists.")
        built.append(
            SalesOrderLine(
                order=order,
                position=position,
                item=items.get(ref),
                description=line["description"],
                uom=uoms.get(uom_id),
                uom_symbol=line["uom"],
                qty=line["qty"],
                unit_price=line["unitPrice"],
                discount_pct=line["discountPct"],
                vat_pct=line["vatPct"],
                unit_cost=line["unitCost"],
            )
        )
    return built


@transaction.atomic
def create_sales_order(data: dict, *, actor) -> SalesOrder:
    if "sales_order.create" not in actor.permissions:
        raise _error("You cannot create sales orders.", code="forbidden", status=403)
    data = dict(data)
    lines = data.pop("lines")
    if not lines:
        raise _error("Add at least one line.", code="no_lines")
    contact_id = data.pop("contact_id", None)
    data["contact"] = None
    if contact_id:
        contact = (
            CustomerContact.objects.filter(pk=contact_id, customer=data["customer"]).first()
            if str(contact_id).isdigit()
            else None
        )
        if contact is None:
            raise _error("That contact doesn't belong to the customer.")
        data["contact"] = contact
    order = SalesOrder.objects.create(number=_next_number(), created_by=actor.id, **data)
    SalesOrderLine.objects.bulk_create(_build_lines(order, lines))
    _log(order, actor.name, "Created sales order")
    if order.quotation_id:
        quotation_services.link_sales_order(
            order.quotation_id, order_id=str(order.pk), order_number=order.number, actor=actor
        )
    return get_sales_order(order.pk)


@transaction.atomic
def confirm_sales_order(pk, *, version, actor) -> SalesOrder:
    if "sales_order.confirm" not in actor.permissions:
        raise _error("You cannot confirm sales orders.", code="forbidden", status=403)
    order = get_sales_order(pk, lock=True)
    if order.version != version:
        raise _error(
            "This order was changed by someone else. Reload to get the latest version.",
            code="version_conflict",
            status=409,
        )
    if order.status != "draft":
        raise _error(
            f"{order.number} is {order.status.replace('_', ' ')}; only a draft can be confirmed.",
            code="invalid_status",
            status=409,
        )
    user = _user_for(actor)
    notes, requested = [], 0
    for line in order.lines.select_related("item", "item__base_uom").all():
        if line.item_id is None:
            continue
        want = to_base_qty(line.item, Decimal(line.qty), line.uom_symbol)
        got = inventory_integration.reserve(
            item_id=line.item_id,
            qty_base=want,
            source_id=order.pk,
            source_line_id=line.pk,
            required_by=order.delivery_date,
            user=user,
        )
        line.reserved_base = got["reserved"]
        line.reservation_ref = got["reservation_ref"]
        shortfall = want - got["reserved"]
        if shortfall > 0:
            result = create_production_request(
                source_type="SO",
                source_id=order.pk,
                source_line_id=line.pk,
                item_id=line.item_id,
                qty=shortfall,
                uom_id=line.item.base_uom_id,
                required_by=order.delivery_date,
                user=user,
            )
            line.production_ref = result.number
            requested += 1
            notes.append(f"{line.description}: {shortfall} short, requested on {result.number}")
        else:
            notes.append(f"{line.description}: reserved {got['reserved']}")
        line.save(update_fields=["reserved_base", "reservation_ref", "production_ref"])
    order.status = "confirmed"
    _touch(order)
    _log(order, actor.name, "Confirmed order", "\n".join(notes) or "Nothing to reserve.")
    return get_sales_order(order.pk)


@transaction.atomic
def cancel_sales_order(pk, *, version, reason, actor) -> SalesOrder:
    if "sales_order.cancel" not in actor.permissions:
        raise _error("You cannot cancel sales orders.", code="forbidden", status=403)
    if not (reason or "").strip():
        raise _error("Give a reason.", code="reason_required")
    order = get_sales_order(pk, lock=True)
    if order.version != version:
        raise _error(
            "This order was changed by someone else. Reload to get the latest version.",
            code="version_conflict",
            status=409,
        )
    if order.lines.filter(dispatched_base__gt=0).exists():
        raise _error(
            "Lines with dispatched goods can't be cancelled.", code="already_dispatched", status=409
        )
    if order.status not in SalesOrder.OPEN:
        raise _error(
            f"{order.number} is {order.status.replace('_', ' ')} and cannot be cancelled.",
            code="invalid_status",
            status=409,
        )
    user = _user_for(actor)
    for line in order.lines.all():
        if line.reservation_ref:
            inventory_integration.release_reservation(
                line.reservation_ref, reason=f"Order {order.number} cancelled: {reason}", user=user
            )
            line.reservation_ref, line.reserved_base = "", ZERO
            line.save(update_fields=["reservation_ref", "reserved_base"])
    cancel_production_request(
        source_type="SO", source_id=order.pk, source_line_id=None, reason=reason, user=user
    )
    order.status, order.close_reason = "cancelled", reason.strip()[:500]
    _touch(order)
    _log(order, actor.name, "Cancelled", order.close_reason)
    return get_sales_order(order.pk)


@transaction.atomic
def dispatch_sales_order(pk, *, version, lines: list[dict], actor) -> SalesOrder:
    """`lines`: `[{"id": line_pk, "qty": Decimal}]` — base-unit quantities to dispatch now."""
    if "sales_order.dispatch" not in actor.permissions:
        raise _error("You cannot dispatch sales orders.", code="forbidden", status=403)
    order = get_sales_order(pk, lock=True)
    if order.version != version:
        raise _error(
            "This order was changed by someone else. Reload to get the latest version.",
            code="version_conflict",
            status=409,
        )
    if order.status not in ("confirmed", "partially_dispatched"):
        raise _error(
            f"{order.number} is {order.status.replace('_', ' ')} and cannot be dispatched.",
            code="invalid_status",
            status=409,
        )
    user = _user_for(actor)
    by_id = {x["id"]: Decimal(str(x["qty"])) for x in lines}
    order_lines = list(order.lines.filter(pk__in=by_id).select_related("item"))
    if len(order_lines) != len(by_id):
        raise _error("One of those lines is not on this order.", code="unknown_line")
    for line in order_lines:
        qty = by_id[line.pk]
        if qty <= 0:
            raise _error(
                f"{line.description}: quantity must be more than 0.", code="invalid_quantity"
            )
        if not line.reservation_ref:
            raise _error(
                f"{line.description}: nothing is reserved for it.", code="nothing_reserved"
            )
        remaining = line.reserved_base - line.dispatched_base
        if qty > remaining:
            raise _error(
                f"{line.description}: only {remaining} is reserved and not yet dispatched.",
                code="over_dispatch",
            )
        inventory_integration.dispatch_goods(
            reservation_ref=line.reservation_ref, qty_base=qty, user=user
        )
        line.dispatched_base += qty
        line.save(update_fields=["dispatched_base"])
    all_lines = list(order.lines.all())
    fully = all(x.dispatched_base >= x.reserved_base and x.reserved_base > 0 for x in all_lines)
    order.status = "dispatched" if fully else "partially_dispatched"
    _touch(order)
    _log(
        order,
        actor.name,
        "Dispatched",
        ", ".join(f"{x.description}: {by_id[x.pk]}" for x in order_lines),
    )
    return get_sales_order(order.pk)
