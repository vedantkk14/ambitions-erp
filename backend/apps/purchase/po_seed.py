"""Demo purchase orders: sent and amended, overdue, waiting for approval, and cancelled.

Also leaves the 1.5 t PVC RFQ evaluated, ready for "Create POs".

Sends no email; safe to run again (it does nothing once orders exist).
"""

from datetime import timedelta
from decimal import Decimal

from django.utils import timezone

from . import po_services, rfq_seed, rfq_services
from .models import RFQ, PurchaseOrder, RFQSupplier, Supplier

PVC = rfq_seed.PVC
D = Decimal


def _fresh(po):
    return PurchaseOrder.objects.get(pk=po.pk)


def _approve(po, approver):
    po = _fresh(po)
    po_services.submit_po(po.number, version=po.version, user=None)
    po = _fresh(po)
    return po_services.approve_po(po.number, version=po.version, user=approver)


def _pick(rfq, entry):
    line = rfq.lines.get()
    return {"rfq_line": line.pk, "rfq_supplier": entry.pk, "qty": D("1500"), "reason": "On time"}


def _direct(items, sku, qty, supplier, price, reason, today, days):
    """A requisition line bought straight from one supplier, priced and dated."""
    line = rfq_seed._approved_line(items[sku], qty, today + timedelta(days=days), reason)
    po = po_services.create_po_direct([line.pk], supplier.code, reason, user=None)
    row = po.lines.get()
    return po_services.update_po(
        po.number,
        {"lines": [{"id": row.pk, "unit_price": price}]},
        version=po.version,
        user=None,
    )


def _backdate(po, day):
    po = _fresh(po)
    po.expected_delivery = day
    po.save(update_fields=["expected_delivery"])
    for line in po.lines.all():
        line.expected_delivery = day
        line.save(update_fields=["expected_delivery"])


def _evaluate_demo_rfq(suppliers):
    """Al Noor wins the seeded 1.5 t RFQ: on time, though not the cheapest."""
    rfq = RFQ.objects.filter(title="PVC compound 1.5 t", status=RFQ.Status.ALL_RECEIVED).first()
    if rfq is None or "SUP-0001" not in suppliers:
        return
    entry = RFQSupplier.objects.get(rfq=rfq, supplier=suppliers["SUP-0001"])
    rfq_services.select_winners(rfq.number, [_pick(rfq, entry)], version=rfq.version)


def run(approver) -> int:
    if approver is None or PurchaseOrder.objects.exists():
        return 0
    suppliers = {s.code: s for s in Supplier.objects.all()}
    items = {x["sku"]: x["item_ref"] for x in rfq_seed._item_options()}
    needed = ("SUP-0001", "SUP-0006")
    if PVC not in items or any(code not in suppliers for code in needed):
        return 0
    today = timezone.localdate()
    made = 0
    _evaluate_demo_rfq(suppliers)

    # An RFQ that is already decided: Al Noor wins 1.5 t of PVC; ordered, approved, sent, amended.
    line = rfq_seed._approved_line(items[PVC], "1500", today + timedelta(days=11), "PVC sample run")
    rfq, entries = rfq_seed._rfq(
        line, "PVC compound (sample order)", ["SUP-0001"], suppliers, today + timedelta(days=1)
    )
    rfq_seed._quote(
        rfq, entries["SUP-0001"], currency="AED", price=5200, quote_date=today,
        valid_until=today + timedelta(days=30),
    )  # fmt: skip
    rfq.refresh_from_db()
    entry = RFQSupplier.objects.get(rfq=rfq, supplier=suppliers["SUP-0001"])
    rfq_services.select_winners(
        rfq.number,
        [_pick(rfq, entry)],
        version=rfq.version,
    )  # fmt: skip
    rfq.refresh_from_db()
    po = po_services.create_pos_from_rfq(rfq.number, version=rfq.version, user=None)[0]
    po = _approve(po, approver)
    po, _ = po_services.send_po(po.number, version=po.version, user=approver, notify=False)
    row = po.lines.get()
    po_services.amend_po(
        po.number,
        {"lines": [{"id": row.pk, "unit_price": 510_000}]},
        "Supplier agreed a better price",
        version=po.version,
        user=approver,
    )
    made += 1

    # Overdue: sent two weeks ago and nothing has arrived.
    overdue = _direct(
        items, "RM-COIL-CR12", "2000", suppliers["SUP-0006"], 310, "Coil for urgent job", today, 5
    )
    overdue = _approve(overdue, approver)
    overdue, _ = po_services.send_po(
        overdue.number, version=overdue.version, user=approver, notify=False
    )
    _backdate(overdue, today - timedelta(days=3))
    made += 1

    # Waiting for approval.
    if "CNS-STRETCH" in items:
        waiting = _direct(
            items,
            "CNS-STRETCH",
            "300",
            suppliers["SUP-0006"],
            1200,
            "Stretch film restock",
            today,
            9,
        )
        po_services.submit_po(waiting.number, version=waiting.version, user=None)
        made += 1

    # Cancelled before it went anywhere.
    cancelled = _direct(
        items,
        "RM-COIL-CR12",
        "500",
        suppliers["SUP-0006"],
        305,
        "Duplicate coil request",
        today,
        12,
    )
    po_services.cancel_po(
        cancelled.number, "Raised twice by mistake", version=cancelled.version, user=approver
    )
    made += 1
    return made
