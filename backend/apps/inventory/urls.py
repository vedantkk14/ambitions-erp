from django.urls import path

from . import views

app_name = "inventory"
urlpatterns = [
    path("stock/summary/", views.StockSummaryView.as_view(), name="stock-summary"),
    path("stock/overview/", views.StockOverviewView.as_view(), name="stock-overview"),
    path("stock/movements/", views.StockMovementsView.as_view(), name="stock-movements"),
    path("stock/import/", views.StockImportView.as_view(), name="stock-import"),
    path("stock/lookup/", views.StockLookupView.as_view(), name="stock-lookup"),
    path("stock/locations/", views.StockLocationsView.as_view(), name="stock-locations"),
    path("stock/items/<str:item_ref>/", views.StockItemView.as_view(), name="stock-item"),
]
