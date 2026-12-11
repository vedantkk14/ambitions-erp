from datetime import timedelta

from django.core.management import call_command
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import permission_user
from apps.core.models import Country, Currency, Location, StateCounty
from apps.core.services import seed_masters

MASTERS = "/api/v1/core/masters/"
QUOTES = "/api/v1/sales/quotations/"
SALES = {"HTTP_X_DEV_USER": "u-omar", "HTTP_X_DEV_ROLE": "sales_executive"}


@override_settings(SEED_DEV_ALLOWED=True)
class ReferenceMasterTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command("seed_dev", only="catalog,sales", verbosity=0)
        seed_masters()

    def setUp(self):
        self.client = APIClient()
        self.user = permission_user()
        self.client.force_authenticate(self.user)

    def test_seed_is_complete_and_idempotent(self):
        call_command("seed_dev", only="catalog,sales", verbosity=0)
        seed_masters()
        counts = [m.objects.count() for m in (Currency, Country, StateCounty, Location)]
        # Location is 8, not 3: migration 0004 seeds 5 real stock locations (warehouses,
        # yard, store, QC hold) the inventory module needs.
        self.assertEqual(counts, [7, 4, 22, 8])
        self.assertFalse(Location.objects.get(code="DXB-STORE").is_active)

    def test_create_validates_currency_and_state(self):
        bad = {"code": "NAIRA", "name": "x", "rate_to_aed": "1"}
        r = self.client.post(f"{MASTERS}currencies/", bad, format="json")
        self.assertEqual(r.status_code, 400)
        r = self.client.post(
            f"{MASTERS}locations/",
            {
                "code": "X1",
                "name": "X",
                "country": Country.objects.get(code="SA").pk,
                "state": StateCounty.objects.get(name="DUBAI").pk,
            },
            format="json",
        )
        self.assertEqual(r.status_code, 400)

    def test_reprice_from_catalogue_and_edited_price(self):
        Currency.objects.filter(code="INR").update(rate_to_aed="0.04")
        body = {
            "fromRate": 1,
            "toCurrency": "INR",
            "lines": [
                {"itemId": "i-clf24", "unitPrice": 42, "unitCost": 31},
                {"itemId": None, "unitPrice": 10, "unitCost": 0},
            ],
        }
        r = self.client.post(f"{QUOTES}reprice/", body, format="json", **SALES)
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()["lines"][0], {"unitPrice": 1050.0, "unitCost": 775.0})
        self.assertEqual(r.json()["lines"][1]["unitPrice"], 250.0)

    def test_quotation_takes_rate_from_master_and_protects_geography(self):
        today = timezone.localdate()
        country = Country.objects.get(code="AE")
        body = {
            "customerId": "c-naboodah",
            "salespersonId": str(self.user.pk),
            "date": str(today),
            "validUntil": str(today + timedelta(days=30)),
            "currency": "INR",
            "priceBasis": "Delivered",
            "siteCountryId": country.pk,
            "lines": [
                {
                    "description": "Fence",
                    "uom": "m",
                    "qty": 1,
                    "unitPrice": 100,
                    "discountPct": 0,
                    "vatPct": 0,
                    "unitCost": 50,
                }
            ],
        }
        r = self.client.post(QUOTES, body, format="json", **SALES)
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.json()["exchangeRate"], 0.039423)
        self.assertEqual(r.json()["siteCountryId"], country.pk)
        usage = self.client.get(f"{MASTERS}countries/{country.pk}/usage/").json()
        self.assertGreaterEqual(usage["total"], 2)
        unknown = self.client.post(QUOTES, {**body, "currency": "ZZZ"}, format="json", **SALES)
        self.assertEqual(unknown.status_code, 400)
