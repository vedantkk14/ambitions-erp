"""Suppliers and the item–supplier mapping: every write goes through here."""

from django.apps import apps
from django.db import connection, transaction
from django.utils import timezone

from apps.catalog.models import Item
from apps.core.exceptions import DomainError, VersionConflict
from apps.core.models import Currency

from .models import ItemSupplier, RFQSupplier, Supplier, SupplierEvent

Status = Supplier.Status


def _error(message, code, status_code=400, fields=None):
    return DomainError(
        message, code=code, status_code=status_code, details={"fields": fields} if fields else None
    )


def _event(supplier, action, user, note=""):
    SupplierEvent.objects.create(supplier=supplier, action=action[:160], note=note[:500], by=user)


def _locked(code, version=None) -> Supplier:
    supplier = Supplier.objects.select_for_update().filter(code=code, is_active=True).first()
    if supplier is None:
        raise _error("Unknown supplier.", "not_found", 404)
    if version is not None and supplier.version != version:
        raise VersionConflict(supplier.version)
    return supplier


def _currency(code) -> Currency:
    found = Currency.objects.filter(code__iexact=code or "", is_active=True).first()
    if found is None:
        raise _error(
            f"Unknown currency {code}.", "unknown_currency", fields={"currency": "v.required"}
        )
    return found


def _next_code() -> str:
    """SUP-0001 style; the lock keeps two creators from taking the same number."""
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(%s)", [7_340_001])
    highest = 0
    for code in Supplier.objects.filter(code__startswith="SUP-").values_list("code", flat=True):
        tail = code[4:]
        highest = max(highest, int(tail) if tail.isdigit() else 0)
    return f"SUP-{highest + 1:04d}"


def _checked(data, *, exclude=None) -> dict:
    """Rules shared by create and update. Returns the model fields."""
    if data["status"] != Status.ACTIVE and not data.get("status_reason", "").strip():
        raise _error("Say why.", "reason_required", fields={"status_reason": "v.reasonRequired"})
    contacts = data.get("contacts", [])
    if sum(1 for c in contacts if c.get("primary")) > 1:
        raise _error(
            "One primary contact only.", "one_primary", fields={"contacts": "v.onePrimary"}
        )
    trn = (data.get("trn") or "").strip()
    if data.get("country") == "United Arab Emirates" and not trn:
        raise _error("A UAE supplier needs a TRN.", "trn_required", fields={"trn": "v.trnUae"})
    if trn and Supplier.objects.filter(trn=trn).exclude(pk=exclude).exists():
        raise _error(
            "That TRN belongs to another supplier.",
            "duplicate_trn",
            fields={"trn": "v.trnDuplicate"},
        )
    fields = {
        k: data[k]
        for k in (
            "name", "type", "categories", "country", "city", "address", "trade_licence_no",
            "trade_licence_expiry", "payment_terms", "lead_time_days", "status", "status_reason",
        )
        if k in data
    }  # fmt: skip
    fields["trn"] = trn
    fields["currency"] = _currency(data["currency"])
    fields["contacts"] = [{**c, "id": c.get("id") or f"c{i + 1}"} for i, c in enumerate(contacts)]
    fields["documents"] = [
        {**d, "id": d.get("id") or f"d{i + 1}", "expiry": d["expiry"].isoformat()}
        for i, d in enumerate(data.get("documents", []))
    ]
    fields["status_reason"] = "" if data["status"] == Status.ACTIVE else data["status_reason"]
    # Mail goes to the primary contact, else the first with an address.
    ranked = sorted(contacts, key=lambda c: not c.get("primary"))
    fields["email"] = next((c["email"] for c in ranked if c.get("email")), "")
    return fields


def _apply_bank(supplier, bank):
    supplier.bank_name = bank.get("bank_name", "")
    supplier.bank_account_name = bank.get("account_name", "")
    supplier.bank_iban = bank.get("iban", "")
    supplier.bank_swift = bank.get("swift", "")


@transaction.atomic
def create_supplier(data, *, bank_allowed=False, user=None) -> Supplier:
    fields = _checked(data)
    supplier = Supplier(code=_next_code(), created_by=user, updated_by=user, **fields)
    if bank_allowed and data.get("bank"):
        _apply_bank(supplier, data["bank"])
    supplier.save(user=user)
    _event(supplier, "Created", user)
    return supplier


@transaction.atomic
def update_supplier(
    code, data, *, version, status_allowed=False, bank_allowed=False, user=None
) -> Supplier:
    supplier = _locked(code, version)
    if data["status"] != supplier.status and not status_allowed:
        raise _error("You cannot change the status.", "forbidden", 403)
    fields = _checked(data, exclude=supplier.pk)
    changed = fields["status"] != supplier.status
    for key, value in fields.items():
        setattr(supplier, key, value)
    if bank_allowed and "bank" in data:
        _apply_bank(supplier, data["bank"] or {})
    supplier.save(user=user)
    _event(
        supplier,
        f"Status → {supplier.get_status_display()}" if changed else "Updated",
        user,
        supplier.status_reason if changed else "",
    )
    return supplier


@transaction.atomic
def set_status(code, status, reason, *, version, user=None) -> Supplier:
    supplier = _locked(code, version)
    if status != Status.ACTIVE and not reason.strip():
        raise _error("Say why.", "reason_required", fields={"status_reason": "v.reasonRequired"})
    supplier.status = status
    supplier.status_reason = "" if status == Status.ACTIVE else reason.strip()
    supplier.save(user=user)
    _event(supplier, f"Status → {supplier.get_status_display()}", user, supplier.status_reason)
    return supplier


def is_used(supplier) -> bool:
    """On an RFQ or a purchase order, so it must be kept for the record."""
    if RFQSupplier.objects.filter(supplier=supplier).exists():
        return True
    try:
        orders = apps.get_model("purchase", "PurchaseOrder")
    except LookupError:
        return False
    return orders.objects.filter(supplier=supplier).exists()


@transaction.atomic
def delete_supplier(code, *, user=None) -> None:
    """Unused suppliers are retired (never hard-deleted); used ones must be put on hold instead."""
    supplier = _locked(code)
    if is_used(supplier):
        raise _error(
            "This supplier is on RFQs or purchase orders. Put it on hold instead.",
            "supplier_in_use",
            409,
        )
    supplier.is_active = False
    supplier.save(user=user)
    for mapping in ItemSupplier.objects.filter(supplier=supplier, is_active=True):
        mapping.is_active = mapping.preferred = False
        mapping.save(user=user)
    _event(supplier, "Deleted", user)


# ---------- item–supplier mapping ----------


def _mapping_fields(data) -> dict:
    supplier = Supplier.objects.filter(code=data["supplier_id"], is_active=True).first()
    item = Item.objects.filter(ref=data["item_id"], is_active=True).first()
    if item is None:
        raise _error("Unknown item.", "unknown_item", fields={"item_id": "v.itemUnknown"})
    if supplier is None:
        raise _error(
            "Unknown supplier.", "unknown_supplier", fields={"supplier_id": "v.supplierUnknown"}
        )
    if supplier.status == Status.BLACKLISTED:
        raise _error(
            "That supplier is blacklisted.",
            "blacklisted",
            fields={"supplier_id": "v.supplierBlacklisted"},
        )
    return {
        "item": item,
        "supplier": supplier,
        "currency": _currency(data["currency"]) if data.get("currency") else supplier.currency,
    }


def check_mapping(data, exclude=None) -> dict:
    """The rules for one mapping row; returns its resolved item, supplier and currency."""
    found = _mapping_fields(data)
    clash = ItemSupplier.objects.filter(
        item=found["item"], supplier=found["supplier"], is_active=True
    )
    if clash.exclude(pk=exclude).exists():
        raise _error(
            "That pair is already mapped.",
            "duplicate_pair",
            fields={"supplier_id": "v.duplicatePair"},
        )
    return found


def _settle_preferred(mapping, user):
    """Exactly one preferred supplier per item. Call before saving `mapping`."""
    siblings = ItemSupplier.objects.select_for_update().filter(item=mapping.item, is_active=True)
    siblings = siblings.exclude(pk=mapping.pk)
    if mapping.preferred:
        for other in siblings.filter(preferred=True):
            other.preferred = False
            other.save(user=user)
    elif not siblings.filter(preferred=True).exists():
        mapping.preferred = True


def _save_mapping(mapping, data, found, *, price_allowed, user):
    mapping.item, mapping.supplier, mapping.currency = (
        found["item"],
        found["supplier"],
        found["currency"],
    )
    mapping.supplier_item_code = data.get("supplier_item_code", "")
    mapping.purchase_uom = data["purchase_uom"]
    mapping.conversion = data["conversion"]
    mapping.moq = data.get("moq")
    mapping.lead_time_days = data.get("lead_time_days")
    mapping.valid_till = data.get("valid_till")
    mapping.preferred = data.get("preferred", False)
    if price_allowed and "last_price" in data:
        mapping.last_price = data["last_price"]
    mapping.is_active = True
    _settle_preferred(mapping, user)
    mapping.save(user=user)
    return mapping


@transaction.atomic
def create_mapping(data, *, price_allowed=False, user=None) -> ItemSupplier:
    found = check_mapping(data)
    # A pair that was removed earlier comes back rather than clashing with its old row.
    mapping = ItemSupplier.objects.filter(item=found["item"], supplier=found["supplier"]).first()
    mapping = mapping or ItemSupplier(created_by=user)
    return _save_mapping(mapping, data, found, price_allowed=price_allowed, user=user)


@transaction.atomic
def update_mapping(pk, data, *, version, price_allowed=False, user=None) -> ItemSupplier:
    mapping = ItemSupplier.objects.select_for_update().filter(pk=pk, is_active=True).first()
    if mapping is None:
        raise _error("Unknown mapping.", "not_found", 404)
    if mapping.version != version:
        raise VersionConflict(mapping.version)
    found = check_mapping(data, exclude=pk)
    return _save_mapping(mapping, data, found, price_allowed=price_allowed, user=user)


@transaction.atomic
def set_preferred(pk, *, user=None) -> ItemSupplier:
    mapping = ItemSupplier.objects.select_for_update().filter(pk=pk, is_active=True).first()
    if mapping is None:
        raise _error("Unknown mapping.", "not_found", 404)
    mapping.preferred = True
    _settle_preferred(mapping, user)
    mapping.save(user=user)
    return mapping


@transaction.atomic
def delete_mapping(pk, *, user=None) -> None:
    mapping = ItemSupplier.objects.select_for_update().filter(pk=pk, is_active=True).first()
    if mapping is None:
        raise _error("Unknown mapping.", "not_found", 404)
    mapping.is_active = False
    mapping.preferred = False
    mapping.save(user=user)
    nxt = ItemSupplier.objects.filter(item=mapping.item, is_active=True).order_by("id").first()
    if (
        nxt
        and not ItemSupplier.objects.filter(
            item=mapping.item, is_active=True, preferred=True
        ).exists()
    ):
        nxt.preferred = True
        nxt.save(user=user)


def validate_rows(rows) -> list[dict]:
    """Per-row errors for bulk add and CSV import, without saving."""
    seen, result = set(), []
    for row in rows:
        errors = {}
        try:
            check_mapping(row)
        except DomainError as exc:
            errors = (exc.extra or {}).get("fields", {"item_id": exc.message})
        key = (row.get("item_id"), row.get("supplier_id"))
        if key in seen:
            errors["supplier_id"] = "v.duplicateInFile"
        seen.add(key)
        result.append(errors)
    return result


@transaction.atomic
def bulk_create(rows, *, price_allowed=False, user=None) -> int:
    errors = validate_rows(rows)
    if any(errors):
        raise _error("Some rows have errors; nothing was saved.", "invalid_rows", fields=None)
    for row in rows:
        create_mapping(row, price_allowed=price_allowed, user=user)
    return len(rows)


def today():
    return timezone.localdate()
