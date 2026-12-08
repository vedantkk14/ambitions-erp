from apps.core.exceptions import DomainError


class IntegrationUnavailable(DomainError):
    error_code = "integration_unavailable"
    status_code = 503


class NoActiveBOM(DomainError):
    error_code = "no_active_bom"
    default_detail = "No active BOM exists for this item."
