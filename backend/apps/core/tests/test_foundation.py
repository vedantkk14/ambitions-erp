from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from io import StringIO
from threading import Barrier
from unittest.mock import patch
from zoneinfo import ZoneInfo

import pytest
from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.core.management.base import CommandError
from django.db import close_old_connections, connection, connections, models, transaction
from django.test import override_settings
from rest_framework.test import APIRequestFactory, force_authenticate

from apps.accounts.models import Role, UserRole
from apps.accounts.services import sync_permissions
from apps.core.api import BaseModelSerializer, BaseModelViewSet
from apps.core.exceptions import VersionConflict, exception_handler
from apps.core.models import BaseModel, DocumentSequence
from apps.core.services import next_number, set_active, versioned_update

pytestmark = pytest.mark.django_db(transaction=True)


class FoundationRecord(BaseModel):
    code = models.CharField(max_length=30, unique=True)
    name = models.CharField(max_length=80, default="")

    class Meta:
        app_label = "core"
        managed = False

    def __str__(self):
        return self.code


class RecordSerializer(BaseModelSerializer):
    class Meta:
        model = FoundationRecord
        fields = ("code", "name")


class RecordViewSet(BaseModelViewSet):
    queryset = FoundationRecord.objects.order_by("pk")
    serializer_class = RecordSerializer
    permission_map = {
        key: "users.edit"
        for key in (
            "list",
            "retrieve",
            "create",
            "update",
            "partial_update",
            "destroy",
            "activate",
            "deactivate",
        )
    }


@pytest.fixture
def records():
    with connection.schema_editor() as editor:
        editor.create_model(FoundationRecord)
    yield
    with connection.schema_editor() as editor:
        editor.delete_model(FoundationRecord)


@pytest.fixture
def actor():
    sync_permissions()
    user = get_user_model().objects.create_user(
        email="core-test@example.invalid", password="Test-772!"
    )
    UserRole.objects.create(user=user, role=Role.objects.get(code="super_admin"))
    return user


def request_action(actor, action, method="post", data=None, pk=None, query=""):
    request = getattr(APIRequestFactory(), method)(f"/records/{query}", data or {}, format="json")
    force_authenticate(request, actor)
    return RecordViewSet.as_view({method: action})(request, **({"pk": pk} if pk else {}))


def test_base_model_version_attribution_and_active_manager(records, actor):
    row = FoundationRecord(code="A", version=42)
    row.save(user=actor)
    assert row.version == 1 and row.created_by == row.updated_by == actor
    second = get_user_model().objects.create_user(email="second@example.invalid")
    row.name = "Updated"
    row.save(user=second, update_fields=["name"])
    row.refresh_from_db()
    assert row.version == 2 and row.created_by == actor and row.updated_by == second
    set_active(row, False, expected_version=2, user=actor)
    assert FoundationRecord.objects.count() == 1
    assert FoundationRecord.objects.active().count() == 0
    assert FoundationRecord.objects.inactive().count() == 1


def test_versioned_update_and_conflict_envelope(records, actor):
    row = FoundationRecord.objects.create(code="A")
    updated = versioned_update(
        FoundationRecord, row.pk, expected_version=1, changes={"name": "New"}, user=actor
    )
    assert updated.version == 2
    with pytest.raises(VersionConflict) as caught:
        versioned_update(row, row.pk, expected_version=1, changes={"name": "Stale"}, user=actor)
    response = exception_handler(caught.value, {})
    assert response.status_code == 409
    assert response.data == {
        "error": {
            "code": "version_conflict",
            "message": "This record was changed by someone else. Reload and try again.",
            "details": {"current_version": 2},
        }
    }
    row.refresh_from_db()
    assert row.name == "New"


def test_api_create_update_requires_version_and_returns_409(records, actor):
    created = request_action(actor, "create", data={"code": "A", "version": 30, "is_active": False})
    assert created.status_code == 201, created.data
    assert created.data["version"] == 1 and created.data["is_active"]
    assert created.data["created_by"] == {"id": actor.pk, "full_name": actor.full_name}
    pk = created.data["id"]
    missing = request_action(actor, "partial_update", "patch", {"name": "B"}, pk)
    assert missing.status_code == 400 and "version" in missing.data["error"]["details"]
    updated = request_action(actor, "partial_update", "patch", {"name": "B", "version": 1}, pk)
    assert updated.status_code == 200 and updated.data["version"] == 2
    stale = request_action(actor, "partial_update", "patch", {"name": "C", "version": 1}, pk)
    assert stale.status_code == 409 and stale.data["error"]["code"] == "version_conflict"


def test_api_soft_delete_actions_and_list_filters(records, actor):
    row = FoundationRecord.objects.create(code="A")
    assert request_action(actor, "destroy", "delete", pk=row.pk).status_code == 400
    deleted = request_action(actor, "destroy", "delete", pk=row.pk, query="?version=1")
    assert deleted.status_code == 200 and not deleted.data["is_active"]
    assert FoundationRecord.objects.filter(pk=row.pk).exists()
    assert request_action(actor, "list", "get").data["count"] == 0
    assert request_action(actor, "list", "get", query="?is_active=false").data["count"] == 1
    assert request_action(actor, "list", "get", query="?is_active=all").data["count"] == 1
    assert request_action(actor, "list", "get", query="?is_active=invalid").status_code == 400
    activated = request_action(actor, "activate", data={"version": 2}, pk=row.pk)
    assert activated.status_code == 200 and activated.data["is_active"]
    deactivated = request_action(actor, "deactivate", data={"version": 3}, pk=row.pk)
    assert deactivated.status_code == 200 and deactivated.data["version"] == 4


def test_serializer_rejects_all_fields():
    with pytest.raises(TypeError, match="explicit fields"):

        class UnsafeSerializer(BaseModelSerializer):
            class Meta:
                model = FoundationRecord
                fields = "__all__"


def test_api_permission_is_required(records, actor):
    ordinary = get_user_model().objects.create_user(email="ordinary@example.invalid")
    assert request_action(ordinary, "list", "get").status_code == 403
    request = APIRequestFactory().get("/records/")
    force_authenticate(request, actor)

    class UndeclaredView(RecordViewSet):
        permission_map = {}

    assert UndeclaredView.as_view({"get": "list"})(request).status_code == 403


def test_number_format_year_restart_and_width():
    assert next_number("WO", on_date=date(2026, 1, 1)) == "WO-2026-0001"
    assert next_number("WO", on_date=date(2026, 12, 31), width=6) == "WO-2026-000002"
    assert next_number("WO", on_date=date(2027, 1, 1)) == "WO-2027-0001"
    assert next_number("PRQ", on_date=date(2026, 1, 1)) == "PRQ-2026-0001"


@pytest.mark.parametrize("prefix", ["wo", "W", "TOOLONG", "W1", "XX", " WO", "WO\n", None])
def test_number_rejects_invalid_or_unknown_prefix(prefix):
    with pytest.raises(ValueError):
        next_number(prefix)
    assert not DocumentSequence.objects.exists()


def test_number_uses_dubai_year_and_rollback_preserves_counter():
    now = datetime(2026, 12, 31, 21, tzinfo=ZoneInfo("UTC"))
    with patch("django.utils.timezone.now", return_value=now):
        assert next_number("QT") == "QT-2027-0001"
    with pytest.raises(RuntimeError), transaction.atomic():
        assert next_number("SO", on_date=date(2026, 1, 1)) == "SO-2026-0001"
        raise RuntimeError("Document save failed")
    assert next_number("SO", on_date=date(2026, 1, 1)) == "SO-2026-0001"


def test_number_concurrent_first_allocation():
    barrier = Barrier(10)

    def allocate(_):
        close_old_connections()
        try:
            barrier.wait(timeout=10)
            return next_number("WO", on_date=date(2026, 1, 1))
        finally:
            connections.close_all()

    with ThreadPoolExecutor(max_workers=10) as executor:
        numbers = list(executor.map(allocate, range(10)))
    assert sorted(numbers) == [f"WO-2026-{n:04d}" for n in range(1, 11)]
    assert DocumentSequence.objects.get(prefix="WO", year=2026).last_number == 10


@override_settings(DEBUG=False, SEED_DEV_ALLOWED=False)
def test_seed_refuses_non_development():
    with pytest.raises(CommandError, match="requires DEBUG"):
        call_command("seed_dev", stdout=StringIO())


@override_settings(DEBUG=True, DEV_SEED_PASSWORD="Development-only-passphrase-772!")
def test_seed_is_idempotent_and_preserves_passwords():
    first, second = StringIO(), StringIO()
    call_command("seed_dev", stdout=first)
    admin = get_user_model().objects.get(email="admin@ambitions.local")
    password_hash = admin.password
    call_command("seed_dev", stdout=second)
    admin.refresh_from_db()
    assert get_user_model().objects.count() == 3 and admin.password == password_hash
    assert UserRole.objects.filter(user=admin, role__code="super_admin").count() == 1
    assert not UserRole.objects.exclude(user=admin).exists()
    assert "3" in first.getvalue()
    assert "Development-only-passphrase" not in first.getvalue() + second.getvalue()


@override_settings(DEBUG=True, DEV_SEED_PASSWORD="")
def test_seed_generated_password_is_printed_once():
    first, second = StringIO(), StringIO()
    call_command("seed_dev", stdout=first)
    call_command("seed_dev", stdout=second)
    assert "shown once" in first.getvalue() and "shown once" not in second.getvalue()


@override_settings(DEBUG=True)
def test_seed_list_and_only():
    output = StringIO()
    call_command("seed_dev", list=True, stdout=output)
    positions = [
        output.getvalue().index(label)
        for label in ("core", "catalog", "inventory", "purchase", "sales", "production")
    ]
    assert positions == sorted(positions)
    assert not get_user_model().objects.exists()
    call_command("seed_dev", only="production", stdout=StringIO())
    assert not get_user_model().objects.exists()
    with pytest.raises(CommandError, match="Unknown seed apps"):
        call_command("seed_dev", only="missing", stdout=StringIO())
