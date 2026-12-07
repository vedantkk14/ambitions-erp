"""Future seed data: warehouses, locations, opening stock and reservations."""

ORDER = 20


def run(ctx):
    """Inventory owner supplies idempotent seeds when its models exist."""
    return {"created": 0, "updated": 0}
