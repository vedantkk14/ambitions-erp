"""TODO(inventory owner): agree reservation/issue/return contracts in milestone C."""

from apps.production.exceptions import IntegrationUnavailable


def require_inventory():
    raise IntegrationUnavailable("Inventory services are not implemented yet.")
