from django.urls import path

from . import reservation_views as locks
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
    path("reservations/", locks.ReservationListView.as_view(), name="reservations"),
    path(
        "reservations/overview/",
        locks.ReservationOverviewView.as_view(),
        name="reservation-overview",
    ),
    path(
        "reservations/release/", locks.ReservationReleaseView.as_view(), name="reservation-release"
    ),
    path("reservations/<str:ref>/", locks.ReservationDetailView.as_view(), name="reservation"),
    path("shortages/", locks.ShortageListView.as_view(), name="shortages"),
    path("temp-mrs/", locks.TempRequestListView.as_view(), name="temp-mrs"),
    path(
        "temp-mrs/<str:number>/status/",
        locks.TempRequestStatusView.as_view(),
        name="temp-mr-status",
    ),
    path(
        "temp-mrs/<str:number>/check/", locks.TempRequestCheckView.as_view(), name="temp-mr-check"
    ),
    path(
        "temp-mrs/<str:number>/process/",
        locks.TempRequestProcessView.as_view(),
        name="temp-mr-process",
    ),
    path(
        "temp-mrs/<str:number>/cancel/",
        locks.TempRequestCancelView.as_view(),
        name="temp-mr-cancel",
    ),
]
