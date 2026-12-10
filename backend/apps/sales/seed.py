"""Idempotent sales development data, called by seed_dev."""

from . import services

ORDER = 40


def run(ctx):
    counts = services.seed_masters()
    if ctx.options.get("demo"):
        counts["demo quotations"] = services.seed_demo_quotations(user=ctx.user)
    return {"created": sum(counts.values()), "updated": 0}
