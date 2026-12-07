"""Future seed data: machines, work centres, operators, BOMs and sample work orders."""

ORDER = 50


def run(ctx):
    """Production owner supplies idempotent seeds when its models exist."""
    return {"created": 0, "updated": 0}
