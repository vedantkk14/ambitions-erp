from django.core.management import call_command
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from apps.accounts.tests.helpers import permission_user
from apps.sales.models import EnquirySector, EnquiryStatus, JobType, ScopeOfWork

BASE = "/api/v1/sales/masters/"


@override_settings(SEED_DEV_ALLOWED=True)
class SalesMasterTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command("seed_dev", only="catalog,sales", verbosity=0)

    def setUp(self):
        self.client = APIClient()
        self.user = permission_user()
        self.client.force_authenticate(self.user)

    def test_seed_counts_and_single_default(self):
        self.assertEqual(
            [m.objects.count() for m in (EnquiryStatus, EnquirySector, ScopeOfWork, JobType)],
            [9, 9, 5, 9],
        )
        for m in (EnquiryStatus, EnquirySector, ScopeOfWork, JobType):
            self.assertEqual(m.objects.filter(is_default=True).count(), 1, m)
        self.assertEqual(EnquiryStatus.objects.get(is_default=True).code, "NEW")
        call_command("seed_dev", only="catalog,sales", verbosity=0)
        self.assertEqual(EnquiryStatus.objects.count(), 9)

    def test_system_status_stage_and_code_protected_but_color_editable(self):
        won = EnquiryStatus.objects.get(code="WON")
        url = f"{BASE}enquiry-statuses/{won.pk}/"
        r = self.client.patch(url, {"stage": "open", "version": won.version}, format="json")
        self.assertEqual(r.json()["error"]["code"], "system_record")
        r = self.client.patch(url, {"color": "#112233", "version": won.version}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["color"], "#112233")
        self.assertEqual(self.client.delete(url).json()["error"]["code"], "system_record")

    def test_color_validated(self):
        r = self.client.post(
            f"{BASE}enquiry-statuses/",
            {"code": "X", "name": "X", "color": "red", "stage": "open"},
            format="json",
        )
        self.assertEqual(r.status_code, 400)

    def test_duplicate_and_create_scope_flags(self):
        r = self.client.post(
            f"{BASE}scopes-of-work/", {"code": "supply", "name": "Dup"}, format="json"
        )
        self.assertEqual(r.json()["error"]["code"], "duplicate_code")
        r = self.client.post(
            f"{BASE}scopes-of-work/",
            {"code": "NEW1", "name": "New", "includes_installation": True},
            format="json",
        )
        self.assertEqual(r.status_code, 201)
        self.assertTrue(r.json()["includes_installation"])

    def test_filters(self):
        self.assertEqual(
            self.client.get(f"{BASE}job-types/", {"search": "mesh"}).json()["count"], 1
        )
        self.assertEqual(
            self.client.get(f"{BASE}enquiry-sectors/", {"is_active": "false"}).json()["count"], 0
        )
