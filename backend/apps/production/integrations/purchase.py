"""TODO(purchase owner): agree requisition contract in milestone C."""

from apps.production.exceptions import IntegrationUnavailable


def require_purchase():
    raise IntegrationUnavailable("Purchase requisition service is not implemented yet.")
