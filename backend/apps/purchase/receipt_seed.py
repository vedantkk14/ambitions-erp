"""Demo receipts: the 1.5 t PVC order received in full, and part of the coil order.

Both wait for inspection. Safe to run again (it does nothing once receipts exist).
"""

from decimal import Decimal

from . import receipt_services
from .models import MaterialReceipt, PurchaseOrder, PurchaseOrderLine


def _line(sku, **po):
    return (
        PurchaseOrderLine.objects.filter(
            is_active=True, item__code=sku, po__status=PurchaseOrder.Status.SENT, **po
        )
        .select_related("po")
        .first()
    )


def _receive(line, qty, user, **header):
    receipt = receipt_services.create_receipt(
        line.po.number,
        {**header, "lines": [{"po_line": line.pk, "qty": qty, "batch": header["supplier_dn_no"]}]},
        user=user,
    )
    receipt_services.post_receipt(receipt.number, version=receipt.version, user=user)


def run(user) -> int:
    if MaterialReceipt.objects.exists():
        return 0
    made = 0
    full = _line("RM-PVC-CMP", po__rfq__title="PVC compound (sample order)")
    if full:
        _receive(full, full.qty, user, supplier_dn_no="DN-88412", vehicle_no="DXB 41276")
        made += 1
    part = _line("RM-COIL-CR12")
    if part:
        _receive(part, Decimal("800"), user, supplier_dn_no="DN-5530", driver="Imran")
        made += 1
    return made
