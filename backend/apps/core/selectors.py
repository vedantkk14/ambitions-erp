from django.db.models import Q

from .models import AuditLog


def audit_logs():
    return AuditLog.objects.order_by("-created_at")


def list_lookups(model, search: str | None = None, is_active: bool | None = None):
    qs = model._default_manager.all()
    if search:
        qs = qs.filter(Q(code__icontains=search) | Q(name__icontains=search))
    if is_active is not None:
        qs = qs.filter(is_active=is_active)
    return qs


def _reverse_relations(model):
    for rel in model._meta.get_fields(include_hidden=True):
        if rel.auto_created and not rel.concrete and (rel.one_to_many or rel.one_to_one):
            yield rel


def lookup_usage(model, pk) -> dict:
    """Count records pointing at one lookup row through any reverse FK, however named."""
    used_in = []
    for rel in _reverse_relations(model):
        if rel.related_model is model:
            continue
        count = rel.related_model._default_manager.filter(**{rel.field.name: pk}).count()
        if count:
            meta = rel.related_model._meta
            used_in.append(
                {
                    "model": f"{meta.app_label}.{meta.model_name}",
                    "label": str(meta.verbose_name_plural),
                    "count": count,
                }
            )
    return {"total": sum(u["count"] for u in used_in), "used_in": used_in}


def currency_rates() -> dict:
    """Active currencies as {code: AED per one unit}."""
    from .models import Currency

    rows = Currency.objects.filter(is_active=True).values_list("code", "rate_to_aed")
    return dict(rows)
