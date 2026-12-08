"""Production-owned read helpers."""


def machine_status_since(machine):
    return (
        machine.status_logs.filter(ended_at__isnull=True)
        .values_list("started_at", flat=True)
        .first()
        or machine.created_at
    )
