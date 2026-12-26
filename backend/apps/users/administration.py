"""What administrators do from Settings: who may sign in and how, and the accounts.
The rules are in `accounts.py`."""

from django.conf import settings
from rest_framework import serializers, status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAdminUser
from rest_framework.response import Response

from . import accounts
from .models import AUTH_METHOD_CHOICES, SignInMethod, User


def _refused(code: str, detail: str) -> Response:
    return Response({"detail": detail, "code": code}, status=status.HTTP_409_CONFLICT)


NOT_FOUND = {"detail": "User not found."}


def _answer_refusals(view):
    """The rules an account or the access table may break, as answers."""

    def answered(request, *args, **kwargs):
        try:
            return view(request, *args, **kwargs)
        except User.DoesNotExist:
            return Response(NOT_FOUND, status=status.HTTP_404_NOT_FOUND)
        except accounts.EmailTaken:
            return _refused("email_taken", "Another account has that email.")
        except accounts.MethodOff:
            return _refused("method_off", "That sign-in method is off.")
        except accounts.MethodFixed:
            return _refused("method_fixed", "An account cannot change to or from SSO.")
        except accounts.LastAdministrator:
            return _refused("last_admin", "No administrator would be able to sign in.")

    return answered


# ── Access table ──────────────────────────────────────────────────────────────


class AccessSerializer(serializers.Serializer):
    sso = serializers.ChoiceField(SignInMethod.LEVELS, required=False)
    otp = serializers.ChoiceField(SignInMethod.LEVELS, required=False)
    password = serializers.ChoiceField(SignInMethod.LEVELS[:2], required=False)  # nobody registers with one

    def validate_sso(self, value):
        if not settings.OIDC_ENABLED:
            raise serializers.ValidationError("SSO has no connection data.")
        return value


@api_view(["GET", "PATCH"])
@permission_classes([IsAdminUser])
@_answer_refusals
def access(request):
    """What each sign-in method allows, and whether SSO can be turned on at all."""
    if request.method == "PATCH":
        serializer = AccessSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        accounts.set_levels(serializer.validated_data)
    return Response({"levels": accounts.sign_in_levels(), "sso_configured": settings.OIDC_ENABLED})


# ── Accounts ──────────────────────────────────────────────────────────────────


class AccountSerializer(serializers.ModelSerializer):
    """An account as administrators see it."""

    method = serializers.ChoiceField(AUTH_METHOD_CHOICES, source="auth_method")
    is_admin = serializers.BooleanField(source="is_staff", required=False)
    is_active = serializers.BooleanField(write_only=True, required=False)
    state = serializers.CharField(read_only=True)
    # The name in the identity provider; null for the rest.
    external_username = serializers.CharField(source="external_identity.username", read_only=True)

    class Meta:
        model = User
        fields = [
            "id",
            "first_name",
            "last_name",
            "email",
            "method",
            "is_admin",
            "is_active",
            "state",
            "external_username",
            "last_login",
        ]
        read_only_fields = ["last_login"]
        # Whether the email is free depends on who has it: `accounts` tells.
        extra_kwargs = {"email": {"validators": []}}


def _account(pk: int) -> User:
    return User.objects.select_related("external_identity").get(pk=pk)


@api_view(["GET", "POST"])
@permission_classes([IsAdminUser])
@_answer_refusals
def user_list(request):
    if request.method == "GET":
        users = User.objects.select_related("external_identity").order_by("first_name", "last_name", "email")
        return Response(AccountSerializer(users, many=True).data)

    serializer = AccountSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    data = dict(serializer.validated_data)
    data.pop("is_active", None)  # how it starts depends on the method
    user = accounts.add_account(lang=request.user.language, **data)
    return Response(AccountSerializer(_account(user.pk)).data, status=status.HTTP_201_CREATED)


@api_view(["PATCH", "DELETE"])
@permission_classes([IsAdminUser])
@_answer_refusals
def user_detail(request, pk):
    """Change an account, or delete it: for a waiting one, that is rejecting it."""
    if request.method == "DELETE":
        accounts.delete_account(pk)
        return Response(status=status.HTTP_204_NO_CONTENT)
    serializer = AccountSerializer(data=request.data, partial=True)
    serializer.is_valid(raise_exception=True)
    accounts.change_account(pk, serializer.validated_data)
    return Response(AccountSerializer(_account(pk)).data)


@api_view(["POST"])
@permission_classes([IsAdminUser])
@_answer_refusals
def user_approve(request, pk):
    accounts.approve_signup(pk)
    return Response(AccountSerializer(_account(pk)).data)
