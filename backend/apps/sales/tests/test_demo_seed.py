import pytest

from apps.accounts.tests.helpers import permission_user
from apps.catalog import services as catalog_services
from apps.core import services as core_services
from apps.sales import services
from apps.sales.models import Quotation


@pytest.mark.django_db
def test_demo_quotes_are_complete_idempotent_and_preserve_edits():
    user = permission_user()
    password = user.password
    catalog_services.seed_masters()
    core_services.seed_masters()
    services.seed_masters()
    assert services.seed_demo_quotations(user=user) == 8
    assert set(Quotation.objects.values_list("status", flat=True)) == {
        "draft",
        "pending_approval",
        "approved",
        "sent",
        "won",
        "lost",
        "expired",
    }
    row = Quotation.objects.get(enquiry_ref="DEMO-QT-001")
    row.project_name = "Preserve my edit"
    row.save()
    assert services.seed_demo_quotations(user=user) == 0
    row.refresh_from_db()
    user.refresh_from_db()
    assert row.project_name == "Preserve my edit"
    assert user.password == password
    assert Quotation.objects.count() == 8
    assert all(
        quote.lines.exists() and quote.activity.exists() for quote in Quotation.objects.all()
    )
