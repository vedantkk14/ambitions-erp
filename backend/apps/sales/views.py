from apps.core.viewsets import make_lookup_viewset

from .models import EnquirySector, EnquiryStatus, JobType, ScopeOfWork
from .serializers import (
    EnquirySectorSerializer,
    EnquiryStatusSerializer,
    JobTypeSerializer,
    ScopeOfWorkSerializer,
)

EnquiryStatusViewSet = make_lookup_viewset(EnquiryStatus, EnquiryStatusSerializer)
EnquirySectorViewSet = make_lookup_viewset(EnquirySector, EnquirySectorSerializer)
ScopeOfWorkViewSet = make_lookup_viewset(ScopeOfWork, ScopeOfWorkSerializer)
JobTypeViewSet = make_lookup_viewset(JobType, JobTypeSerializer)
