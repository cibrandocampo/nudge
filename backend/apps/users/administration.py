"""What administrators do from Settings: who may sign in and how, and the accounts.
The rules are in `accounts.py`."""

from django.conf import settings
from rest_framework import serializers, status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAdminUser
from rest_framework.response import Response

from . import accounts, password_link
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
        except password_link.NoSiteUrl:
            return _refused("no_site_url", "NUDGE_SITE_URL is not set: the link would lead nowhere.")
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
    # Since when it waits for an administrator; null for the rest.
    requested_at = serializers.DateTimeField(source="approval_requested_at", read_only=True)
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
            "requested_at",
            "external_username",
            "last_login",
        ]
        read_only_fields = ["last_login"]
        # Whether the email is free depends on who has it: `accounts` tells.
        extra_kwargs = {"email": {"validators": []}}


def _account_response(pk: int, link_sent: bool | None = None, **kwargs) -> Response:
    """The account as it is now; with `link_sent` when it was due an email."""
    data = AccountSerializer(User.objects.select_related("external_identity").get(pk=pk)).data
    if link_sent is not None:
        data["link_sent"] = link_sent
    return Response(data, **kwargs)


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
    user, link_sent = accounts.add_account(lang=request.user.language, **data)
    return _account_response(user.pk, link_sent, status=status.HTTP_201_CREATED)


@api_view(["PATCH", "DELETE"])
@permission_classes([IsAdminUser])
@_answer_refusals
def user_detail(request, pk):
    if request.method == "DELETE":
        accounts.delete_account(pk)
        return Response(status=status.HTTP_204_NO_CONTENT)
    serializer = AccountSerializer(data=request.data, partial=True)
    serializer.is_valid(raise_exception=True)
    return _account_response(pk, accounts.change_account(pk, serializer.validated_data))


@api_view(["POST"])
@permission_classes([IsAdminUser])
@_answer_refusals
def user_approve(request, pk):
    return _account_response(pk, accounts.approve_signup(pk))


@api_view(["POST"])
@permission_classes([IsAdminUser])
def user_reject(request, pk):
    """Delete a waiting account. Not one that another administrator has just let in,
    which is why it is not a plain DELETE."""
    if not accounts.reject_signup(pk):
        return Response(NOT_FOUND, status=status.HTTP_404_NOT_FOUND)
    return Response(status=status.HTTP_204_NO_CONTENT)


@api_view(["POST"])
@permission_classes([IsAdminUser])
@_answer_refusals
def user_send_link(request, pk):
    """Email the person a link to choose a password: the first one, or a new one."""
    user = User.objects.get(pk=pk)
    if not accounts.is_on(User.PASSWORD):
        raise accounts.MethodOff
    if not password_link.can_use_link(user):
        return _refused("no_link", "That account does not use a password, or is closed.")
    password_link.require_site_url()
    if not password_link.send_link(user):
        return Response({"detail": "The email could not be sent."}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
    return Response(status=status.HTTP_204_NO_CONTENT)
