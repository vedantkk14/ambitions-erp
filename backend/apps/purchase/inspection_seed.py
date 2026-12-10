"""Demo inspection data: parameters, one partly rejected delivery and one with goods on hold.

The 1.5 t PVC receipt is left waiting so it can be inspected by hand. Safe to run again.
"""

from datetime import timedelta
from decimal import Decimal

from django.utils import timezone

from apps.catalog import services as catalog
from apps.catalog.models import Item, MaterialType
from apps.core.services import create_lookup

from . import inspection_services, po_seed, po_services, receipt_services, rfq_seed
from .models import Inspection, InspectionParameter, Supplier

D = Decimal
# code, name, material type, unit, min, max
PARAMETERS = (
    ("GI_DIA", "Wire diameter", "GI", "mm", "2.450", "2.550"),
    ("GI_ZINC", "Zinc coating", "GI", "g/m²", "230", None),
    ("GI_TENSILE", "Tensile strength", "GI", "N/mm²", "350", "550"),
    ("PVC_COAT", "PVC coating thickness", "PVC_STEEL", "mm", "0.400", "0.600"),
    ("MS_WALL", "Tube wall thickness", "MS", "mm", "1.800", "2.200"),
)
ITEM_TYPES = {
    "GI": ("RM-GIW-200B", "RM-GIW-250", "RM-GIW-315", "RM-GIW-400"),
    "PVC_STEEL": ("RM-PVC-CMP", "RM-PVC-25B", "RM-PVC-30G"),
    "MS": ("RM-MS-RHS4020", "RM-MS-SQ60"),
}


def _masters(user):
    types = {m.code: m for m in MaterialType.objects.all()}
    for code, name, material, unit, low, high in PARAMETERS:
        if material not in types or InspectionParameter.objects.filter(code=code).exists():
            continue
        data = {
            "code": code,
            "name": name,
            "material_type": types[material],
            "unit": unit,
            "min_value": D(low) if low else None,
            "max_value": D(high) if high else None,
        }
        create_lookup(InspectionParameter, data, user=user)
    for material, codes in ITEM_TYPES.items():
        if material not in types:
            continue
        for item in Item.objects.filter(code__in=codes, material_type__isnull=True):
            catalog.update_item(
                item, {"material_type": types[material]}, version=item.version, user=user
            )


def _received(items, sku, qty, supplier, price, dn, approver):
    """A new order, approved, sent and delivered in full. Returns the posted receipt."""
    today = timezone.localdate()
    po = po_seed._direct(items, sku, qty, supplier, price, "Inspection demo", today, 3)
    po = po_seed._approve(po, approver)
    po, _ = po_services.send_po(po.number, version=po.version, user=approver, notify=False)
    line = po.lines.get()
    receipt = receipt_services.create_receipt(
        po.number,
        {
            "supplier_dn_no": dn,
            "received_at": timezone.now() - timedelta(hours=3),
            "lines": [{"po_line": line.pk, "qty": line.qty, "batch": dn}],
        },
        user=None,
    )
    receipt, _ = receipt_services.post_receipt(receipt.number, version=receipt.version, user=None)
    return receipt


def _inspect(receipt, user, share, reason, key):
    """Accept all but `share` of the delivery, which goes to `key` (rejected or hold)."""
    inspection = inspection_services.start_inspection(receipt.number, user=user)
    line = inspection_services.lines_of(inspection)[0]
    total = line.receipt_line.qty
    part = (total * share).quantize(D("0.001"))
    inspection = inspection_services.update_inspection(
        inspection.number,
        [{"id": line.pk, "qty_accepted": total - part, key: part, "reason": reason}],
        version=inspection.version,
        user=user,
    )
    inspection_services.complete_inspection(
        inspection.number, version=inspection.version, user=user
    )


def run(user) -> int:
    if user is None:
        return 0
    _masters(user)
    if Inspection.objects.exists():
        return 0
    suppliers = {s.code: s for s in Supplier.objects.all()}
    items = {x["sku"]: x["item_ref"] for x in rfq_seed._item_options()}
    if "SUP-0001" not in suppliers or not {"RM-PVC-CMP", "RM-GIW-250"} <= set(items):
        return 0
    supplier = suppliers["SUP-0001"]
    # 1.0 t of PVC: 0.8 accepted, 0.2 rejected, so a return is drafted.
    receipt = _received(items, "RM-PVC-CMP", "1000", supplier, 520, "DN-90001", user)
    _inspect(receipt, user, D("0.2"), "Bags torn and damp", "qty_rejected")
    receipt = _received(items, "RM-GIW-250", "600", supplier, 450, "DN-90002", user)
    _inspect(receipt, user, D("0.25"), "Zinc coating to be re-tested", "qty_hold")
    return 2
