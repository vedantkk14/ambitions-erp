"""Future seed data: customers, enquiries, quotations, sales orders and dispatches."""

ORDER = 40


def run(ctx):
    """Sales owner supplies idempotent seeds when its models exist."""
    return {"created": 0, "updated": 0}
