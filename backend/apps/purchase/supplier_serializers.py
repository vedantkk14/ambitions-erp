"""Input rules for suppliers and mappings."""

from rest_framework import serializers

from .models import Supplier

PAYMENT_TERMS = ("Advance", "Net 30", "Net 45", "Net 60", "Net 90", "LC at sight", "LC 90 days")
DOC_TYPES = (
    "ISO 9001", "ISO 14001", "ISO 45001", "Trade licence", "VAT certificate", "Mill certificate", "Other",  # noqa: E501
)  # fmt: skip


def _status(value):
    if value not in Supplier.Status.values:
        raise serializers.ValidationError("Choose Active, On hold or Blacklisted.")
    return value


class ContactSerializer(serializers.Serializer):
    id = serializers.CharField(required=False, allow_blank=True, max_length=20)
    name = serializers.CharField(min_length=2, max_length=120)
    role = serializers.CharField(required=False, allow_blank=True, max_length=80, default="")
    email = serializers.EmailField(required=False, allow_blank=True, default="")
    phone = serializers.RegexField(
        r"^[+\d][\d\s-]{6,}$", required=False, allow_blank=True, default=""
    )
    primary = serializers.BooleanField(default=False)


class SupplierDocumentSerializer(serializers.Serializer):
    id = serializers.CharField(required=False, allow_blank=True, max_length=20)
    type = serializers.ChoiceField(choices=DOC_TYPES)
    number = serializers.CharField(max_length=60)
    expiry = serializers.DateField()
    file_name = serializers.CharField(required=False, allow_blank=True, max_length=200, default="")


class BankSerializer(serializers.Serializer):
    bank_name = serializers.CharField(allow_blank=True, max_length=120, default="")
    account_name = serializers.CharField(allow_blank=True, max_length=120, default="")
    iban = serializers.RegexField(
        r"^([A-Z]{2}\d{2}[A-Z0-9]{10,30})?$", allow_blank=True, default=""
    )
    swift = serializers.RegexField(
        r"^([A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?)?$", allow_blank=True, default=""
    )


class SupplierWriteSerializer(serializers.Serializer):
    name = serializers.CharField(min_length=2, max_length=160)
    type = serializers.ChoiceField(choices=Supplier.Kind.choices)
    categories = serializers.ListField(child=serializers.CharField(max_length=80), min_length=1)
    country = serializers.CharField(min_length=2, max_length=80)
    city = serializers.CharField(required=False, allow_blank=True, max_length=80, default="")
    address = serializers.CharField(required=False, allow_blank=True, default="")
    trn = serializers.RegexField(r"^(\d{15})?$", required=False, allow_blank=True, default="")
    trade_licence_no = serializers.CharField(
        required=False, allow_blank=True, max_length=60, default=""
    )
    trade_licence_expiry = serializers.DateField(required=False, allow_null=True, default=None)
    currency = serializers.CharField(max_length=8)
    payment_terms = serializers.ChoiceField(choices=PAYMENT_TERMS)
    lead_time_days = serializers.IntegerField(min_value=0, max_value=365)
    status = serializers.CharField(default="ACTIVE", max_length=12)
    status_reason = serializers.CharField(
        required=False, allow_blank=True, max_length=255, default=""
    )
    contacts = ContactSerializer(many=True, required=False, default=list)
    documents = SupplierDocumentSerializer(many=True, required=False, default=list)
    bank = BankSerializer(required=False, allow_null=True)
    version = serializers.IntegerField(required=False)

    def validate_trn(self, value):
        if value and not value.isdigit():
            raise serializers.ValidationError("A TRN has 15 digits.")
        return value

    def validate_status(self, value):
        return _status(value)


class SupplierStatusSerializer(serializers.Serializer):
    status = serializers.CharField(max_length=12)
    reason = serializers.CharField(required=False, allow_blank=True, max_length=255, default="")
    version = serializers.IntegerField()

    def validate_status(self, value):
        return _status(value)


class MappingWriteSerializer(serializers.Serializer):
    item_id = serializers.CharField(max_length=60)
    supplier_id = serializers.CharField(max_length=20)
    supplier_item_code = serializers.CharField(
        required=False, allow_blank=True, max_length=60, default=""
    )
    purchase_uom = serializers.CharField(max_length=16)
    conversion = serializers.DecimalField(max_digits=18, decimal_places=6, min_value=0)
    last_price = serializers.IntegerField(min_value=0, required=False, allow_null=True)
    currency = serializers.CharField(max_length=8, required=False, allow_blank=True)
    moq = serializers.DecimalField(
        max_digits=18, decimal_places=3, min_value=0, required=False, allow_null=True
    )
    lead_time_days = serializers.IntegerField(min_value=0, required=False, allow_null=True)
    valid_till = serializers.DateField(required=False, allow_null=True)
    preferred = serializers.BooleanField(default=False)
    version = serializers.IntegerField(required=False)

    def validate_conversion(self, value):
        if value <= 0:
            raise serializers.ValidationError("Must be above zero.")
        return value


class MappingRowsSerializer(serializers.Serializer):
    rows = MappingWriteSerializer(many=True)
