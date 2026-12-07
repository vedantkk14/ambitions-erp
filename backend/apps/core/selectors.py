from .models import AuditLog


def audit_logs():
    return AuditLog.objects.order_by("-created_at")
