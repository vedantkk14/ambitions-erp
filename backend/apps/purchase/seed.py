"""Future seed data: suppliers, mappings, purchase requests, orders and goods receipts."""

ORDER = 30


def run(ctx):
    """Purchase owner supplies idempotent seeds when its models exist."""
    return {"created": 0, "updated": 0}
