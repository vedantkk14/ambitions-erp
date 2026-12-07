"""Generic lookup behaviour, exercised through catalog.ItemType."""

from django.db import models
from django.test import TestCase
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import permission_user
from apps.catalog.models import ItemType, UnitOfMeasure, UomConversion
from apps.core import services
from apps.core.exceptions import DomainError
from apps.core.selectors import list_lookups, lookup_usage

URL = "/api/v1/catalog/masters/item-types/"


def error_code(response):
    return response.json()["error"]["code"]


class LookupApiTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.user = permission_user()
        self.client.force_authenticate(self.user)
        self.a = self.make("RAW", "Raw", is_default=True)
        self.b = self.make("FG", "Finished")

    def make(self, code, name, **extra):
        r = self.client.post(URL, {"code": code, "name": name, **extra}, format="json")
        assert r.status_code == 201, r.content
        return r.json()

    def test_code_is_trimmed_uppercased_and_case_insensitive_unique(self):
        made = self.make("  mixed_case ", "Mixed")
        self.assertEqual(made["code"], "MIXED_CASE")
        r = self.client.post(URL, {"code": "Mixed_Case", "name": "Dup"}, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertEqual(error_code(r), "duplicate_code")

    def test_first_record_becomes_default_and_only_one_default_exists(self):
        self.assertTrue(self.a["is_default"])
        self.assertFalse(self.b["is_default"])
        r = self.client.post(f"{URL}{self.b['id']}/set-default/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(ItemType.objects.filter(is_default=True).count(), 1)
        self.assertTrue(ItemType.objects.get(pk=self.b["id"]).is_default)
        third = self.make("THIRD", "Third", is_default=True)
        self.assertTrue(third["is_default"])
        self.assertEqual(ItemType.objects.filter(is_default=True).count(), 1)

    def test_default_cannot_be_deactivated_or_deleted(self):
        default = ItemType.objects.get(is_default=True)
        r = self.client.post(f"{URL}{default.pk}/deactivate/")
        self.assertEqual(error_code(r), "default_required")
        self.assertEqual(self.client.delete(f"{URL}{default.pk}/").status_code, 409)

    def test_inactive_cannot_be_default(self):
        self.client.post(f"{URL}{self.b['id']}/deactivate/")
        r = self.client.post(f"{URL}{self.b['id']}/set-default/")
        self.assertEqual(error_code(r), "inactive_default")

    def test_version_conflict(self):
        v = self.b["version"]
        ok = self.client.patch(
            f"{URL}{self.b['id']}/", {"name": "New", "version": v}, format="json"
        )
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(ok.json()["version"], v + 1)
        stale = self.client.patch(
            f"{URL}{self.b['id']}/", {"name": "Old", "version": v}, format="json"
        )
        self.assertEqual(stale.status_code, 409)
        self.assertEqual(error_code(stale), "version_conflict")
        missing = self.client.patch(f"{URL}{self.b['id']}/", {"name": "x"}, format="json")
        self.assertEqual(missing.status_code, 400)

    def test_list_filters_search_active_and_envelope(self):
        self.client.post(f"{URL}{self.b['id']}/deactivate/")
        data = self.client.get(URL).json()
        self.assertEqual(set(data), {"count", "next", "previous", "results"})
        self.assertEqual(data["count"], 2)
        self.assertEqual(self.client.get(URL, {"is_active": "true"}).json()["count"], 1)
        self.assertEqual(self.client.get(URL, {"is_active": "false"}).json()["count"], 1)
        self.assertEqual(self.client.get(URL, {"search": "finish"}).json()["count"], 1)
        self.assertEqual(self.client.get(URL, {"search": "fg"}).json()["count"], 1)
        self.assertEqual(list_lookups(ItemType, search="raw", is_active=True).count(), 1)

    def test_reorder(self):
        c = self.make("C", "C")
        order = [c["id"], self.b["id"], self.a["id"]]
        r = self.client.post(URL + "reorder/", {"ids": order}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual([x["id"] for x in r.json()], order)
        bad = self.client.post(URL + "reorder/", {"ids": [c["id"], 9999]}, format="json")
        self.assertEqual(bad.status_code, 400)

    def test_delete_unused_ok_and_missing_returns_404_envelope(self):
        self.assertEqual(self.client.delete(f"{URL}{self.b['id']}/").status_code, 204)
        self.assertEqual(error_code(self.client.get(f"{URL}{self.b['id']}/")), "not_found")


class UsageTests(TestCase):
    """UOM is referenced by UomConversion, which gives a real FK to exercise usage rules."""

    def setUp(self):
        self.client = APIClient()
        self.user = permission_user()
        self.client.force_authenticate(self.user)
        services.create_lookup(  # first record becomes the default, keep it away from kg
            UnitOfMeasure,
            {"code": "nos", "name": "Nos", "symbol": "nos", "category": "count"},
            user=self.user,
        )
        kg = services.create_lookup(
            UnitOfMeasure,
            {"code": "kg", "name": "Kilo", "symbol": "kg", "category": "weight"},
            user=self.user,
        )
        self.t = services.create_lookup(
            UnitOfMeasure,
            {"code": "t", "name": "Ton", "symbol": "t", "category": "weight"},
            user=self.user,
        )
        self.kg = kg
        UomConversion.objects.create(from_uom=self.t, to_uom=kg, factor=1000)

    def test_usage_counts_reverse_relations_even_when_hidden(self):
        usage = lookup_usage(UnitOfMeasure, self.kg.pk)
        self.assertEqual(usage["total"], 1)
        self.assertEqual(usage["used_in"][0]["model"], "catalog.uomconversion")

    def test_delete_blocked_when_used(self):
        r = self.client.delete(f"/api/v1/catalog/masters/uoms/{self.kg.pk}/")
        self.assertEqual(r.status_code, 409)
        self.assertEqual(error_code(r), "in_use")

    def test_code_locked_when_used_but_name_editable(self):
        url = f"/api/v1/catalog/masters/uoms/{self.kg.pk}/"
        body = {"code": "KGS", "version": self.kg.version}
        r = self.client.patch(url, body, format="json")
        self.assertEqual(error_code(r), "in_use")
        r = self.client.patch(url, {"name": "Kilogram", "version": self.kg.version}, format="json")
        self.assertEqual(r.status_code, 200)

    def test_service_errors_are_domain_errors(self):
        with self.assertRaises(DomainError):
            services.delete_lookup(self.kg, user=self.user)

    def test_every_lookup_fk_declared_protect(self):
        for model in (UomConversion,):
            for f in model._meta.get_fields():
                if isinstance(f, models.ForeignKey) and issubclass(f.related_model, UnitOfMeasure):
                    self.assertIs(f.remote_field.on_delete, models.PROTECT)
