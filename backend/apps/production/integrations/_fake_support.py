"""Shared plumbing for the inventory/purchase dev-and-test-only fakes.

Not a contract: TODO(inventory/purchase owners) replace every caller of
`real()` with the agreed real service once it exists, and delete this module.
"""

from itertools import count

from django.conf import settings

from apps.production.exceptions import IntegrationUnavailable

SEQUENCE = count(1)


def next_ref(prefix):
    return f"FAKE-{prefix}-{next(SEQUENCE)}"


def fakes_allowed():
    if not getattr(settings, "PRODUCTION_USE_INTEGRATION_FAKES", False):
        return False
    if not (settings.DEBUG or settings.SETTINGS_MODULE.endswith(".test")):
        raise IntegrationUnavailable("Integration fakes are restricted to development and tests.")
    return True


def real(app_label, name):
    from importlib import import_module

    module = import_module(f"apps.{app_label}.services")
    return getattr(module, name, None)
