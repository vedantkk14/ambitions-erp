"""Public write boundary for security audit records. Never pass secrets as metadata."""

from ipaddress import ip_address

from django.conf import settings

from .models import AuditLog


def client_ip(request):
    if request is None:
        return None
    remote = request.META.get("REMOTE_ADDR", "")
    count = settings.TRUSTED_PROXY_COUNT
    if count > 0:
        chain = request.META.get("HTTP_X_FORWARDED_FOR", "").split(",") + [remote]
        if len(chain) > count:
            remote = chain[-count - 1].strip()
    try:
        return str(ip_address(remote))
    except ValueError:
        return None


def audit(action, actor=None, request=None, target=None, metadata=None):
    return AuditLog.objects.create(
        actor=actor,
        action=action,
        target_type=target._meta.label if target is not None else "",
        target_id=str(target.pk) if target is not None else "",
        ip=client_ip(request),
        user_agent=request.META.get("HTTP_USER_AGENT", "")[:512] if request else "",
        metadata=metadata or {},
    )
