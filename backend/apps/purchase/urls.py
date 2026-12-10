from django.urls import include, path
from rest_framework.routers import DefaultRouter

from . import document_views as documents
from . import grn_views as grn
from . import inspection_views as qc
from . import po_views as po
from . import receipt_views as receipts
from . import rfq_views as rfq
from . import supplier_views as sup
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
    path("requisitions/drafts/", views.DraftRequestsView.as_view(), name="requisition-drafts"),
    path(
        "requisitions/drafts/merge/",
        views.DraftMergeView.as_view(),
        name="requisition-drafts-merge",
    ),
    path(
        f"{_one}draft-approve/",
        views.DraftApproveView.as_view(),
        name="requisition-draft-approve",
    ),
    path(f"{_one}draft-reject/", views.DraftRejectView.as_view(), name="requisition-draft-reject"),
    path(_one, views.RequisitionView.as_view(), name="requisition"),
    path(f"{_one}submit/", views.SubmitView.as_view(), name="requisition-submit"),
    path(f"{_one}approve/", views.ApproveView.as_view(), name="requisition-approve"),
    path(f"{_one}reject/", views.RejectView.as_view(), name="requisition-reject"),
    path(f"{_one}cancel/", views.CancelView.as_view(), name="requisition-cancel"),
    path(f"{_one}recheck/", views.RecheckView.as_view(), name="requisition-recheck"),
    path(f"{_one}lock-instead/", views.LockInsteadView.as_view(), name="requisition-lock"),
    path("low-stock/", views.LowStockView.as_view(), name="low-stock"),
    path("items/", views.ItemOptionsView.as_view(), name="items"),
    path("grns/", grn.GrnListView.as_view(), name="grns"),
    path("grns/counts/", grn.GrnCountsView.as_view(), name="grn-counts"),
    path("grns/<str:number>/", grn.GrnView.as_view(), name="grn"),
    path("grns/<str:number>/post/", grn.GrnPostView.as_view(), name="grn-post"),
    path("returns/<str:number>/", grn.ReturnView.as_view(), name="return"),
    path("returns/<str:number>/post/", grn.ReturnPostView.as_view(), name="return-post"),
    path("inspections/", qc.QueueView.as_view(), name="inspections"),
    path("inspections/counts/", qc.QueueCountsView.as_view(), name="inspection-counts"),
    path("inspections/<str:number>/", qc.InspectionView.as_view(), name="inspection"),
    path(
        "inspections/<str:number>/complete/",
        qc.CompleteView.as_view(),
        name="inspection-complete",
    ),
    path(
        "inspections/<str:number>/resolve-hold/",
        qc.ResolveHoldView.as_view(),
        name="inspection-resolve-hold",
    ),
    path("receipts/", receipts.ReceiptListView.as_view(), name="receipts"),
    path("receipts/counts/", receipts.ReceiptCountsView.as_view(), name="receipt-counts"),
    path("receipts/open-orders/", receipts.OpenOrdersView.as_view(), name="receipt-open-orders"),
    path("receipts/<str:number>/", receipts.ReceiptView.as_view(), name="receipt"),
    path("receipts/<str:number>/post/", receipts.ReceiptPostView.as_view(), name="receipt-post"),
    path(
        "receipts/<str:number>/cancel/",
        receipts.ReceiptCancelView.as_view(),
        name="receipt-cancel",
    ),
    path("purchase-orders/", po.POListView.as_view(), name="orders"),
    path("purchase-orders/overview/", po.POOverviewView.as_view(), name="order-overview"),
    path("purchase-orders/direct/", po.DirectView.as_view(), name="order-direct"),
    path("purchase-orders/<str:number>/", po.POView.as_view(), name="order"),
    path("purchase-orders/<str:number>/submit/", po.SubmitView.as_view(), name="order-submit"),
    path("purchase-orders/<str:number>/approve/", po.ApproveView.as_view(), name="order-approve"),
    path("purchase-orders/<str:number>/reject/", po.RejectView.as_view(), name="order-reject"),
    path("purchase-orders/<str:number>/send/", po.SendView.as_view(), name="order-send"),
    path("purchase-orders/<str:number>/amend/", po.AmendView.as_view(), name="order-amend"),
    path("purchase-orders/<str:number>/cancel/", po.CancelView.as_view(), name="order-cancel"),
    path(
        "purchase-orders/<str:number>/short-close/",
        po.ShortCloseView.as_view(),
        name="order-short-close",
    ),
    path(
        "purchase-orders/<str:number>/revisions/",
        po.RevisionsView.as_view(),
        name="order-revisions",
    ),
    path("purchase-orders/<str:number>/pdf/", po.PdfView.as_view(), name="order-pdf"),
    path("rfqs/<str:number>/po-preview/", po.RfqPreviewView.as_view(), name="rfq-po-preview"),
    path("rfqs/<str:number>/create-pos/", po.CreateFromRfqView.as_view(), name="rfq-create-pos"),
    path("documents/", documents.DocumentListView.as_view(), name="documents"),
    path("documents/<int:pk>/", documents.DocumentView.as_view(), name="document"),
    path(
        "documents/<int:pk>/download/",
        documents.DocumentDownloadView.as_view(),
        name="document-download",
    ),
    path("rfqs/supplier-options/", rfq.SupplierListView.as_view(), name="rfq-supplier-options"),
    path("suppliers/", sup.SupplierListView.as_view(), name="suppliers"),
    path("suppliers/counts/", sup.SupplierCountsView.as_view(), name="supplier-counts"),
    path("suppliers/duplicates/", sup.SupplierDuplicatesView.as_view(), name="supplier-dupes"),
    path("suppliers/<str:code>/", sup.SupplierView.as_view(), name="supplier"),
    path("suppliers/<str:code>/status/", sup.SupplierStatusView.as_view(), name="supplier-status"),
    path("item-suppliers/", sup.MappingListView.as_view(), name="mappings"),
    path("item-suppliers/counts/", sup.MappingCountsView.as_view(), name="mapping-counts"),
    path("item-suppliers/validate/", sup.MappingValidateView.as_view(), name="mapping-validate"),
    path("item-suppliers/bulk/", sup.MappingBulkView.as_view(), name="mapping-bulk"),
    path("item-suppliers/lookups/", sup.MappingLookupsView.as_view(), name="mapping-lookups"),
    path("item-suppliers/<int:pk>/", sup.MappingView.as_view(), name="mapping"),
    path(
        "item-suppliers/<int:pk>/preferred/",
        sup.MappingPreferredView.as_view(),
        name="mapping-preferred",
    ),
    path("catalog-items/", sup.CatalogItemsView.as_view(), name="catalog-items"),
    path("catalog-items/<str:ref>/", sup.CatalogItemView.as_view(), name="catalog-item"),
    path("lookups/", sup.LookupsView.as_view(), name="lookups"),
    path("dashboard/", sup.DashboardView.as_view(), name="dashboard"),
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

masters = DefaultRouter()
masters.include_root_view = False
masters.register(
    "inspection-parameters", qc.InspectionParameterViewSet, basename="inspection-parameters"
)
urlpatterns += [path("masters/", include(masters.urls))]
