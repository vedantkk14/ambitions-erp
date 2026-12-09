from datetime import timedelta

from django.core.management import call_command
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.sales.models import Enquiry, EnquirySource, EnquiryStatus

URL = "/api/v1/sales/enquiries/"
QUOTES = "/api/v1/sales/quotations/"
SALES = {"HTTP_X_DEV_USER": "u-omar", "HTTP_X_DEV_ROLE": "sales_executive"}
MANAGER = {"HTTP_X_DEV_USER": "u-sara", "HTTP_X_DEV_ROLE": "sales_manager"}


class EnquiryApiTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command("seed_masters", verbosity=0)

    def setUp(self):
        self.client = APIClient()
        self.source = EnquirySource.objects.get(code="WEBSITE").pk

    def body(self, **extra):
        return {"name": "Rahul Sharma", "mobile": "050 123 4567", "sourceId": self.source, **extra}

    def create(self, headers=SALES, **extra):
        r = self.client.post(URL, self.body(**extra), format="json", **headers)
        self.assertEqual(r.status_code, 201, r.content)
        return r.json()

    def test_create_numbers_and_tidies_the_phone(self):
        a = self.create()
        b = self.create(mobile="+971 55 999 8888", name="Second")
        self.assertEqual((a["number"], b["number"]), ("EN-1001", "EN-1002"))
        self.assertEqual(a["mobile"], "+971 501234567")
        self.assertEqual(a["statusName"], "New")
        self.assertEqual(a["assignedTo"], None)
        for typed in ("00971501234567", "971 50 123 4567", "+971501234567"):
            r = self.client.post(
                f"{URL}check-mobile/", {"mobile": typed}, format="json", **SALES
            ).json()
            self.assertEqual(r["mobileNational"], "501234567", typed)
            self.assertEqual(r["duplicates"][0]["number"], "EN-1001")

    def test_duplicate_number_warns_until_confirmed(self):
        self.create()
        r = self.client.post(URL, self.body(name="Again"), format="json", **SALES)
        self.assertEqual(r.status_code, 409)
        error = r.json()["error"]
        self.assertEqual(error["code"], "duplicate_mobile")
        self.assertEqual(error["details"]["duplicates"][0]["number"], "EN-1001")
        ok = self.client.post(URL, self.body(confirmDuplicate=True), format="json", **SALES)
        self.assertEqual(ok.status_code, 201)

    def test_bad_input_is_rejected(self):
        for bad in ({"mobile": "12"}, {"name": "  "}, {"mobile": "+1 555 123 4567"}):
            r = self.client.post(URL, self.body(**bad), format="json", **SALES)
            self.assertEqual(r.status_code, 400, bad)
        past = str(timezone.now() - timedelta(hours=1))
        r = self.client.post(URL, self.body(followUpAt=past), format="json", **SALES)
        self.assertEqual(r.json()["error"]["details"]["followUpAt"], ["Pick a time in the future."])

    def test_finance_cannot_create(self):
        who = {"HTTP_X_DEV_USER": "u-leena", "HTTP_X_DEV_ROLE": "finance_manager"}
        r = self.client.post(URL, self.body(), format="json", **who)
        self.assertEqual(r.status_code, 403)

    def test_edit_needs_current_version(self):
        row = self.create()
        url = f"{URL}{row['id']}/"
        ok = self.client.put(
            url, self.body(name="Renamed", version=row["version"]), format="json", **SALES
        )
        self.assertEqual(ok.json()["name"], "Renamed")
        stale = self.client.put(url, self.body(version=row["version"]), format="json", **SALES)
        self.assertEqual(stale.json()["error"]["code"], "version_conflict")

    def test_overdue_status_filters_and_counts(self):
        a, b = self.create(), self.create(mobile="055 111 2222", name="Second")
        Enquiry.objects.filter(pk=a["id"]).update(follow_up_at=timezone.now() - timedelta(days=9))
        data = self.client.get(URL).json()
        self.assertEqual((data["total"], data["overdue_count"]), (2, 1))
        row = next(r for r in data["results"] if r["id"] == a["id"])
        self.assertEqual((row["overdue"], row["overdueDays"]), (True, 9))
        won = EnquiryStatus.objects.get(code="WON").pk
        r = self.client.post(f"{URL}{a['id']}/status/", {"statusId": won}, format="json", **SALES)
        self.assertEqual((r.json()["statusStage"], r.json()["followUpAt"]), ("won", None))
        data = self.client.get(URL, {"status": won}).json()
        self.assertEqual([r["id"] for r in data["results"]], [a["id"]])
        self.assertEqual(data["status_counts"]["all"], 2)
        self.assertEqual(self.client.get(URL, {"followup": "overdue"}).json()["count"], 0)
        self.assertEqual(self.client.get(URL, {"q": "2222"}).json()["count"], 1)
        self.assertEqual(self.client.get(URL, {"assigned": "none"}).json()["count"], 2)
        self.assertEqual(b["statusName"], "New")

    def test_assign_and_delete_rules(self):
        row = self.create()
        r = self.client.post(
            f"{URL}{row['id']}/assign/", {"userId": "u-ravi"}, format="json", **SALES
        )
        self.assertEqual(r.json()["assignedToName"], "Ravi Menon")
        bad = self.client.post(f"{URL}{row['id']}/assign/", {"userId": "x"}, format="json", **SALES)
        self.assertEqual(bad.status_code, 400)
        self.assertEqual(self.client.delete(f"{URL}{row['id']}/", **SALES).status_code, 403)
        self.assertEqual(self.client.delete(f"{URL}{row['id']}/", **MANAGER).status_code, 204)

    def test_proposed_value_and_delete_blocked_when_quoted(self):
        row = self.create()
        today = timezone.localdate()
        quote = {
            "customerId": "c-naboodah",
            "salespersonId": "u-omar",
            "date": str(today),
            "validUntil": str(today + timedelta(days=30)),
            "currency": "AED",
            "priceBasis": "Delivered",
            "enquiryRef": row["number"].lower(),
            "lines": [
                {
                    "description": "Fence",
                    "uom": "m",
                    "qty": 10,
                    "unitPrice": 42,
                    "discountPct": 0,
                    "vatPct": 5,
                    "unitCost": 31,
                }
            ],
        }
        self.assertEqual(self.client.post(QUOTES, quote, format="json", **SALES).status_code, 201)
        got = self.client.get(f"{URL}{row['id']}/").json()
        self.assertEqual(got["proposedValue"], 44100)
        blocked = self.client.delete(f"{URL}{row['id']}/", **MANAGER)
        self.assertEqual(blocked.json()["error"]["code"], "in_use")

    def test_import_reports_skipped_rows(self):
        self.create()
        rows = [
            {"name": "A", "mobile": "055 000 1111", "source": "Referral"},
            {"name": "Dup", "mobile": "050 123 4567"},
            {"name": "", "mobile": "055 000 2222"},
            {"name": "B", "mobile": "055 000 3333", "source": "Nowhere"},
        ]
        r = self.client.post(f"{URL}import/", {"rows": rows}, format="json", **SALES).json()
        self.assertEqual(r["created"], 1)
        self.assertEqual([s["row"] for s in r["skipped"]], [3, 4, 5])


class EnquiryQuotationLinkTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command("seed_masters", verbosity=0)

    def setUp(self):
        self.client = APIClient()
        self.today = timezone.localdate()
        source = EnquirySource.objects.get(code="WEBSITE").pk
        r = self.client.post(
            URL,
            {"name": "Rahul Sharma", "mobile": "050 123 4567", "sourceId": source},
            format="json",
            **SALES,
        )
        self.enquiry = r.json()

    def quote(self, customer="c-naboodah", **extra):
        body = {
            "customerId": customer,
            "salespersonId": "u-omar",
            "date": str(self.today),
            "validUntil": str(self.today + timedelta(days=30)),
            "currency": "AED",
            "priceBasis": "Delivered",
            "lines": [
                {
                    "description": "Fence",
                    "uom": "m",
                    "qty": 10,
                    "unitPrice": 42,
                    "discountPct": 0,
                    "vatPct": 5,
                    "unitCost": 31,
                }
            ],
            **extra,
        }
        r = self.client.post(QUOTES, body, format="json", **SALES)
        self.assertEqual(r.status_code, 201, r.content)
        return r.json()

    def act(self, quote, action, **extra):
        return self.client.post(
            f"{QUOTES}{quote['id']}/action/", {"action": action, **extra}, format="json", **SALES
        )

    def status(self):
        return self.client.get(f"{URL}{self.enquiry['id']}/").json()

    def test_convert_to_customer_is_idempotent_and_guards_name_clash(self):
        url = f"{URL}{self.enquiry['id']}/convert-to-customer/"
        first = self.client.post(url, **SALES)
        self.assertEqual(first.status_code, 200, first.content)
        customer = first.json()["customer"]
        self.assertEqual(customer["contacts"][0]["phone"], "+971 501234567")
        self.assertEqual(first.json()["enquiry"]["customerName"], "Rahul Sharma")
        self.assertEqual(self.client.post(url, **SALES).json()["customer"]["id"], customer["id"])
        source = EnquirySource.objects.get(code="WEBSITE").pk
        other = self.client.post(
            URL,
            {"name": "rahul sharma", "mobile": "055 111 2222", "sourceId": source},
            format="json",
            **SALES,
        ).json()
        clash = self.client.post(f"{URL}{other['id']}/convert-to-customer/", **SALES)
        self.assertEqual(clash.json()["error"]["code"], "customer_exists")

    def test_quotation_drives_the_enquiry_status(self):
        q = self.quote(enquiryId=self.enquiry["id"])
        self.assertEqual(q["enquiryRef"], self.enquiry["number"])
        got = self.status()
        self.assertEqual(
            (got["statusName"], got["customerName"], got["quotationCount"]),
            ("Under Estimation", "Al Naboodah Group Enterprises", 1),
        )
        self.act(q, "submit")
        self.act(q, "send")
        self.assertEqual(self.status()["statusName"], "Quotation Sent")
        self.act(q, "won")
        self.assertEqual(self.status()["statusStage"], "won")

    def test_lost_only_when_no_other_live_quotation(self):
        a = self.quote(enquiryId=self.enquiry["id"])
        b = self.quote(enquiryId=self.enquiry["id"])
        self.assertEqual(
            self.act(self.client.get(f"{QUOTES}{a['id']}/").json(), "submit").status_code, 200
        )
        self.act(a, "send")
        self.act(a, "lost", reason="Price")
        self.assertNotEqual(self.status()["statusStage"], "lost")
        self.act(b, "submit")
        self.act(b, "send")
        self.act(b, "lost", reason="Price")
        self.assertEqual(self.status()["statusStage"], "lost")

    def test_typed_ref_links_and_options_lists_the_enquiry(self):
        q = self.quote(enquiryRef=self.enquiry["number"].lower())
        self.assertEqual(q["enquiryId"], self.enquiry["id"])
        options = self.client.get(f"{URL}options/").json()
        self.assertEqual(options[0]["number"], self.enquiry["number"])
        self.assertEqual(self.client.get(QUOTES, {"q": self.enquiry["number"]}).json()["count"], 1)
        self.assertEqual(
            self.client.delete(f"{URL}{self.enquiry['id']}/", **MANAGER).status_code, 409
        )


class EnquiryDashboardTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command("seed_masters", verbosity=0)

    def setUp(self):
        self.client = APIClient()
        self.source = EnquirySource.objects.get(code="REFERRAL").pk

    def make(self, number, **extra):
        r = self.client.post(
            URL,
            {
                "name": f"Client {number}",
                "mobile": f"055 000 {number:04d}",
                "sourceId": self.source,
                **extra,
            },
            format="json",
            **SALES,
        )
        self.assertEqual(r.status_code, 201, r.content)
        return r.json()

    def test_kpis_trends_and_lists(self):
        a, b, c = self.make(1), self.make(2), self.make(3)
        Enquiry.objects.filter(pk=a["id"]).update(follow_up_at=timezone.now() - timedelta(days=2))
        won = EnquiryStatus.objects.get(code="WON").pk
        lost = EnquiryStatus.objects.get(code="LOST").pk
        self.client.post(f"{URL}{b['id']}/status/", {"statusId": won}, format="json", **SALES)
        self.client.post(f"{URL}{c['id']}/status/", {"statusId": lost}, format="json", **SALES)
        data = self.client.get(f"{URL}dashboard/").json()
        k = data["kpis"]
        self.assertEqual((k["newThisMonth"], k["open"], k["overdue"]), (3, 1, 1))
        self.assertEqual((k["wonCount"], k["decidedCount"], k["winRate"]), (1, 2, 50.0))
        self.assertEqual(k["createdRecent"], 3)
        self.assertEqual(k["noFollowUp"], 0)
        daily, monthly = data["trends"]["30d"], data["trends"]["6m"]
        self.assertEqual((len(daily["labels"]), len(monthly["labels"])), (30, 6))
        self.assertEqual(
            (sum(daily["new"]), monthly["new"][-1], monthly["won"][-1], monthly["lost"][-1]),
            (3, 3, 1, 1),
        )
        self.assertEqual([s["count"] for s in data["byStatus"] if s["name"] == "New"], [1])
        self.assertEqual(data["bySource"][0]["name"], "Referral")
        self.assertEqual([e["id"] for e in data["attention"]], [a["id"]])
        # Reopening clears the closing time, so it leaves the won/lost counts.
        new = EnquiryStatus.objects.get(code="NEW").pk
        self.client.post(f"{URL}{b['id']}/status/", {"statusId": new}, format="json", **SALES)
        again = self.client.get(f"{URL}dashboard/").json()
        self.assertEqual(again["trends"]["6m"]["won"][-1], 0)
