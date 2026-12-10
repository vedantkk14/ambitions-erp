"""Demo requisitions, one per status. Runs after the inventory seed; does nothing twice."""

from datetime import timedelta
from decimal import Decimal

from django.db import models, transaction
from django.utils import timezone

ORDER = 30


@transaction.atomic
def run(ctx):
    from apps.inventory import services as inventory
    from apps.inventory.temp_mr.seed import process_temp_request

    from . import inspection_seed, po_seed, receipt_seed, rfq_seed, selectors, services
    from .models import PurchaseRequisition

    if PurchaseRequisition.objects.exists():
        user = getattr(ctx, "user", None)
        made = rfq_seed.run() + po_seed.run(user) + receipt_seed.run(user)
        made += inspection_seed.run(user)
        return {"created": made, "updated": 0}
    refs = [x["item_ref"] for x in selectors.item_options()]
    if not refs:
        return {"created": 0, "updated": 0}

    for setting in list(selectors.stock.stock_levels()):
        if setting.max_level is None:
            inventory.set_max_level(item_ref=setting.item.ref, max_level=setting.reorder_level * 2)

    today = timezone.localdate()

    def manual(ref, qty, rate, purpose, days=21, **extra):
        line = {
            "item_ref": ref,
            "qty": Decimal(qty),
            "est_rate": rate,
            "required_by": today + timedelta(days=days),
            **extra,
        }
        return services.create_pr([line], purpose=purpose, department="Production")

    def force(pr, status, **fields):
        """Demo history without inventing approver accounts."""
        pr.status = status
        for name, value in fields.items():
            setattr(pr, name, value)
        pr.save()

    made = []
    # The 4 t needed / 3 t free request: 1 t short, bought as 1.5 t, waiting for approval.
    shortage_ids = process_temp_request("TEMP-MR-1002")
    if shortage_ids:
        pr = services.create_pr_from_shortages(
            shortage_ids, purpose="Wire rod for fence order", department="Production"
        )
        line = pr.lines.get()
        pr = services.update_pr(
            pr.number,
            version=pr.version,
            lines=[{"id": line.pk, "qty": Decimal("1500"), "est_rate": 285}],
        )
        made.append(services.submit_pr(pr.number, version=pr.version))
    process_temp_request("TEMP-MR-1003")  # leaves a shortage on Pending Purchase

    low = selectors.suggest_low_stock_lines()[:2]
    if low:
        made.append(
            services.create_pr(
                [{"item_ref": x["item_ref"], "qty": x["qty"], "source": "LOW_STOCK"} for x in low],
                purpose="Replenish low stock",
                department="Stores",
            )
        )
    approved = manual(refs[0], "500", 320, "Maintenance stock")
    force(approved, "APPROVED", approved_at=timezone.now(), submitted_at=timezone.now())
    rejected = manual(refs[1 % len(refs)], "2000", 410, "Extra buffer stock")
    force(
        rejected,
        "REJECTED",
        submitted_at=timezone.now(),
        rejected_at=timezone.now(),
        reject_reason="Buffer is already enough for this month.",
    )
    services._event(rejected, "Rejected", None, rejected.reject_reason)
    cancelled = manual(refs[2 % len(refs)], "50", None, "Duplicate request")
    services.cancel_pr(cancelled.number, version=cancelled.version)
    # Ordering arrives in Stage 5; these only show how those statuses look.
    for status, ordered, purpose in (
        ("PARTIALLY_ORDERED", "40", "Quarterly consumables"),
        ("ORDERED", "100", "Zinc top-up"),
        ("CLOSED", "100", "Last month's fasteners"),
    ):
        pr = manual(refs[3 % len(refs)], "100", 150, purpose)
        pr.lines.update(qty_ordered=Decimal(ordered), version=models.F("version") + 1)
        force(pr, status, submitted_at=timezone.now(), approved_at=timezone.now())

    user = getattr(ctx, "user", None)
    made_rfqs = rfq_seed.run() + po_seed.run(user) + receipt_seed.run(user)
    made_rfqs += inspection_seed.run(user)
    return {"created": PurchaseRequisition.objects.count() + made_rfqs, "updated": 0}
