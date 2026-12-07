"""Future seed data: item types, material types, units, storage conditions and items."""

ORDER = 10


def run(ctx):
    """Catalog owner supplies idempotent seeds when its models exist."""
    return {"created": 0, "updated": 0}
