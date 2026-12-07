"""Idempotent catalog development data, called by seed_dev."""

from . import services

ORDER = 10


def run(ctx):
    counts = services.seed_masters()
    return {"created": sum(counts.values()), "updated": 0}
