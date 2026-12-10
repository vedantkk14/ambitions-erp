from django.db.models import F
from django.utils import timezone

from ..models import MachineBooking


def flag_future_bookings(machine, *, user):
    MachineBooking.objects.filter(
        machine=machine,
        is_active=True,
        period__endswith__gt=timezone.now(),
    ).update(
        at_risk=True,
        risk_reason=f"machine unavailable: {machine.code} ({machine.status})",
        version=F("version") + 1,
        updated_at=timezone.now(),
        updated_by=user,
    )
