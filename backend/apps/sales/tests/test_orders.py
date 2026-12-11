from datetime import timedelta
from decimal import Decimal

from django.core.management import call_command
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.services import sync_permissions
from apps.accounts.tests.helpers import permission_user
from apps.catalog.models import Item, UnitOfMeasure
from apps.core.models import Location
from apps.inventory import selectors as stock
from apps.inventory import services as inventory
from apps.production.services import get_production_status

URL = "/api/v1/sales/sales-orders/"
D = Decimal


@override_settings(SEED_DEV_ALLOWED=True)
class SalesOrderApiTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command("seed_dev", only="catalog,sales", verbosity=0)
        sync_permissions()
        cls.item = Item.objects.get(ref="i-clf24")
        cls.uom_id = UnitOfMeasure.objects.get(code="M").pk

    def setUp(self):
        self.client = APIClient()
        self.user = permission_user()
        self.client.force_authenticate(self.user)
        self.today = timezone.localdate()

    def stock_up(self, qty, where="YARD"):
        place = Location.objects.filter(code=where).first() or Location.objects.create(
            code=where, name=where, location_type="STORE"
        )
        inventory.post_movement(
            item=self.item,
            location=place,
            qty=D(qty),
            movement_type="OPENING",
            source_type="TEST",
            source_id="T",
        )

    def body(self, qty=10, **extra):
        return {
            "customerId": "c-naboodah",
            "salespersonId": str(self.user.pk),
            "orderDate": str(self.today),
            "deliveryDate": str(self.today + timedelta(days=10)),
            "currency": "AED",
            "exchangeRate": 1,
            "lines": [
                {
                    "itemId": "i-clf24",
                    "description": "Fence",
                    "uom": "M",
                    "uomId": self.uom_id,
                    "qty": qty,
                    "unitPrice": 42,
                    "discountPct": 0,
                    "vatPct": 5,
                    "unitCost": 31,
                }
            ],
            **extra,
        }

    def create(self, **kwargs):
        r = self.client.post(URL, self.body(**kwargs), format="json")
        self.assertEqual(r.status_code, 201, r.content)
        return r.json()

    def confirm(self, order):
        return self.client.post(
            f"{URL}{order['id']}/confirm/", {"version": order["version"]}, format="json"
        )

    def test_create_lists_and_numbers(self):
        order = self.create()
        self.assertTrue(order["number"].startswith("SO-"))
        self.assertEqual(order["status"], "draft")
        listed = self.client.get(URL).json()
        self.assertEqual(listed["count"], 1)
        row = listed["results"][0]
        self.assertEqual(row["number"], order["number"])
        self.assertEqual(row["exchangeRate"], 1)
        self.assertIsNone(row["quotationNumber"])

    def test_availability_reports_real_stock_in_base_units(self):
        self.stock_up(15)
        resp = self.client.get(URL + "availability/", {"items": "i-clf24,unknown-ref"})
        data = resp.json()
        self.assertEqual(data["i-clf24"], {"available": 15.0, "uom": "m"})
        self.assertNotIn("unknown-ref", data)

    def test_confirm_with_full_stock_reserves_and_raises_no_production_request(self):
        self.stock_up(50)
        order = self.create(qty=10)
        confirmed = self.confirm(order).json()
        self.assertEqual(confirmed["status"], "confirmed")
        line = confirmed["lines"][0]
        self.assertEqual(line["reservedBase"], 10)
        self.assertIsNone(line["productionRef"])
        self.assertEqual(stock.get_available(self.item.ref), 40)

    def test_confirm_with_partial_stock_reserves_what_it_can_and_requests_the_rest(self):
        self.stock_up(4)
        order = self.create(qty=10)
        confirmed = self.confirm(order).json()
        line = confirmed["lines"][0]
        self.assertEqual(line["reservedBase"], 4)
        self.assertIsNotNone(line["productionRef"])
        self.assertEqual(stock.get_available(self.item.ref), 0)
        status_rows = get_production_status(source_type="SO", source_id=order["id"])
        self.assertEqual(len(status_rows), 1)
        self.assertEqual(status_rows[0].qty_requested, D("6"))

    def test_confirm_with_no_stock_reserves_nothing_and_requests_it_all(self):
        order = self.create(qty=5)
        confirmed = self.confirm(order).json()
        line = confirmed["lines"][0]
        self.assertEqual(line["reservedBase"], 0)
        self.assertIsNone(line["reservationRef"])
        self.assertIsNotNone(line["productionRef"])
        status_rows = get_production_status(source_type="SO", source_id=order["id"])
        self.assertEqual(status_rows[0].qty_requested, D("5"))

    def test_cancel_releases_reservation_and_production_request(self):
        self.stock_up(4)
        order = self.create(qty=10)
        confirmed = self.confirm(order).json()
        cancelled = self.client.post(
            f"{URL}{order['id']}/cancel/",
            {"version": confirmed["version"], "reason": "Client postponed"},
            format="json",
        ).json()
        self.assertEqual(cancelled["status"], "cancelled")
        self.assertIsNone(cancelled["lines"][0]["reservationRef"])
        self.assertEqual(stock.get_available(self.item.ref), 4)
        status_rows = get_production_status(source_type="SO", source_id=order["id"])
        self.assertTrue(all(row.status == "CANCELLED" for row in status_rows))

    def test_cancel_blocked_once_anything_is_dispatched(self):
        self.stock_up(10)
        order = self.create(qty=10)
        confirmed = self.confirm(order).json()
        line_id = confirmed["lines"][0]["id"]
        dispatched = self.client.post(
            f"{URL}{order['id']}/dispatch/",
            {"version": confirmed["version"], "lines": [{"id": line_id, "qty": 2}]},
            format="json",
        ).json()
        blocked = self.client.post(
            f"{URL}{order['id']}/cancel/",
            {"version": dispatched["version"], "reason": "x"},
            format="json",
        )
        self.assertEqual(blocked.status_code, 409)
        self.assertEqual(blocked.json()["error"]["code"], "already_dispatched")

    def test_dispatch_deducts_stock_and_cannot_exceed_what_is_reserved(self):
        self.stock_up(10)
        order = self.create(qty=10)
        confirmed = self.confirm(order).json()
        line_id = confirmed["lines"][0]["id"]
        self.assertEqual(stock.get_available(self.item.ref), 0)

        over = self.client.post(
            f"{URL}{order['id']}/dispatch/",
            {"version": confirmed["version"], "lines": [{"id": line_id, "qty": 11}]},
            format="json",
        )
        self.assertEqual(over.status_code, 400)
        self.assertEqual(over.json()["error"]["code"], "over_dispatch")

        partial = self.client.post(
            f"{URL}{order['id']}/dispatch/",
            {"version": confirmed["version"], "lines": [{"id": line_id, "qty": 6}]},
            format="json",
        ).json()
        self.assertEqual(partial["status"], "partially_dispatched")
        self.assertEqual(partial["lines"][0]["dispatchedBase"], 6)

        done = self.client.post(
            f"{URL}{order['id']}/dispatch/",
            {"version": partial["version"], "lines": [{"id": line_id, "qty": 4}]},
            format="json",
        ).json()
        self.assertEqual(done["status"], "dispatched")
        self.assertEqual(done["lines"][0]["dispatchedBase"], 10)

        # Stock never went negative, and a fully dispatched order can't be dispatched again.
        self.assertEqual(stock.get_available(self.item.ref), 0)
        nothing_left = self.client.post(
            f"{URL}{order['id']}/dispatch/",
            {"version": done["version"], "lines": [{"id": line_id, "qty": D("0.001")}]},
            format="json",
        )
        self.assertEqual(nothing_left.status_code, 409)
        self.assertEqual(nothing_left.json()["error"]["code"], "invalid_status")

    def test_quotation_conversion_links_both_documents(self):
        from apps.sales import order_services
        from apps.sales.models import Customer, Quotation
        from apps.sales.rules import Actor

        quote = Quotation.objects.create(
            number="QT-TEST-1",
            status="approved",
            customer=Customer.objects.get(code="c-naboodah"),
            salesperson_id=str(self.user.pk),
            created_by=str(self.user.pk),
            date=self.today,
            valid_until=self.today + timedelta(days=30),
            price_basis="Delivered",
        )
        from apps.sales.order_api import SalesOrderWriteSerializer

        actor = Actor(
            str(self.user.pk), "Test", frozenset(["sales_order.create", "quotation.convert"])
        )
        ser = SalesOrderWriteSerializer(data=dict(self.body(), quotationId=quote.pk))
        ser.is_valid(raise_exception=True)
        order = order_services.create_sales_order(dict(ser.validated_data), actor=actor)
        quote.refresh_from_db()
        self.assertEqual(quote.sales_order_id, str(order.pk))
        self.assertEqual(quote.status, "won")
