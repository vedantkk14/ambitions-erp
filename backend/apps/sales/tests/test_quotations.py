from datetime import timedelta

from django.core.management import call_command
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import permission_user
from apps.catalog.models import Item, UnitOfMeasure
from apps.sales.models import Quotation

URL = "/api/v1/sales/quotations/"
ITEMS = "/api/v1/catalog/items/"


@override_settings(SEED_DEV_ALLOWED=True)
class QuotationApiTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command("seed_dev", only="catalog,sales", verbosity=0)
        from apps.core.services import seed_masters

        seed_masters()

    def setUp(self):
        self.client = APIClient()
        self.user = permission_user()
        self.client.force_authenticate(self.user)
        self.today = timezone.localdate()

    def body(self, discount=0, submit=False, item="i-clf24", **extra):
        return {
            "customerId": "c-naboodah",
            "salespersonId": str(self.user.pk),
            "date": str(self.today),
            "validUntil": str(self.today + timedelta(days=30)),
            "currency": "AED",
            "exchangeRate": 1,
            "priceBasis": "Delivered",
            "lines": [
                {
                    "itemId": item,
                    "description": "Fence",
                    "uom": "m",
                    "uomId": UnitOfMeasure.objects.get(code="M").pk,
                    "qty": 10,
                    "unitPrice": 42,
                    "discountPct": discount,
                    "vatPct": 5,
                    "unitCost": 31,
                }
            ],
            "submit": submit,
            **extra,
        }

    def create(self, **kwargs):
        r = self.client.post(URL, self.body(**kwargs), format="json")
        self.assertEqual(r.status_code, 201, r.content)
        return r.json()

    def act(self, quote, action, who=("u-omar", "sales_executive"), **extra):
        client = APIClient()
        user = self.user if who[0] == "u-omar" else permission_user("approver@example.test")
        client.force_authenticate(user)
        return client.post(
            f"{URL}{quote['id']}/action/",
            {"action": action, **extra},
            format="json",
        )

    def test_create_numbers_totals_and_list(self):
        first, second = self.create(), self.create()
        self.assertEqual(int(second["number"][-4:]), int(first["number"][-4:]) + 1)
        data = self.client.get(URL).json()
        self.assertEqual(data["count"], 2)
        self.assertEqual(data["status_counts"], {"all": 2, "draft": 2})
        self.assertEqual(data["results"][0]["grandTotal"], 44100)
        self.assertEqual(self.client.get(URL, {"q": "naboodah"}).json()["count"], 2)
        self.assertEqual(self.client.get(f"{URL}summary/").json()["openValue"], 88200)

    def test_lookups_expose_catalog_stockability_and_base_unit_conversion(self):
        items = {item["id"]: item for item in self.client.get(f"{URL}lookups/").json()["items"]}
        self.assertTrue(items["i-clf24"]["isStocked"])
        self.assertEqual(items["i-clf24"]["salesToBaseFactor"], 1)
        self.assertEqual(items["i-clf24"]["baseUom"], items["i-clf24"]["uom"])
        self.assertFalse(items["i-ins-clf"]["isStocked"])

    def test_big_discount_needs_approval_by_someone_else(self):
        quote = self.create(discount=20, submit=True)
        self.assertEqual(quote["status"], "pending_approval")
        self.assertEqual(self.act(quote, "approve").status_code, 403)
        own = self.act(quote, "approve", who=("u-omar", "sales_manager"))
        self.assertEqual(own.status_code, 403)
        ok = self.act(quote, "approve", who=("u-sara", "sales_manager"))
        self.assertEqual(ok.json()["status"], "approved")

    def test_revise_supersedes_and_convert_links_once(self):
        quote = self.create(submit=True)
        self.assertEqual(quote["status"], "approved")
        revised = self.act(quote, "revise").json()
        self.assertEqual((revised["revision"], revised["status"]), (1, "draft"))
        self.assertEqual(len(revised["lines"]), 1)
        old = self.client.get(f"{URL}{quote['id']}/").json()
        self.assertEqual(old["supersededBy"], revised["id"])
        self.act(revised, "submit")
        link = {"salesOrderId": "so-1", "salesOrderRef": "SO-2026-0001"}
        r = self.client.post(f"{URL}{quote['id']}/link-order/", link, format="json")
        self.assertEqual((r.json()["status"], r.json()["revision"]), ("won", 1))
        again = self.client.get(f"{URL}{quote['id']}/convertible/")
        self.assertEqual(again.json()["error"]["code"], "already_converted")

    def test_edit_needs_current_version(self):
        quote = self.create()
        body = self.body(projectName="New", version=quote["version"])
        url = f"{URL}{quote['id']}/"
        ok = self.client.put(url, body, format="json")
        self.assertEqual(ok.json()["projectName"], "New")
        stale = self.client.put(url, body, format="json")
        self.assertEqual(stale.json()["error"]["code"], "version_conflict")

    def test_blocked_customer_cannot_submit_and_nothing_is_saved(self):
        body = self.body(submit=True)
        body["customerId"] = "c-muscatfencing"
        r = self.client.post(URL, body, format="json")
        self.assertEqual(r.json()["error"]["code"], "customer_blocked")
        self.assertEqual(Quotation.objects.count(), 0)

    def test_new_item_is_offered_and_protected_once_quoted(self):
        uom = UnitOfMeasure.objects.get(code="NOS").pk
        sample = Item.objects.get(code="CLF-24")
        r = self.client.post(
            ITEMS,
            {
                "code": "new-1",
                "name": "New post",
                "item_type": sample.item_type_id,
                "base_uom": uom,
                "sales_uom": uom,
                "unit_price": "12.50",
                "unit_cost": "8",
            },
            format="json",
        )
        self.assertEqual(r.status_code, 201, r.content)
        item = r.json()
        lookups = self.client.get(f"{URL}lookups/").json()
        self.assertIn(item["ref"], [i["id"] for i in lookups["items"]])
        self.create(item=item["ref"])
        blocked = self.client.delete(f"{ITEMS}{item['id']}/")
        self.assertEqual(blocked.json()["error"]["code"], "in_use")
        dup = self.client.post(
            ITEMS,
            {**item, "code": "NEW-1"},
            format="json",
        )
        self.assertEqual(dup.json()["error"]["code"], "duplicate_code")
