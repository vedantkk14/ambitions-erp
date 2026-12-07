from rest_framework import serializers


class UserSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    email = serializers.EmailField()
    full_name = serializers.CharField()
    roles = serializers.ListField(child=serializers.CharField())
    permissions = serializers.ListField(child=serializers.CharField())
    mfa_enabled = serializers.BooleanField()
    must_change_password = serializers.BooleanField()


class AuthResultSerializer(serializers.Serializer):
    access = serializers.CharField(required=False)
    user = UserSerializer(required=False)
    status = serializers.ChoiceField(choices=["mfa_required", "mfa_setup_required"], required=False)
    mfa_token = serializers.CharField(required=False)
    backup_codes = serializers.ListField(child=serializers.CharField(), required=False)
    message = serializers.CharField(required=False)


class EmptySerializer(serializers.Serializer):
    pass


class LoginSerializer(serializers.Serializer):
    email = serializers.EmailField()
    password = serializers.CharField(write_only=True, trim_whitespace=False, max_length=1024)


class MFATokenSerializer(serializers.Serializer):
    mfa_token = serializers.CharField(required=False, max_length=2048, write_only=True)


class MFACodeSerializer(MFATokenSerializer):
    code = serializers.RegexField(r"^\d{6}$", required=False, write_only=True)
    backup_code = serializers.CharField(required=False, max_length=100, write_only=True)

    def validate(self, attrs):
        if bool(attrs.get("code")) == bool(attrs.get("backup_code")):
            raise serializers.ValidationError("Provide one verification code.")
        return attrs


class MFAConfirmSerializer(MFATokenSerializer):
    code = serializers.RegexField(r"^\d{6}$", write_only=True)


class RegenerateSerializer(serializers.Serializer):
    current_password = serializers.CharField(
        write_only=True, trim_whitespace=False, max_length=1024
    )
    code = serializers.RegexField(r"^\d{6}$", write_only=True)


class ChangePasswordSerializer(serializers.Serializer):
    current_password = serializers.CharField(
        write_only=True, trim_whitespace=False, max_length=1024
    )
    new_password = serializers.CharField(write_only=True, trim_whitespace=False, max_length=1024)


class ResetRequestSerializer(serializers.Serializer):
    email = serializers.EmailField()


class ResetConfirmSerializer(serializers.Serializer):
    token = serializers.CharField(max_length=256, write_only=True)
    new_password = serializers.CharField(write_only=True, trim_whitespace=False, max_length=1024)


class InvitationSerializer(serializers.Serializer):
    email = serializers.EmailField()
    full_name = serializers.CharField(max_length=254)
    role_code = serializers.CharField(max_length=100)


class AcceptInvitationSerializer(serializers.Serializer):
    token = serializers.CharField(max_length=256, write_only=True)
    password = serializers.CharField(write_only=True, trim_whitespace=False, max_length=1024)


class MFASetupSerializer(serializers.Serializer):
    secret = serializers.CharField()
    otpauth_uri = serializers.CharField()
    qr_svg_data_uri = serializers.CharField()


class SessionSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    ip = serializers.IPAddressField(allow_null=True)
    user_agent = serializers.CharField()
    created_at = serializers.DateTimeField()
    last_activity_at = serializers.DateTimeField()
    is_current = serializers.BooleanField()
