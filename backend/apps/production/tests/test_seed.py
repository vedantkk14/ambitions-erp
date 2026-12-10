from io import StringIO

import pytest

from apps.core.seeding import SeedContext

from .. import models, seed


@pytest.mark.django_db
def test_production_seed_twice_without_duplicates(user):
    context = SeedContext(user=user, stdout=StringIO(), style=None)
    first = seed.run(context)
    second = seed.run(context)
    assert first["created"] == 43
    assert second == {"created": 0, "updated": 0}
    assert models.WorkCentre.objects.count() == 8
    assert models.Machine.objects.count() == 16
    assert models.Operator.objects.count() == 10
    assert models.Shift.objects.count() == 3
    assert models.ReasonCode.objects.count() == 5
    assert models.WorkingCalendar.objects.get().working_weekdays == [0, 1, 2, 3, 4]
    assert "WARNING" in context.stdout.getvalue()
