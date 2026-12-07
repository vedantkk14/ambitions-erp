"""Versioned API routes and API documentation."""

from django.conf import settings
from django.contrib import admin
from django.urls import include, path
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView

urlpatterns = [
    path("api/v1/auth/", include("apps.accounts.urls")),
    path("api/schema/", SpectacularAPIView.as_view(), name="schema"),
    path("api/docs/", SpectacularSwaggerView.as_view(url_name="schema"), name="swagger-ui"),
    path("api/v1/", include("apps.core.urls")),
    path("api/v1/sales/", include("apps.sales.urls", namespace="sales")),
    path("api/v1/catalog/", include("apps.catalog.urls", namespace="catalog")),
    path("api/v1/inventory/", include("apps.inventory.urls", namespace="inventory")),
    path("api/v1/purchase/", include("apps.purchase.urls", namespace="purchase")),
    path("api/v1/production/", include("apps.production.urls", namespace="production")),
]
if settings.ENABLE_DJANGO_ADMIN:
    urlpatterns.append(path(settings.ADMIN_URL, admin.site.urls))
