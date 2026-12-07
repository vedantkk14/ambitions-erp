"""One error envelope for exceptions raised from DRF views."""

import logging

from django.core.exceptions import PermissionDenied as DjangoPermissionDenied
from django.http import Http404
from rest_framework import exceptions, status
from rest_framework.response import Response

logger = logging.getLogger(__name__)


class DomainError(exceptions.APIException):
    """A business-rule failure with a stable machine-readable code for the error envelope."""

    status_code = status.HTTP_409_CONFLICT
    error_code = "error"
    default_detail = "Request failed."

    def __init__(self, message=None, *, code=None, details=None, status_code=None):
        super().__init__(message or self.default_detail)
        self.message = str(message or self.default_detail)
        self.error_code = code or self.error_code
        self.extra = details
        if status_code:
            self.status_code = status_code


class VersionConflict(Exception):
    def __init__(self, current_version):
        self.current_version = current_version
        super().__init__("This record was changed by someone else. Reload and try again.")


def exception_handler(exc, context):
    from rest_framework.views import exception_handler as drf_exception_handler

    if isinstance(exc, VersionConflict):
        return Response(
            {
                "error": {
                    "code": "version_conflict",
                    "message": str(exc),
                    "details": {"current_version": exc.current_version},
                }
            },
            status=status.HTTP_409_CONFLICT,
        )
    response = drf_exception_handler(exc, context)
    if response is None:
        logger.error("Unhandled API exception", exc_info=(type(exc), exc, exc.__traceback__))
        return Response(
            {
                "error": {
                    "code": "error",
                    "message": "An unexpected error occurred.",
                    "details": None,
                }
            },
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )

    details = None
    if isinstance(exc, DomainError):
        code, message, details = exc.error_code, exc.message, exc.extra
    elif isinstance(exc, exceptions.ValidationError):
        code = "validation_error"
        message = "Validation failed."
        details = response.data
        if not isinstance(details, (dict, list)):
            details = [details]
    else:
        from apps.accounts.services import AuthError

        if isinstance(exc, AuthError):
            code = exc.get_codes()
        elif isinstance(exc, (exceptions.NotFound, Http404)):
            code = "not_found"
        elif isinstance(exc, (exceptions.PermissionDenied, DjangoPermissionDenied)):
            code = "permission_denied"
        else:
            code = "error"
        data = response.data
        if isinstance(data, dict) and isinstance(data.get("detail"), str):
            message = str(data["detail"])
        elif isinstance(data, str):
            message = data
        else:
            message = "Request failed."
            details = data if isinstance(data, (dict, list)) else None

    response.data = {"error": {"code": code, "message": message, "details": details}}
    return response
