from django.urls import path

from . import views

app_name = "purchase"
_one = "requisitions/<str:number>/"
urlpatterns = [
    path("requisitions/", views.RequisitionListView.as_view(), name="requisitions"),
    path("requisitions/overview/", views.OverviewView.as_view(), name="requisition-overview"),
    path(
        "requisitions/from-shortages/",
        views.FromShortagesView.as_view(),
        name="requisition-from-shortages",
    ),
    path(_one, views.RequisitionView.as_view(), name="requisition"),
    path(f"{_one}submit/", views.SubmitView.as_view(), name="requisition-submit"),
    path(f"{_one}approve/", views.ApproveView.as_view(), name="requisition-approve"),
    path(f"{_one}reject/", views.RejectView.as_view(), name="requisition-reject"),
    path(f"{_one}cancel/", views.CancelView.as_view(), name="requisition-cancel"),
    path(f"{_one}recheck/", views.RecheckView.as_view(), name="requisition-recheck"),
    path(f"{_one}lock-instead/", views.LockInsteadView.as_view(), name="requisition-lock"),
    path("low-stock/", views.LowStockView.as_view(), name="low-stock"),
    path("items/", views.ItemOptionsView.as_view(), name="items"),
]
