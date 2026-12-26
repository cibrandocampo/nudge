from django.conf import settings
from django.contrib.auth import login as django_login
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.db import transaction
from django.http import HttpResponseForbidden, HttpResponseRedirect
from django.views.decorators.csrf import csrf_exempt
from rest_framework import status
from rest_framework.decorators import api_view, authentication_classes, permission_classes, throttle_classes
from rest_framework.exceptions import AuthenticationFailed, ParseError
from rest_framework.permissions import AllowAny, IsAdminUser
from rest_framework.response import Response
from rest_framework_simplejwt.exceptions import InvalidToken, TokenError
from rest_framework_simplejwt.tokens import AccessToken, RefreshToken

from apps.core.mixins import parse_http_date
from apps.notifications.push import notify_contact_added
from apps.routines.models import Routine, Stock

from .accounts import (
    OFF,
    PASSWORD,
    PIN,
    SIGNUP,
    SIGNUP_ACCESS,
    SSO,
    EmailTaken,
    approve_signup,
    complete_setup,
    finish_pin_registration,
    is_on,
    register_by_pin,
    reject_signup,
    sign_in_levels,
    signup_requests,
    takes_new_people,
)
from .auth_cookies import (
    clear_refresh_cookie,
    new_session_token,
    origin_allowed,
    refresh_from,
    reusable_session,
    revoke_session,
    session_revoked,
    set_refresh_cookie,
    start_session,
    with_session_id,
)
from .email_validation import is_disposable_email
from .models import User
from .password_link import InvalidLink, set_password
from .serializers import (
    ContactSerializer,
    LoginStartSerializer,
    LoginVerifySerializer,
    PasswordLinkSerializer,
    SafeTokenRefreshSerializer,
    SetupSerializer,
    SignupRequestSerializer,
    UserSerializer,
    UserUpdateSerializer,
)
from .services import clear_failed_logins, is_login_locked, issue_otp, record_failed_login, resolve_lang, verify_otp
from .throttles import (
    ChangePasswordThrottle,
    EmailDestThrottle,
    LoginStartThrottle,
    LoginVerifyThrottle,
    PasswordLinkThrottle,
    RefreshThrottle,
)


@api_view(["GET"])
@permission_classes([AllowAny])
def auth_config(request):
    """Public, unauthenticated: which ways in the sign-in screen shows. An SSO name
    that is null means there is no button."""
    levels = sign_in_levels()
    return Response(
        {
            "email_form": levels[PIN] != OFF or levels[PASSWORD] != OFF,
            "allow_self_signup": levels[PIN] in (SIGNUP, SIGNUP_ACCESS),
            "sso_name": settings.OIDC_PROVIDER_NAME if levels[SSO] != OFF else None,
        }
    )


APPROVAL_PENDING = {"error": "approval_pending"}
INVALID = {"error": "invalid"}
METHOD_OFF = {"error": "method_off"}


@csrf_exempt
def admin_access(request):
    """Validate a JWT token and create a Django session, then redirect to /admin/."""
    if request.method != "POST":
        return HttpResponseForbidden("Method not allowed.")
    token_str = request.POST.get("token", "")
    try:
        token = AccessToken(token_str)
        user = User.objects.get(id=token["user_id"])
    except TokenError, InvalidToken, User.DoesNotExist, KeyError:
        return HttpResponseForbidden("Invalid or expired token.")

    if not (user.is_active and user.is_staff):
        return HttpResponseForbidden("Staff access required.")

    django_login(request, user, backend="django.contrib.auth.backends.ModelBackend")
    return HttpResponseRedirect("/admin/")


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([LoginStartThrottle, EmailDestThrottle])
def login_start(request):
    """Step 1 of the email form: how does the account of this email sign in?

    `{"method": "otp" | "password" | "sso"}`, with the code already on its way for
    `otp`. An email without account registers one if the administrators let PIN
    take new people. Otherwise `{"error": ...}`: `user_not_found` (404, a
    deactivated account included) or, with 403, `approval_pending`, `method_off`
    or `not_activated` (its password was never set).
    """
    serializer = LoginStartSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    email = serializer.validated_data["email"]
    not_found = Response({"error": "user_not_found"}, status=status.HTTP_404_NOT_FOUND)

    user = User.objects.filter(email__iexact=email).first()
    if user is None or (user.auth_method == PIN and user.state == User.UNFINISHED):
        if not takes_new_people(PIN):
            return not_found
        if user is None:
            if settings.BLOCK_DISPOSABLE_EMAIL and is_disposable_email(email):
                return Response({"error": "disposable_email"}, status=status.HTTP_400_BAD_REQUEST)
            user = register_by_pin(email, resolve_lang(request))
        issue_otp(user, is_signup=True, lang=user.language)
        return Response({"method": PIN})

    if user.state == User.DEACTIVATED:
        return not_found
    if user.state == User.WAITING:
        return Response(APPROVAL_PENDING, status=status.HTTP_403_FORBIDDEN)
    if not is_on(user.auth_method):
        return Response(METHOD_OFF, status=status.HTTP_403_FORBIDDEN)
    if user.state == User.UNFINISHED:
        return Response({"error": "not_activated"}, status=status.HTTP_403_FORBIDDEN)
    if user.auth_method == PIN:
        issue_otp(user, is_signup=False, lang=user.language)
    return Response({"method": user.auth_method})


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([LoginVerifyThrottle])
def login_verify(request):
    """Step 2 of the email form: `{email, code}` or `{email, password}`, whichever
    the account uses. Answers with a session (`session_response`), or 403
    `approval_pending` for a new account that waits for an administrator and
    `setup_required` for the administrator made from `.env` (see `setup`).
    """
    serializer = LoginVerifySerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    code = serializer.validated_data.get("code")
    invalid = Response(INVALID, status=status.HTTP_400_BAD_REQUEST)

    user = User.objects.filter(email__iexact=serializer.validated_data["email"]).first()
    if user is None or user.state in (User.WAITING, User.DEACTIVATED):
        return invalid
    if user.auth_method != (PASSWORD if code is None else PIN):
        return Response({"error": "method_mismatch"}, status=status.HTTP_400_BAD_REQUEST)
    if not is_on(user.auth_method):
        return Response(METHOD_OFF, status=status.HTTP_403_FORBIDDEN)

    if code is not None:
        if not verify_otp(user, code):
            return invalid
        state = finish_pin_registration(user)
        if state == User.WAITING:
            return Response(APPROVAL_PENDING, status=status.HTTP_403_FORBIDDEN)
        return session_response(user) if state == User.ACTIVE else invalid

    refusal = _wrong_password(user, serializer.validated_data["password"])
    if refusal:
        return refusal
    if user.setup_pending:
        return Response({"error": "setup_required"}, status=status.HTTP_403_FORBIDDEN)
    return session_response(user)


def _wrong_password(user, password):
    """The answer to a password that does not open the account, or None. Wrong ones
    are counted, and too many lock it for a while."""
    if user.state != User.ACTIVE:
        return Response(INVALID, status=status.HTTP_400_BAD_REQUEST)
    if is_login_locked(user):
        return Response({"error": "locked"}, status=status.HTTP_429_TOO_MANY_REQUESTS)
    if not user.check_password(password):
        record_failed_login(user)
        return Response(INVALID, status=status.HTTP_400_BAD_REQUEST)
    clear_failed_logins(user)
    return None


@api_view(["POST"])
@authentication_classes([])
@permission_classes([AllowAny])
@throttle_classes([LoginVerifyThrottle])
def setup(request):
    """The first administrator: the email and password of `.env`, their details and
    a password of their own. Works once, and answers with a session."""
    serializer = SetupSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    data = serializer.validated_data
    invalid = Response(INVALID, status=status.HTTP_400_BAD_REQUEST)

    user = User.objects.filter(email__iexact=data["email"], setup_pending=True).first()
    if user is None:
        return invalid
    if not is_on(PASSWORD):
        return Response(METHOD_OFF, status=status.HTTP_403_FORBIDDEN)
    refusal = _wrong_password(user, data["password"])
    if refusal:
        return refusal
    if data["new_password"] == data["password"]:
        return Response({"error": "same_password"}, status=status.HTTP_400_BAD_REQUEST)
    user.email, user.first_name, user.last_name = data["new_email"], data["first_name"], data["last_name"]
    try:
        validate_password(data["new_password"], user)  # not like the new details either
        user = complete_setup(
            user.pk,
            data["new_email"],
            data["new_password"],
            first_name=data["first_name"],
            last_name=data["last_name"],
        )
    except ValidationError as exc:
        return Response({"error": "weak_password", "detail": exc.messages[0]}, status=status.HTTP_400_BAD_REQUEST)
    except EmailTaken:
        return Response({"error": "email_taken"}, status=status.HTTP_409_CONFLICT)
    return session_response(user) if user else invalid


@api_view(["POST"])
@authentication_classes([])  # a session of before in the browser does not matter
@permission_classes([AllowAny])
@throttle_classes([PasswordLinkThrottle])
def password_link(request):
    """`{uid, token, password}`, from the link sent by email: sets the password and
    answers with a session. 400 `invalid_link` or `weak_password` (with the reason
    in `detail`), 403 `method_off`."""
    serializer = PasswordLinkSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    if not is_on(PASSWORD):
        return Response(METHOD_OFF, status=status.HTTP_403_FORBIDDEN)
    try:
        user = set_password(**serializer.validated_data)
    except InvalidLink:
        return Response({"error": "invalid_link"}, status=status.HTTP_400_BAD_REQUEST)
    except ValidationError as exc:
        return Response({"error": "weak_password", "detail": exc.messages[0]}, status=status.HTTP_400_BAD_REQUEST)
    return session_response(user)


def session_response(user):
    """A new session: the answer of every way in that ends in a request of the page."""
    refresh = start_session(user)
    is_new = not (user.first_name or user.last_name)
    response = Response(
        {
            "access": str(refresh.access_token),
            # For an installed PWA that still keeps its session in
            # localStorage (one version of overlap). TODO(v2.11): drop it.
            "refresh": str(refresh),
            "is_new": is_new,
        }
    )
    set_refresh_cookie(response, refresh)
    return response


@api_view(["POST"])
@authentication_classes([])
@permission_classes([AllowAny])
@throttle_classes([RefreshThrottle])
def refresh_session(request):
    """Rotate the refresh token: a new access token in the body, the new
    refresh token in the httpOnly cookie.

    Unauthenticated: an expired access token in the header must not turn this
    into a 401. The credential is the refresh token, from the cookie (or, for
    an installed PWA still on localStorage, the body; then the answer carries
    it in the body too, and the cookie takes over from there).
    """
    token, via_cookie = refresh_from(request)
    if via_cookie and not origin_allowed(request):
        return Response({"code": "bad_origin"}, status=status.HTTP_403_FORBIDDEN)
    if token is None:
        response = Response({"code": "no_refresh"}, status=status.HTTP_401_UNAUTHORIZED)
        clear_refresh_cookie(response)
        return response
    if session_revoked(token):
        # Signed out: no token of that session refreshes, whatever its state.
        response = Response({"code": "token_not_valid"}, status=status.HTTP_401_UNAUTHORIZED)
        clear_refresh_cookie(response)
        return response

    serializer = SafeTokenRefreshSerializer(data={"refresh": token})
    try:
        # One transaction: SimpleJWT blacklists the old token and saves the
        # new one in two writes, and a concurrent refresh must never see the
        # first without the second (it would read as a logout).
        with transaction.atomic():
            serializer.is_valid(raise_exception=True)
    except (TokenError, AuthenticationFailed) as exc:
        reuse = reusable_session(token)
        user = User.objects.filter(pk=reuse[0], is_active=True).first() if reuse else None
        if user is not None:
            # Rotated a moment ago and its successor never reached this
            # browser (or another tab sent it too): the reuse window issues a
            # new token in the same session instead of ending it.
            return _session_response(new_session_token(user, sid=reuse[1]), via_cookie)
        # The codes of the former SimpleJWT view: `token_not_valid`, or the
        # serializer's own (`no_active_account` for a deleted account).
        detail = exc.detail if isinstance(exc, AuthenticationFailed) else None
        code = str(detail.get("code")) if isinstance(detail, dict) else "token_not_valid"
        response = Response({"code": code}, status=status.HTTP_401_UNAUTHORIZED)
        clear_refresh_cookie(response)
        return response

    refresh = with_session_id(RefreshToken(serializer.validated_data["refresh"]))
    return _session_response(refresh, via_cookie)


def _session_response(refresh, via_cookie):
    """`{access}` and the refresh token in the cookie (and, for a client still
    on localStorage, in the body too: TODO(v2.11) drop the body refresh)."""
    body = {"access": str(refresh.access_token)}
    if not via_cookie:
        body["refresh"] = str(refresh)
    response = Response(body)
    set_refresh_cookie(response, refresh)
    return response


@api_view(["POST"])
@authentication_classes([])
@permission_classes([AllowAny])
def logout(request):
    """Revoke a refresh token. Always answers 204: nothing may block signing out.

    Unauthenticated on purpose. The credential is the refresh token itself, and
    whoever holds it could already use it, so revoking only takes power away.
    An expired access token in the header must not turn this into a 401.
    """
    try:
        refresh, via_cookie = refresh_from(request)
    except ParseError:
        refresh, via_cookie = None, False
    if via_cookie and not origin_allowed(request):
        # Another site pushing this browser to sign out: ignore it.
        return Response(status=status.HTTP_204_NO_CONTENT)
    if refresh is not None:
        revoke_session(refresh)  # the whole session, forks of the reuse window included
        try:
            RefreshToken(refresh).blacklist()
        except TokenError:
            pass  # Already invalid or expired: there is nothing left to revoke.
    response = Response(status=status.HTTP_204_NO_CONTENT)
    clear_refresh_cookie(response)
    return response


@api_view(["POST"])
@throttle_classes([ChangePasswordThrottle])
def change_password(request):
    current = request.data.get("current_password", "")
    new = request.data.get("new_password", "")
    if not request.user.check_password(current):
        return Response({"detail": "Incorrect current password."}, status=status.HTTP_400_BAD_REQUEST)
    try:
        validate_password(new, request.user)
    except ValidationError as e:
        return Response({"detail": e.messages[0]}, status=status.HTTP_400_BAD_REQUEST)
    request.user.set_password(new)
    request.user.save(update_fields=["password"])
    return Response({"detail": "Password changed."})


@api_view(["GET", "PATCH"])
def me(request):
    if request.method == "GET":
        serializer = UserSerializer(request.user, context={"request": request})
        return Response(serializer.data)

    # Optimistic concurrency: If-Unmodified-Since is compared against the
    # user's `settings_updated_at` field (bumped only on settings changes by
    # UserUpdateSerializer).
    header = request.headers.get("If-Unmodified-Since")
    if header:
        since = parse_http_date(header)
        if since is None:
            return Response(
                {"error": "Invalid If-Unmodified-Since header"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        server_value = request.user.settings_updated_at
        if server_value.replace(microsecond=0) > since.replace(microsecond=0):
            return Response(
                {
                    "error": "conflict",
                    "current": UserSerializer(request.user, context={"request": request}).data,
                },
                status=status.HTTP_412_PRECONDITION_FAILED,
            )

    serializer = UserUpdateSerializer(request.user, data=request.data, partial=True)
    if serializer.is_valid():
        serializer.save()
        return Response(UserSerializer(request.user, context={"request": request}).data)
    return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


@api_view(["GET"])
@permission_classes([IsAdminUser])
def signup_request_list(request):
    """The accounts waiting for an administrator, oldest first."""
    waiting = signup_requests().select_related("external_identity")
    return Response(SignupRequestSerializer(waiting, many=True).data)


@api_view(["POST"])
@permission_classes([IsAdminUser])
def signup_request_approve(request, pk):
    try:
        approve_signup(pk)
    except User.DoesNotExist:
        return Response({"detail": "Request not found."}, status=status.HTTP_404_NOT_FOUND)
    return Response(status=status.HTTP_204_NO_CONTENT)


@api_view(["POST"])
@permission_classes([IsAdminUser])
def signup_request_reject(request, pk):
    if not reject_signup(pk):
        return Response({"detail": "Request not found."}, status=status.HTTP_404_NOT_FOUND)
    return Response(status=status.HTTP_204_NO_CONTENT)


@api_view(["GET", "POST"])
def contact_list_create(request):
    if request.method == "GET":
        contacts = request.user.contacts.all().order_by("first_name", "last_name", "email")
        return Response(ContactSerializer(contacts, many=True).data)

    email = (request.data.get("email") or "").strip().lower()
    if not email:
        return Response({"detail": "Email is required."}, status=status.HTTP_400_BAD_REQUEST)

    target = User.objects.filter(email__iexact=email, is_active=True).first()
    if not target:
        return Response({"detail": "User not found."}, status=status.HTTP_404_NOT_FOUND)

    if target == request.user:
        return Response({"detail": "You cannot add yourself as a contact."}, status=status.HTTP_400_BAD_REQUEST)

    if request.user.contacts.filter(pk=target.pk).exists():
        return Response({"detail": "Already a contact."}, status=status.HTTP_400_BAD_REQUEST)

    request.user.contacts.add(target)
    notify_contact_added(request.user, target)
    return Response(ContactSerializer(target).data, status=status.HTTP_201_CREATED)


@api_view(["DELETE"])
def contact_delete(request, pk):
    target = request.user.contacts.filter(pk=pk).first()
    if not target:
        return Response({"detail": "Contact not found."}, status=status.HTTP_404_NOT_FOUND)

    request.user.contacts.remove(target)

    # Cascade: remove sharing between both users
    for routine in Routine.objects.filter(user=request.user, shared_with=target):
        routine.shared_with.remove(target)
    for stock in Stock.objects.filter(user=request.user, shared_with=target):
        stock.shared_with.remove(target)
    for routine in Routine.objects.filter(user=target, shared_with=request.user):
        routine.shared_with.remove(request.user)
    for stock in Stock.objects.filter(user=target, shared_with=request.user):
        stock.shared_with.remove(request.user)

    return Response(status=status.HTTP_204_NO_CONTENT)
