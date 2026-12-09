from apps.core.viewsets import make_lookup_viewset

from .models import EnquirySector, EnquirySource, EnquiryStatus, JobType, ScopeOfWork
from .serializers import (
    EnquirySectorSerializer,
    EnquirySourceSerializer,
    EnquiryStatusSerializer,
    JobTypeSerializer,
    ScopeOfWorkSerializer,
)

EnquiryStatusViewSet = make_lookup_viewset(EnquiryStatus, EnquiryStatusSerializer)
EnquirySectorViewSet = make_lookup_viewset(EnquirySector, EnquirySectorSerializer)
EnquirySourceViewSet = make_lookup_viewset(EnquirySource, EnquirySourceSerializer)
ScopeOfWorkViewSet = make_lookup_viewset(ScopeOfWork, ScopeOfWorkSerializer)
JobTypeViewSet = make_lookup_viewset(JobType, JobTypeSerializer)
