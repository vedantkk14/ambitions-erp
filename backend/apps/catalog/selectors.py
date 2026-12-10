"""Public read helpers (querysets) other apps may use."""

from decimal import Decimal

from django.db.models import Q

from .models import Item, UnitOfMeasure, UomConversion

SIX = Decimal("0.000001")


def find_uom(ref) -> UnitOfMeasure | None:
    """Look a UOM up by numeric id or code."""
    ref = str(ref).strip()
    if not ref:
        return None
    qs = UnitOfMeasure.objects.all()
    if ref.isdigit():
        return qs.filter(pk=int(ref)).first()
    return qs.filter(code__iexact=ref).first()


def find_conversion(a: UnitOfMeasure, b: UnitOfMeasure) -> UomConversion | None:
    return UomConversion.objects.filter(Q(from_uom=a, to_uom=b) | Q(from_uom=b, to_uom=a)).first()


def convert_quantity(qty: Decimal, a: UnitOfMeasure, b: UnitOfMeasure) -> Decimal | None:
    """Convert `qty` from a to b via a direct or inverse conversion; None if none exists."""
    if a.pk == b.pk:
        return qty
    conv = find_conversion(a, b)
    if conv is None:
        return None
    result = qty * conv.factor if conv.from_uom_id == a.pk else qty / conv.factor
    return result.quantize(SIX)


def list_items(search: str = "", is_active: bool | None = None, can_sell: bool | None = None):
    qs = Item.objects.select_related("sales_uom")
    if search:
        qs = qs.filter(Q(code__icontains=search) | Q(name__icontains=search))
    if is_active is not None:
        qs = qs.filter(is_active=is_active)
    if can_sell is not None:
        qs = qs.filter(item_type__can_sell=can_sell)
    return qs


def items_by_ref(refs) -> dict[str, Item]:
    return {item.ref: item for item in Item.objects.filter(ref__in=[r for r in refs if r])}


def stocked_items():
    """Active items whose type is held in stock."""
    return Item.objects.filter(item_type__is_stocked=True, is_active=True).select_related(
        "item_type", "base_uom"
    )


def uoms_by_id(ids) -> dict[int, UnitOfMeasure]:
    return UnitOfMeasure.objects.in_bulk([i for i in ids if i])
