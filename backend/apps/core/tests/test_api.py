from datetime import datetime, timedelta

import pytest
from django.core.exceptions import PermissionDenied as DjangoPermissionDenied
from django.http import Http404
from django.urls import reverse
from rest_framework import exceptions
from rest_framework.test import APIClient, APIRequestFactory

from apps.core.exceptions import exception_handler
from apps.core.models import TimeStampedModel
from apps.core.pagination import StandardPagination


def test_health_is_public_and_returns_dubai_time():
    response = APIClient().get(reverse("core:health"))
    assert response.status_code == 200
    assert set(response.json()) == {"status", "time"}
    assert response.json()["status"] == "ok"
    now = datetime.fromisoformat(response.json()["time"])
    assert now.utcoffset() == timedelta(hours=4)


def test_api_docs_load():
    response = APIClient().get(reverse("swagger-ui"))
    assert response.status_code == 200
    assert b"swagger-ui" in response.content


@pytest.mark.parametrize(
    ("exc", "status_code", "code"),
    [
        (exceptions.ValidationError({"phone": ["Invalid phone."]}), 400, "validation_error"),
        (exceptions.NotFound("Missing record."), 404, "not_found"),
        (Http404("Missing record."), 404, "not_found"),
        (exceptions.PermissionDenied("Forbidden."), 403, "permission_denied"),
        (DjangoPermissionDenied("Forbidden."), 403, "permission_denied"),
        (exceptions.AuthenticationFailed("Invalid token."), 401, "error"),
        (exceptions.Throttled(wait=10), 429, "error"),
        (RuntimeError("private internal detail"), 500, "error"),
    ],
)
def test_exception_envelope(exc, status_code, code):
    response = exception_handler(exc, {})
    assert response.status_code == status_code
    assert set(response.data) == {"error"}
    error = response.data["error"]
    assert set(error) == {"code", "message", "details"}
    assert error["code"] == code
    assert isinstance(error["message"], str)
    assert error["details"] is None or isinstance(error["details"], (dict, list))
    if code == "validation_error":
        assert error["details"] == {"phone": ["Invalid phone."]}
    if status_code == 500:
        assert "private internal detail" not in error["message"]
    if status_code == 429:
        assert response["Retry-After"] == "10"


@pytest.mark.parametrize(
    ("query", "page_size"), [("", 25), ("?page_size=10", 10), ("?page_size=999", 200)]
)
def test_pagination_uses_drf_shape_and_limits(query, page_size):
    from rest_framework.request import Request

    paginator = StandardPagination()
    request = Request(APIRequestFactory().get(f"/api/v1/catalog/{query}"))
    page = paginator.paginate_queryset(list(range(300)), request)
    response = paginator.get_paginated_response(page)
    assert set(response.data) == {"count", "next", "previous", "results"}
    assert response.data["count"] == 300
    assert len(response.data["results"]) == page_size


def test_timestamp_model_is_abstract():
    assert TimeStampedModel._meta.abstract
    assert {field.name for field in TimeStampedModel._meta.fields} == {"created_at", "updated_at"}
