from apps.core.serializers import LookupSerializer

from .models import EnquirySector, EnquirySource, EnquiryStatus, JobType, ScopeOfWork


def _meta(model, *extra):
    return type(
        "Meta",
        (LookupSerializer.Meta,),
        {"model": model, "fields": [*LookupSerializer.Meta.fields, *extra]},
    )


class EnquiryStatusSerializer(LookupSerializer):
    Meta = _meta(EnquiryStatus, "color", "stage")


class EnquirySourceSerializer(LookupSerializer):
    Meta = _meta(EnquirySource)


class EnquirySectorSerializer(LookupSerializer):
    Meta = _meta(EnquirySector)


class ScopeOfWorkSerializer(LookupSerializer):
    Meta = _meta(ScopeOfWork, "includes_supply", "includes_delivery", "includes_installation")


class JobTypeSerializer(LookupSerializer):
    Meta = _meta(JobType)
