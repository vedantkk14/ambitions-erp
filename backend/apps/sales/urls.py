from django.urls import include, path
from rest_framework.routers import DefaultRouter

from . import views
from .quotation_api import QuotationViewSet

app_name = "sales"

router = DefaultRouter()
router.include_root_view = False
router.register("enquiry-statuses", views.EnquiryStatusViewSet, basename="enquiry-statuses")
router.register("enquiry-sectors", views.EnquirySectorViewSet, basename="enquiry-sectors")
router.register("scopes-of-work", views.ScopeOfWorkViewSet, basename="scopes-of-work")
router.register("job-types", views.JobTypeViewSet, basename="job-types")

documents = DefaultRouter()
documents.include_root_view = False
documents.register("quotations", QuotationViewSet, basename="quotations")

urlpatterns = [path("masters/", include(router.urls)), path("", include(documents.urls))]
