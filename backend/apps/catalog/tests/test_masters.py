from decimal import Decimal

from django.core.management import call_command
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import permission_user
from apps.catalog.models import (
    ItemType,
    MaterialType,
    StorageCondition,
    UnitOfMeasure,
    UomConversion,
)

BASE = "/api/v1/catalog/masters/"


@override_settings(SEED_DEV_ALLOWED=True)
class CatalogMasterTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command("seed_dev", only="catalog,sales", verbosity=0)

    def setUp(self):
        self.client = APIClient()
        self.user = permission_user()
        self.client.force_authenticate(self.user)

    def uom(self, code):
        return UnitOfMeasure.objects.get(code=code)

    def test_seed_is_idempotent_and_has_one_default_each(self):
        counts = (
            ItemType.objects.count(),
            UnitOfMeasure.objects.count(),
            UomConversion.objects.count(),
        )
        call_command("seed_dev", only="catalog,sales", verbosity=0)
        self.assertEqual(
            counts,
            (
                ItemType.objects.count(),
                UnitOfMeasure.objects.count(),
                UomConversion.objects.count(),
            ),
        )
        self.assertEqual(counts, (7, 11, 1))
        for model in (ItemType, MaterialType, StorageCondition, UnitOfMeasure):
            self.assertEqual(model.objects.filter(is_default=True).count(), 1, model)

    def test_system_uom_protected(self):
        kg = self.uom("KG")
        self.assertTrue(kg.is_system)
        r = self.client.delete(f"{BASE}uoms/{kg.pk}/")
        self.assertEqual(r.json()["error"]["code"], "system_record")
        r = self.client.post(f"{BASE}uoms/{kg.pk}/deactivate/")
        self.assertEqual(r.json()["error"]["code"], "system_record")
        r = self.client.patch(
            f"{BASE}uoms/{kg.pk}/", {"code": "KGX", "version": kg.version}, format="json"
        )
        self.assertEqual(r.json()["error"]["code"], "system_record")
        r = self.client.patch(
            f"{BASE}uoms/{kg.pk}/", {"name": "Kilo", "version": kg.version}, format="json"
        )
        self.assertEqual(r.status_code, 200)

    def test_uom_decimals_validated(self):
        r = self.client.post(
            f"{BASE}uoms/",
            {"code": "X", "name": "X", "symbol": "x", "category": "count", "decimals": 5},
            format="json",
        )
        self.assertEqual(r.status_code, 400)

    def convert(self, **params):
        return self.client.get(f"{BASE}uoms/convert/", params)

    def test_convert_direct_inverse_same_and_missing(self):
        r = self.convert(**{"from": "TON", "to": "KG", "qty": "2.5"})
        self.assertEqual(r.json()["result"], "2500.000000")
        r = self.convert(**{"from": "KG", "to": "TON", "qty": "500"})
        self.assertEqual(Decimal(r.json()["result"]), Decimal("0.5"))
        self.assertEqual(r.json()["rounded"], "0.500")
        r = self.convert(**{"from": self.uom("KG").pk, "to": "kg", "qty": "7"})
        self.assertEqual(Decimal(r.json()["result"]), 7)
        r = self.convert(**{"from": "KG", "to": "M", "qty": "1"})
        self.assertEqual(r.json()["error"]["code"], "no_conversion")
        r = self.convert(**{"from": "KG", "to": "TON", "qty": "abc"})
        self.assertEqual(r.status_code, 400)

    def test_conversion_pair_unique_in_either_direction_and_category_match(self):
        url = f"{BASE}uom-conversions/"
        r = self.client.post(
            url,
            {"from_uom": self.uom("KG").pk, "to_uom": self.uom("TON").pk, "factor": "0.001"},
            format="json",
        )
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.json()["error"]["code"], "duplicate_pair")
        r = self.client.post(
            url,
            {"from_uom": self.uom("KG").pk, "to_uom": self.uom("M").pk, "factor": "1"},
            format="json",
        )
        self.assertEqual(r.status_code, 400)
        r = self.client.post(
            url,
            {"from_uom": self.uom("KG").pk, "to_uom": self.uom("KG").pk, "factor": "1"},
            format="json",
        )
        self.assertEqual(r.status_code, 400)
        r = self.client.post(
            url,
            {"from_uom": self.uom("KG").pk, "to_uom": self.uom("TON").pk, "factor": "0"},
            format="json",
        )
        self.assertEqual(r.status_code, 400)

    def test_conversion_version_conflict_and_delete(self):
        conv = UomConversion.objects.get()
        url = f"{BASE}uom-conversions/{conv.pk}/"
        ok = self.client.patch(url, {"factor": "1001", "version": conv.version}, format="json")
        self.assertEqual(ok.status_code, 200)
        stale = self.client.patch(url, {"factor": "1002", "version": conv.version}, format="json")
        self.assertEqual(stale.json()["error"]["code"], "version_conflict")
        self.assertEqual(self.client.delete(url).status_code, 204)

    def test_item_type_flags_filter_list(self):
        data = self.client.get(f"{BASE}item-types/", {"search": "good"}).json()
        self.assertEqual(data["results"][0]["code"], "FINISHED_GOOD")
        self.assertTrue(data["results"][0]["can_sell"])
