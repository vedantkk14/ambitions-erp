from django.urls import path

from . import document_views as documents
from . import rfq_views as rfq
from . import views

app_name = "purchase"
_one = "requisitions/<str:number>/"
_rfq = "rfqs/<str:number>/"
_sup = f"{_rfq}suppliers/<int:entry>/"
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
    path("documents/", documents.DocumentListView.as_view(), name="documents"),
    path("documents/<int:pk>/", documents.DocumentView.as_view(), name="document"),
    path(
        "documents/<int:pk>/download/",
        documents.DocumentDownloadView.as_view(),
        name="document-download",
    ),
    path("suppliers/", rfq.SupplierListView.as_view(), name="suppliers"),
    path("rfqs/", rfq.RFQListView.as_view(), name="rfqs"),
    path("rfqs/overview/", rfq.RFQOverviewView.as_view(), name="rfq-overview"),
    path("rfqs/pr-lines/", rfq.OpenLinesView.as_view(), name="rfq-pr-lines"),
    path(_rfq, rfq.RFQView.as_view(), name="rfq"),
    path(f"{_rfq}send/", rfq.SendView.as_view(), name="rfq-send"),
    path(f"{_rfq}compare/", rfq.CompareView.as_view(), name="rfq-compare"),
    path(f"{_rfq}select/", rfq.SelectView.as_view(), name="rfq-select"),
    path(
        f"{_rfq}select-recommended/",
        rfq.SelectRecommendedView.as_view(),
        name="rfq-select-recommended",
    ),
    path(f"{_rfq}cancel/", rfq.CancelView.as_view(), name="rfq-cancel"),
    path(f"{_sup}quote/", rfq.QuoteView.as_view(), name="rfq-quote"),
    path(f"{_sup}import/", rfq.ImportView.as_view(), name="rfq-import"),
    path(f"{_sup}files/<str:kind>/", rfq.FileView.as_view(), name="rfq-file"),
    path(f"{_sup}remind/", rfq.RemindView.as_view(), name="rfq-remind"),
    path(f"{_sup}no-response/", rfq.NoResponseView.as_view(), name="rfq-no-response"),
    path(f"{_sup}decline/", rfq.DeclineView.as_view(), name="rfq-decline"),
]
