"""Public write API of this module.

Other apps may ONLY call functions from here, never write to this app's tables directly.
Generic master operations (create/update/activate/default/reorder/delete) live in core.services.
"""

from django.db import IntegrityError, transaction
from rest_framework import status
from rest_framework.exceptions import PermissionDenied

from apps.core.auth import has_permission
from apps.core.exceptions import DomainError
from apps.core.selectors import lookup_usage
from apps.core.services import seed_lookups

from .models import Item, ItemType, MaterialType, StorageCondition, UnitOfMeasure, UomConversion
from .selectors import find_conversion


def _pair_error():
    return DomainError(
        "A conversion between these two units already exists.",
        code="duplicate_pair",
        details={"to_uom": ["A conversion between these two units already exists."]},
        status_code=status.HTTP_400_BAD_REQUEST,
    )


def _check(user, action):
    if not has_permission(user, f"catalog.uomconversion.{action}"):
        raise PermissionDenied()


@transaction.atomic
def create_conversion(data: dict, *, user=None) -> UomConversion:
    _check(user, "add")
    try:
        with transaction.atomic():
            return UomConversion.objects.create(**data)
    except IntegrityError as exc:
        raise _pair_error() from exc


@transaction.atomic
def update_conversion(instance: UomConversion, data: dict, *, version, user=None):
    _check(user, "change")
    row = UomConversion.objects.select_for_update().get(pk=instance.pk)
    if row.version != int(version):
        raise DomainError(
            "This record was changed by someone else. Reload and try again.",
            code="version_conflict",
        )
    for key, value in data.items():
        setattr(row, key, value)
    row.version += 1
    try:
        with transaction.atomic():
            row.save()
    except IntegrityError as exc:
        raise _pair_error() from exc
    return row


@transaction.atomic
def delete_conversion(instance: UomConversion, *, user=None):
    _check(user, "delete")
    instance.delete()


def _t(code, name, **extra):
    return {"code": code, "name": name, **extra}


ITEM_TYPES = [
    _t(
        "RAW_MATERIAL",
        "Raw Material",
        is_stocked=True,
        can_purchase=True,
        can_sell=False,
        can_produce=False,
    ),
    _t(
        "SEMI_FINISHED",
        "Semi-finished",
        is_stocked=True,
        can_purchase=False,
        can_sell=False,
        can_produce=True,
    ),
    _t(
        "FINISHED_GOOD",
        "Finished Good",
        is_stocked=True,
        can_purchase=False,
        can_sell=True,
        can_produce=True,
        is_default=True,
    ),
    _t(
        "CONSUMABLE",
        "Consumable",
        is_stocked=True,
        can_purchase=True,
        can_sell=False,
        can_produce=False,
    ),
    _t(
        "SPARE_PART",
        "Spare Part",
        is_stocked=True,
        can_purchase=True,
        can_sell=True,
        can_produce=False,
    ),
    _t(
        "PACKAGING",
        "Packaging",
        is_stocked=True,
        can_purchase=True,
        can_sell=False,
        can_produce=False,
    ),
    _t("SERVICE", "Service", is_stocked=False, can_purchase=True, can_sell=True, can_produce=False),
]
MATERIAL_TYPES = [
    _t("GI", "Galvanized Steel (GI)", is_default=True),
    _t("PVC_STEEL", "PVC-coated Steel"),
    _t("MS", "Mild Steel"),
    _t("SS", "Stainless Steel"),
    _t("ALU", "Aluminium"),
    _t("HDPE", "HDPE"),
    _t("PP", "Polypropylene"),
    _t("CONCRETE", "Concrete"),
]
STORAGE_CONDITIONS = [
    _t(
        "INDOOR",
        "Indoor/Covered",
        is_default=True,
        handling_notes="Keep under cover and off the floor.",
    ),
    _t("OUTDOOR_YARD", "Outdoor Yard", handling_notes="Store on pallets or timber bearers."),
    _t("DRY", "Dry Area", handling_notes="Keep dry; avoid contact with water and condensation."),
    _t(
        "NO_SUN",
        "Away from Sunlight",
        handling_notes="Protect from direct sunlight and heat (UV-sensitive material).",
    ),
    _t(
        "HAZARDOUS",
        "Hazardous",
        handling_notes="Segregate; follow the safety data sheet; restricted access.",
    ),
    _t("STACK_LIMIT", "Stack Limit", handling_notes="Do not stack above the marked limit."),
]
_W, _L, _A, _V, _C = "weight", "length", "area", "volume", "count"
UOMS = [
    _t("KG", "Kilogram", symbol="kg", category=_W, decimals=2, is_system=True),
    _t("TON", "Metric Ton", symbol="t", category=_W, decimals=3, is_system=True),
    _t("M", "Metre", symbol="m", category=_L, decimals=2, is_system=True),
    _t("SQM", "Square Metre", symbol="m²", category=_A, decimals=2, is_system=True),
    _t("ROLL", "Roll", symbol="roll", category=_C, decimals=0, is_system=True),
    _t("COIL", "Coil", symbol="coil", category=_C, decimals=0, is_system=True),
    _t("NOS", "Numbers", symbol="nos", category=_C, decimals=0, is_system=True, is_default=True),
    _t("SET", "Set", symbol="set", category=_C, decimals=0, is_system=True),
    _t("BUNDLE", "Bundle", symbol="bdl", category=_C, decimals=0, is_system=True),
    _t("PALLET", "Pallet", symbol="plt", category=_C, decimals=0, is_system=True),
    _t("LTR", "Litre", symbol="L", category=_V, decimals=2, is_system=True),
]


@transaction.atomic
def seed_masters() -> dict[str, int]:
    counts = {
        "item types": seed_lookups(ItemType, ITEM_TYPES),
        "material types": seed_lookups(MaterialType, MATERIAL_TYPES),
        "storage conditions": seed_lookups(StorageCondition, STORAGE_CONDITIONS),
        "units of measure": seed_lookups(UnitOfMeasure, UOMS),
    }
    ton, kg = UnitOfMeasure.objects.get(code="TON"), UnitOfMeasure.objects.get(code="KG")
    if find_conversion(ton, kg) is None:
        UomConversion.objects.create(from_uom=ton, to_uom=kg, factor=1000)
        counts["uom conversions"] = 1
    else:
        counts["uom conversions"] = 0
    counts["items"] = seed_items()
    return counts


def _check_item(user, action):
    if not has_permission(user, f"catalog.item.{action}"):
        raise PermissionDenied()


def _item_duplicate(code):
    return DomainError(
        f'Item code "{code}" already exists.',
        code="duplicate_code",
        details={"code": [f'Item code "{code}" already exists.']},
        status_code=status.HTTP_400_BAD_REQUEST,
    )


def _new_ref(code: str) -> str:
    base = f"i-{code.lower()}"[:56]
    ref, n = base, 1
    while Item.objects.filter(ref=ref).exists():
        n += 1
        ref = f"{base}-{n}"
    return ref


@transaction.atomic
def create_item(data: dict, *, user=None) -> Item:
    _check_item(user, "add")
    data = {k: v for k, v in data.items() if k != "version"}
    data["code"] = data["code"].strip().upper()
    if Item.objects.filter(code__iexact=data["code"]).exists():
        raise _item_duplicate(data["code"])
    return Item.objects.create(ref=_new_ref(data["code"]), **data)


@transaction.atomic
def update_item(instance: Item, data: dict, *, version, user=None) -> Item:
    _check_item(user, "change")
    row = Item.objects.select_for_update().get(pk=instance.pk)
    if row.version != int(version):
        raise DomainError(
            "This record was changed by someone else. Reload and try again.",
            code="version_conflict",
        )
    data = {k: v for k, v in data.items() if k != "version"}
    if "code" in data:
        data["code"] = data["code"].strip().upper()
        if data["code"] != row.code:
            if lookup_usage(Item, row.pk)["total"]:
                raise DomainError(
                    "Code is locked once the item is used.",
                    code="in_use",
                    details={"code": ["Code is locked once used."]},
                )
            if Item.objects.filter(code__iexact=data["code"]).exclude(pk=row.pk).exists():
                raise _item_duplicate(data["code"])
    for key, value in data.items():
        setattr(row, key, value)
    row.version += 1
    row.save()
    return row


@transaction.atomic
def set_item_active(instance: Item, active: bool, *, user=None) -> Item:
    _check_item(user, "change")
    row = Item.objects.select_for_update().get(pk=instance.pk)
    if row.is_active != active:
        row.is_active = active
        row.version += 1
        row.save(update_fields=["is_active", "version", "updated_at"])
    return row


@transaction.atomic
def delete_item(instance: Item, *, user=None) -> None:
    _check_item(user, "delete")
    if lookup_usage(Item, instance.pk)["total"]:
        raise DomainError("This item is used on documents; deactivate it instead.", code="in_use")
    instance.delete()


# ref, code, name, item type, material, uom, storage, price, cost, specification
SEED_ITEMS = [
    (
        "i-clf24",
        "CLF-24",
        "Chain link fence 2.4 m",
        "FINISHED_GOOD",
        "PVC_STEEL",
        "M",
        "OUTDOOR_YARD",
        42,
        31,
        "PVC-coated green, 50x50 mm mesh, 4 mm wire, line posts every 3 m",
    ),
    (
        "i-clf30",
        "CLF-30",
        "Chain link fence 3.0 m",
        "FINISHED_GOOD",
        "GI",
        "M",
        "OUTDOOR_YARD",
        55,
        40,
        "Hot-dip galvanized, 50x50 mm mesh, 4 mm wire, 3 strands barbed wire",
    ),
    (
        "i-wmp20",
        "WMP-20",
        "Welded mesh panel 2.0 x 2.5 m",
        "FINISHED_GOOD",
        "GI",
        "NOS",
        "STACK_LIMIT",
        185,
        128,
        "Galvanized, 75x12.5 mm aperture, 4 mm wire, V-folds",
    ),
    (
        "i-wmp358",
        "WMP-358",
        "358 security mesh panel 2.4 m",
        "FINISHED_GOOD",
        "MS",
        "NOS",
        "STACK_LIMIT",
        340,
        238,
        "76.2x12.7 mm aperture, 4 mm wire, powder coated RAL 6005",
    ),
    (
        "i-pal24",
        "PAL-24",
        "Palisade fence 2.4 m W-section",
        "FINISHED_GOOD",
        "GI",
        "M",
        "OUTDOOR_YARD",
        165,
        118,
        "Triple-pointed pales, hot-dip galvanized, 2.75 m bays",
    ),
    (
        "i-gab211",
        "GAB-211",
        "Gabion basket 2 x 1 x 1 m",
        "FINISHED_GOOD",
        "GI",
        "NOS",
        "OUTDOOR_YARD",
        95,
        64,
        "Hexagonal 80x100 mesh, 2.7 mm Zn-Al wire, PVC coated",
    ),
    (
        "i-gabm",
        "GAB-M",
        "Gabion mattress 3 x 2 x 0.3 m",
        "FINISHED_GOOD",
        "GI",
        "NOS",
        "OUTDOOR_YARD",
        140,
        98,
        "Hexagonal 60x80 mesh, 2.2 mm Zn-Al wire",
    ),
    (
        "i-gte-sld8",
        "GTE-SLD8",
        "Cantilever sliding gate 8 m",
        "FINISHED_GOOD",
        "GI",
        "SET",
        "INDOOR",
        18500,
        12900,
        "Galvanized + powder coated, motor-ready, with guide posts",
    ),
    (
        "i-gte-sw4",
        "GTE-SW4",
        "Double swing gate 4 m",
        "FINISHED_GOOD",
        "GI",
        "SET",
        "INDOOR",
        6200,
        4300,
        "Welded mesh infill, 2.4 m high, lockable drop bolt",
    ),
    (
        "i-gtx200",
        "GTX-200",
        "Non-woven geotextile 200 gsm",
        "FINISHED_GOOD",
        "PP",
        "SQM",
        "NO_SUN",
        "4.80",
        "3.10",
        "Polypropylene, needle-punched, 4 m roll width",
    ),
    (
        "i-ggd40",
        "GGD-40",
        "HDPE biaxial geogrid 40 kN",
        "FINISHED_GOOD",
        "HDPE",
        "SQM",
        "NO_SUN",
        "11.50",
        "7.90",
        "40/40 kN/m, 4 m roll width",
    ),
    (
        "i-ins-clf",
        "INS-CLF",
        "Installation - chain link fence",
        "SERVICE",
        None,
        "M",
        None,
        14,
        9,
        "Post setting, mesh tensioning and line wires",
    ),
    (
        "i-ins-gte",
        "INS-GTE",
        "Installation - gate",
        "SERVICE",
        None,
        "SET",
        None,
        2400,
        1500,
        "Setting out, foundations and commissioning",
    ),
    (
        "i-ftg",
        "CIV-FTG",
        "Concrete footing for posts",
        "FINISHED_GOOD",
        "CONCRETE",
        "NOS",
        "OUTDOOR_YARD",
        65,
        44,
        "C25 concrete, 400x400x600 mm",
    ),
    # Added for production-module demo data (BOM components); @SHRI please review.
    (
        "i-rm-wire-pvc4",
        "RM-WIRE-PVC4",
        "PVC-coated GI wire 4mm",
        "RAW_MATERIAL",
        "PVC_STEEL",
        "KG",
        "INDOOR",
        7.50,
        5.20,
        "4mm diameter, PVC-coated galvanized wire for mesh weaving",
    ),
    (
        "i-rm-wire-gi4",
        "RM-WIRE-GI4",
        "Galvanized wire 4mm",
        "RAW_MATERIAL",
        "GI",
        "KG",
        "INDOOR",
        6.00,
        4.10,
        "4mm diameter hot-dip galvanized wire for mesh weaving",
    ),
    (
        "i-rm-wire-znal27",
        "RM-WIRE-ZNAL27",
        "Zn-Al coated wire 2.7mm",
        "RAW_MATERIAL",
        "GI",
        "KG",
        "INDOOR",
        7.00,
        4.80,
        "2.7mm Zn-Al coated wire for gabion weaving",
    ),
    (
        "i-rm-strap",
        "RM-STRAP",
        "Packaging strap",
        "PACKAGING",
        None,
        "NOS",
        "INDOOR",
        1.00,
        0.60,
        "Polyester strapping for bundling finished goods",
    ),
]


@transaction.atomic
def seed_items() -> int:
    """Starter items, matched by code. Runs after the lookup masters exist."""
    created = 0
    types = {r.code: r for r in ItemType.objects.all()}
    materials = {r.code: r for r in MaterialType.objects.all()}
    uoms = {r.code: r for r in UnitOfMeasure.objects.all()}
    storage = {r.code: r for r in StorageCondition.objects.all()}
    for ref, code, name, kind, material, uom, store, price, cost, spec in SEED_ITEMS:
        if Item.objects.filter(code__iexact=code).exists():
            continue
        Item.objects.create(
            ref=ref,
            code=code,
            name=name,
            specification=spec,
            item_type=types[kind],
            material_type=materials.get(material),
            base_uom=uoms[uom],
            sales_uom=uoms[uom],
            storage_condition=storage.get(store),
            unit_price=price,
            unit_cost=cost,
        )
        created += 1
    return created


@transaction.atomic
def ensure_seed_item(
    *, ref: str, code: str, name: str, item_type: str, uom: str, specification: str = "", cost=0
) -> Item:
    """For other apps' seeds: return the item with this code, creating it if missing."""
    existing = Item.objects.filter(code__iexact=code).first()
    if existing:
        return existing
    unit = UnitOfMeasure.objects.get(code=uom)
    return Item.objects.create(
        ref=ref,
        code=code,
        name=name,
        specification=specification,
        item_type=ItemType.objects.get(code=item_type),
        base_uom=unit,
        sales_uom=unit,
        unit_cost=cost,
    )
