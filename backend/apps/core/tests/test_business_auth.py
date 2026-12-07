"""Merge regression: incoming business APIs use the existing RBAC boundary."""

import pytest
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import permission_user
from apps.catalog.models import ItemType
from apps.core.services import create_lookup

pytestmark = pytest.mark.django_db

PATHS = [
    "/api/v1/core/masters/countries/",
    "/api/v1/core/masters/states/",
    "/api/v1/core/masters/currencies/",
    "/api/v1/core/masters/locations/",
    "/api/v1/catalog/masters/item-types/",
    "/api/v1/catalog/masters/material-types/",
    "/api/v1/catalog/masters/storage-conditions/",
    "/api/v1/catalog/masters/uoms/",
    "/api/v1/catalog/masters/uom-conversions/",
    "/api/v1/catalog/items/",
    "/api/v1/sales/masters/enquiry-statuses/",
    "/api/v1/sales/masters/enquiry-sectors/",
    "/api/v1/sales/masters/scopes-of-work/",
    "/api/v1/sales/masters/job-types/",
    "/api/v1/sales/quotations/",
]


@pytest.mark.parametrize("path", PATHS)
def test_anonymous_and_forged_dev_identity_cannot_access_business_apis(path):
    response = APIClient().get(path, HTTP_X_DEV_USER="u-faisal", HTTP_X_DEV_ROLE="director")
    assert response.status_code == 401


@pytest.mark.parametrize("path", PATHS)
def test_authenticated_user_without_permission_is_denied(path):
    client = APIClient()
    client.force_authenticate(permission_user("unassigned@example.test", codes=[]))
    response = client.get(path, HTTP_X_DEV_USER="u-faisal", HTTP_X_DEV_ROLE="director")
    assert response.status_code == 403


def test_read_permission_does_not_grant_write_permission():
    client = APIClient()
    client.force_authenticate(
        permission_user("reader@example.test", codes=["catalog.itemtype.view"])
    )
    assert client.get("/api/v1/catalog/masters/item-types/").status_code == 200
    assert (
        client.post(
            "/api/v1/catalog/masters/item-types/", {"code": "FORGED", "name": "Forged"}
        ).status_code
        == 403
    )
    assert not ItemType.objects.exists()


def test_lookup_actor_is_real_user_and_service_has_no_implicit_actor():
    user = permission_user()
    client = APIClient()
    client.force_authenticate(user)
    response = client.post(
        "/api/v1/catalog/masters/item-types/",
        {"code": "REAL", "name": "Real actor"},
        HTTP_X_DEV_USER="u-omar",
        HTTP_X_DEV_ROLE="director",
    )
    assert response.status_code == 201
    assert ItemType.objects.get(pk=response.data["id"]).created_by == user
    from rest_framework.exceptions import PermissionDenied

    with pytest.raises(PermissionDenied):
        create_lookup(ItemType, {"code": "NO_ACTOR", "name": "No actor"})
