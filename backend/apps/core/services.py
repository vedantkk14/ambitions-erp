"""Generic write API for lookup models. Other apps call these, never write the tables directly."""

from django.db import IntegrityError, transaction
from django.db.models import Max
from django.db.models.deletion import ProtectedError
from rest_framework import status
from rest_framework.exceptions import PermissionDenied

from . import seed_data
from .exceptions import DomainError
from .models import Country, Currency, Location, StateCounty
from .permissions import get_current_user, has_permission
from .selectors import lookup_usage

# Fields only the dedicated actions may change.
_ACTION_ONLY = {"is_active", "is_default", "sort_order", "is_system", "version", "created_by"}


def _perm(model, action):
    meta = model._meta
    return f"{meta.app_label}.{meta.model_name}.{action}"


def _check(user, model, action):
    if not has_permission(user, _perm(model, action)):
        raise PermissionDenied()


def norm_code(value) -> str:
    return (value or "").strip().upper()


def _duplicate(code):
    return DomainError(
        f'Code "{code}" already exists.',
        code="duplicate_code",
        details={"code": [f'Code "{code}" already exists.']},
        status_code=status.HTTP_400_BAD_REQUEST,
    )


def _system():
    return DomainError(
        "System records cannot be changed this way.", code="system_record", status_code=409
    )


def _conflict():
    return DomainError(
        "This record was changed by someone else. Reload and try again.",
        code="version_conflict",
        status_code=409,
    )


def _lock(instance, version=None):
    """Re-read the row under a lock and check optimistic-concurrency version when given."""
    row = type(instance)._default_manager.select_for_update().get(pk=instance.pk)
    if version is not None and row.version != int(version):
        raise _conflict()
    return row


def _bump(row, fields):
    row.version += 1
    row.save(update_fields=[*fields, "version", "updated_at"])
    return row


def _clear_other_defaults(model, keep_pk=None):
    qs = model._default_manager.filter(is_default=True)
    if keep_pk is not None:
        qs = qs.exclude(pk=keep_pk)
    for row in qs.select_for_update():
        row.is_default = False
        row.version += 1
        row.save(update_fields=["is_default", "version", "updated_at"])


@transaction.atomic
def create_lookup(model, data: dict, *, user=None):
    user = user or get_current_user()
    _check(user, model, "add")
    data = {k: v for k, v in data.items() if k not in {"version", "is_system", "created_by"}}
    code = norm_code(data.pop("code", ""))
    if model._default_manager.filter(code__iexact=code).exists():
        raise _duplicate(code)
    wants_default = bool(data.pop("is_default", False))
    if "sort_order" not in data:
        top = model._default_manager.aggregate(m=Max("sort_order"))["m"]
        data["sort_order"] = (top or 0) + 10 if top is not None else 0
    if not model._default_manager.filter(is_default=True).exists():
        wants_default = True
    if wants_default:
        data["is_active"] = True
        _clear_other_defaults(model)
    try:
        with transaction.atomic():
            return model._default_manager.create(
                code=code, is_default=wants_default, created_by=user, **data
            )
    except IntegrityError as exc:
        raise _duplicate(code) from exc


@transaction.atomic
def update_lookup(instance, data: dict, *, version=None, user=None):
    model = type(instance)
    user = user or get_current_user()
    _check(user, model, "change")
    row = _lock(instance, version)
    data = {k: v for k, v in data.items() if k not in _ACTION_ONLY}
    usage_total = None
    for field in model.protected_fields:
        if field not in data:
            continue
        new = norm_code(data[field]) if field == "code" else data[field]
        if new == getattr(row, field):
            data.pop(field)
            continue
        if row.is_system:
            raise DomainError(
                f"The {field} of a system record cannot be changed.",
                code="system_record",
                details={field: ["System record."]},
            )
        if field == "code":
            if model._default_manager.filter(code__iexact=new).exclude(pk=row.pk).exists():
                raise _duplicate(new)
            if usage_total is None:
                usage_total = lookup_usage(model, row.pk)["total"]
            if usage_total:
                raise DomainError(
                    f"Code is locked: used in {usage_total} record(s).",
                    code="in_use",
                    details={"code": ["Code is locked once used."]},
                )
            data[field] = new
    for key, value in data.items():
        setattr(row, key, value)
    try:
        with transaction.atomic():
            return _bump(row, list(data))
    except IntegrityError as exc:
        raise _duplicate(data.get("code", row.code)) from exc


@transaction.atomic
def set_active(instance, active: bool, *, version=None, user=None):
    model = type(instance)
    user = user or get_current_user()
    _check(user, model, "change")
    row = _lock(instance, version)
    if row.is_active == active:
        return row
    if not active:
        if row.is_system:
            raise _system()
        if row.is_default:
            raise DomainError(
                "Choose another default before deactivating this one.",
                code="default_required",
                status_code=409,
            )
    row.is_active = active
    return _bump(row, ["is_active"])


@transaction.atomic
def set_default(instance, *, version=None, user=None):
    model = type(instance)
    user = user or get_current_user()
    _check(user, model, "change")
    row = _lock(instance, version)
    if not row.is_active:
        raise DomainError(
            "An inactive record cannot be the default.", code="inactive_default", status_code=409
        )
    if row.is_default:
        return row
    _clear_other_defaults(model, keep_pk=row.pk)
    row.is_default = True
    return _bump(row, ["is_default"])


@transaction.atomic
def reorder(model, ids: list[int], *, user=None):
    user = user or get_current_user()
    _check(user, model, "change")
    rows = {r.pk: r for r in model._default_manager.select_for_update().filter(pk__in=ids)}
    if len(set(ids)) != len(ids) or len(rows) != len(ids):
        raise DomainError("Unknown or repeated ids.", code="validation_error", status_code=400)
    for position, pk in enumerate(ids):
        row = rows[pk]
        if row.sort_order != position * 10:
            row.sort_order = position * 10
            _bump(row, ["sort_order"])
    return model._default_manager.all()


@transaction.atomic
def delete_lookup(instance, *, version=None, user=None):
    model = type(instance)
    user = user or get_current_user()
    _check(user, model, "delete")
    row = _lock(instance, version)
    if row.is_system:
        raise _system()
    if row.is_default:
        raise DomainError(
            "Choose another default before deleting this one.",
            code="default_required",
            status_code=409,
        )
    usage = lookup_usage(model, row.pk)
    if usage["total"]:
        raise DomainError(
            f"In use by {usage['total']} record(s); deactivate it instead.",
            code="in_use",
            details=usage,
        )
    try:
        row.delete()
    except ProtectedError as exc:
        raise DomainError("In use; deactivate it instead.", code="in_use") from exc


@transaction.atomic
def seed_lookups(model, rows: list[dict]) -> int:
    """Idempotent: match by code, create what is missing, never overwrite user edits."""
    created = 0
    has_default = model._default_manager.filter(is_default=True).exists()
    for position, spec in enumerate(rows):
        spec = dict(spec)
        code = norm_code(spec.pop("code"))
        want_default = spec.pop("is_default", False) and not has_default
        existing = model._default_manager.filter(code__iexact=code).first()
        if existing:
            if spec.get("is_system") and not existing.is_system:
                existing.is_system = True
                _bump(existing, ["is_system"])
            continue
        model._default_manager.create(
            code=code, sort_order=position * 10, is_default=want_default, **spec
        )
        has_default = has_default or want_default
        created += 1
    return created


@transaction.atomic
def seed_masters() -> dict:
    """Currencies, countries, states and locations."""
    counts = {
        "currencies": seed_lookups(
            Currency,
            [
                {
                    "code": code,
                    "name": name,
                    "symbol": symbol,
                    "rate_to_aed": rate,
                    "rate_updated_at": seed_data.RATES_AS_OF,
                    "is_default": code == "AED",
                    "is_system": code == "AED",
                }
                for code, name, symbol, rate in seed_data.CURRENCIES
            ],
        )
    }
    currencies = {c.code: c for c in Currency.objects.all()}
    counts["countries"] = seed_lookups(
        Country,
        [
            {
                "code": code,
                "name": name,
                "capital": capital,
                "dial_code": dial,
                "internet_code": tld,
                "currency": currencies.get(currency),
                "is_default": code == "AE",
            }
            for code, name, capital, dial, tld, currency in seed_data.COUNTRIES
        ],
    )
    countries = {c.code: c for c in Country.objects.all()}
    counts["states"] = seed_lookups(
        StateCounty,
        [
            {
                "code": f"{code}-{name.replace(' ', '-')}",
                "name": name,
                "country": countries[code],
                "is_default": name == "DUBAI",
            }
            for code, names in seed_data.STATES.items()
            if code in countries
            for name in names
        ],
    )
    counts["locations"] = seed_lookups(
        Location,
        [
            {
                "code": code,
                "name": name,
                "location_type": kind,
                "location_number": number,
                "is_active": active,
                "company_name": company,
                "is_default": code == "DXB-ORG",
            }
            for code, name, kind, number, active, company in seed_data.LOCATIONS
        ],
    )
    return counts
