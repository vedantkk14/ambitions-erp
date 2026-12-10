"""Idempotent sales development data, called by seed_dev."""

from . import enquiry_services, services

ORDER = 40


def run(ctx):
    counts = services.seed_masters()
    if ctx.options.get("demo"):
        counts["demo quotations"] = services.seed_demo_quotations(user=ctx.user)
        counts["demo enquiries"] = enquiry_services.seed_demo_enquiries(user=ctx.user)
    return {"created": sum(counts.values()), "updated": 0}
