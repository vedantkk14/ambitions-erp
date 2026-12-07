from django.urls import include, path
from rest_framework.routers import SimpleRouter

from .models import Country, Currency, Location, StateCounty
from .serializers import (
    CountrySerializer,
    CurrencySerializer,
    LocationSerializer,
    StateCountySerializer,
)
from .views import HealthView
from .viewsets import make_lookup_viewset

app_name = "core"

router = SimpleRouter()
for key, model, serializer in [
    ("countries", Country, CountrySerializer),
    ("states", StateCounty, StateCountySerializer),
    ("currencies", Currency, CurrencySerializer),
    ("locations", Location, LocationSerializer),
]:
    router.register(
        f"core/masters/{key}", make_lookup_viewset(model, serializer), basename=f"master-{key}"
    )

urlpatterns = [
    path("health/", HealthView.as_view(), name="health"),
    path("", include(router.urls)),
]
