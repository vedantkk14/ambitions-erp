from django.urls import path
from rest_framework.routers import DefaultRouter

from . import views

app_name = "production"
router = DefaultRouter()
router.include_root_view = False
for prefix, view in [
    ("masters/work-centres", views.WorkCentreViewSet),
    ("masters/machines", views.MachineViewSet),
    ("masters/operators", views.OperatorViewSet),
    ("masters/shifts", views.ShiftViewSet),
    ("masters/reason-codes", views.ReasonCodeViewSet),
    ("masters/calendars", views.CalendarViewSet),
    ("masters/holidays", views.HolidayViewSet),
    ("routings", views.RoutingViewSet),
    ("routing-operations", views.OperationViewSet),
    ("boms", views.BOMViewSet),
    ("bom-lines", views.BOMLineViewSet),
    ("requests", views.ProductionRequestViewSet),
    ("work-orders", views.WorkOrderViewSet),
    ("material-requests", views.MaterialRequestViewSet),
    ("material-request-lines", views.MaterialRequestLineViewSet),
    ("job-cards", views.JobCardViewSet),
    ("production-outputs", views.ProductionOutputViewSet),
    ("qc-inspections", views.QCInspectionViewSet),
]:
    router.register(prefix, view)
urlpatterns = [path("dashboard/", views.DashboardView.as_view(), name="dashboard"), *router.urls]
