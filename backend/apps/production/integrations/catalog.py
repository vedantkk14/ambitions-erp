"""Read-only catalog boundary; never write catalog rows here.

TODO(catalog owner): item-specific conversions and a location selector.
Existing generic conversions deliberately do not imply a coil weight for an item.
"""

from decimal import Decimal

from rest_framework.exceptions import ValidationError

from apps.catalog import selectors


def items():
    return selectors.list_items().select_related("base_uom", "item_type")


def item(item_id, *, active=False, manufactured=False, component=False):
    row = items().filter(pk=item_id).first()
    if row is None:
        raise ValidationError({"item": "Unknown catalog item."})
    if active and (not row.is_active or not row.item_type.is_active):
        raise ValidationError({"item": f"{row.code} is inactive."})
    if manufactured and not row.item_type.can_produce:
        raise ValidationError({"item": f"{row.code} is not manufactured."})
    if component and not row.item_type.is_stocked:
        raise ValidationError({"component": f"{row.code} is not stockable."})
    return row


def uom(uom_id, *, active=False):
    row = selectors.find_uom(uom_id)
    if row is None or (active and not row.is_active):
        raise ValidationError({"uom": "Unknown or inactive unit of measure."})
    return row


def convert(qty, item_row, from_uom_id, *, active=False):
    source = uom(from_uom_id, active=active)
    value = Decimal(qty)
    # Use the owner's conversion lookup, retaining precision until final rounding.
    if source.pk == item_row.base_uom_id:
        return value
    conversion = selectors.find_conversion(source, item_row.base_uom)
    if conversion is None:
        raise ValidationError(
            {"uom": f"{item_row.code}: cannot convert {source.code} to {item_row.base_uom.code}."}
        )
    return (
        value * conversion.factor
        if conversion.from_uom_id == source.pk
        else value / conversion.factor
    )
