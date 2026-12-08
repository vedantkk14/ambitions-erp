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
]:
    router.register(prefix, view)
urlpatterns = router.urls
