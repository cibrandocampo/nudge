"""Sign in with the configured identity provider (OpenID Connect).

`oidc_core` speaks the protocol; here is what a proven identity may do in Nudge:
enter the SSO account it belongs to or, the first time, register one. When a PIN or
password account has its email, whoever proves that it is theirs moves it to SSO.
"""

import logging
from dataclasses import asdict
from functools import lru_cache

from django.conf import settings
from django.core import signing
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db import IntegrityError, transaction
from django.http import Http404, HttpResponseRedirect
from django.views.decorators.http import require_GET
from rest_framework import status
from rest_framework.decorators import api_view, authentication_classes, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from oidc_core import Flow, Identity, InvalidResponse, OIDCClient, OIDCConfig, ProviderUnavailable

from .accounts import (
    PIN,
    SSO,
    EmailTaken,
    MethodOff,
    can_move_to_sso,
    create_account,
    is_on,
    move_to_sso,
    new_account_state,
    takes_new_people,
    tell_administrators,
    unproven,
)
from .auth_cookies import set_refresh_cookie, start_session
from .models import ExternalIdentity, User
from .serializers import ProofSerializer
from .services import issue_otp, resolve_lang, verify_otp
from .throttles import EmailDestThrottle, LoginStartThrottle, LoginVerifyThrottle, OIDCThrottle
from .views import INVALID, METHOD_OFF, session_response, wrong_password

logger = logging.getLogger(__name__)

# One cookie for the trip to the provider and then for the account that waits to be
# linked; the salt tells them apart. Lax: the way back is a navigation from another
# site, which leaves out Strict cookies.
COOKIE = "nudge_oidc"
COOKIE_PATH = "/api/auth/oidc/"
COOKIE_AGE = 600  # seconds
FLOW = "users.oidc.flow"
LINK = "users.oidc.link"


@lru_cache(maxsize=1)
def _client(config: OIDCConfig) -> OIDCClient:
    return OIDCClient(config)


def client() -> OIDCClient:
    if not settings.OIDC_ENABLED:
        raise Http404
    return _client(
        OIDCConfig(
            discovery_url=settings.OIDC_DISCOVERY_URL,
            client_id=settings.OIDC_CLIENT_ID,
            client_secret=settings.OIDC_CLIENT_SECRET,
            # From the settings, not the request: behind a proxy its scheme is not the public one.
            redirect_uri=f"{settings.NUDGE_SITE_URL.rstrip('/')}/api/auth/oidc/callback/",
            allow_http=settings.DEBUG,
        )
    )


def _set_cookie(response, value: dict, use: str) -> None:
    response.set_cookie(
        COOKIE,
        signing.dumps(value, salt=use),
        max_age=COOKIE_AGE,
        path=COOKIE_PATH,
        secure=settings.SESSION_COOKIE_SECURE,
        httponly=True,
        samesite="Lax",
    )


def _clear_cookie(response) -> None:
    response.delete_cookie(COOKIE, path=COOKIE_PATH, samesite="Lax")


def _read_cookie(request, use: str) -> dict | None:
    try:
        return signing.loads(request.COOKIES.get(COOKIE, ""), salt=use, max_age=COOKIE_AGE)
    except signing.BadSignature:  # altered, expired, absent or of the other use
        return None


def _to_login(result: str, user: User | None = None) -> HttpResponseRedirect:
    """Back to the login screen, which explains `result`. The cookie is spent
    unless the caller sets it again."""
    logger.info("oidc sign-in: %s (user=%s)", result, user.pk if user else None)
    response = HttpResponseRedirect(f"/login?sso={result}")
    response["Cache-Control"] = "no-store"
    _clear_cookie(response)
    return response


def _throttled(request) -> bool:
    # By hand: these are page loads, and DRF would answer with a page of JSON.
    return not OIDCThrottle().allow_request(request, None)


@require_GET
def start(request):
    """Send the browser to the provider."""
    provider = client()
    if not is_on(SSO):
        return _to_login("off")
    if _throttled(request):
        return _to_login("limited")
    try:
        url, flow = provider.begin()
    except ProviderUnavailable as exc:
        logger.warning("oidc provider unavailable: %s", exc)
        return _to_login("unavailable")
    response = HttpResponseRedirect(url)
    response["Cache-Control"] = "no-store"
    _set_cookie(response, asdict(flow), FLOW)
    return response


@require_GET
def callback(request):
    """The browser is back from the provider. Always ends on the login screen."""
    provider = client()
    if not is_on(SSO):
        return _to_login("off")
    if _throttled(request):
        return _to_login("limited")
    flow = _read_cookie(request, FLOW)
    if flow is None or "error" in request.GET:
        return _to_login("failed")
    try:
        identity = provider.complete(Flow(**flow), request.GET.get("code", ""), request.GET.get("state", ""))
    except ProviderUnavailable as exc:
        logger.warning("oidc provider unavailable: %s", exc)
        return _to_login("unavailable")
    except InvalidResponse as exc:
        logger.warning("oidc answer refused: %s", exc)
        return _to_login("failed")
    return _admit(request, identity)


def _admit(request, identity: Identity) -> HttpResponseRedirect:
    """What a proven identity gets: a session, or a reason not to."""
    if not _usable_email(identity.email):
        return _to_login("no_email")
    known = _find(identity)
    if known is None:
        return _register(request, identity)

    user = known.user
    if user.auth_method != SSO:
        return _email_taken(user, identity)
    # A provider may use the username as `sub` and give it to somebody else later:
    # the email tells them apart, and an administrator can change it here too.
    if user.email.lower() != identity.email.lower():
        return _to_login("email_changed", user)
    if user.state == User.WAITING:
        return _to_login("pending", user)
    if user.state != User.ACTIVE:
        return _to_login("denied", user)
    return _signed_in(user)


def _find(identity: Identity) -> ExternalIdentity | None:
    return (
        ExternalIdentity.objects.filter(issuer=identity.issuer, subject=identity.subject).select_related("user").first()
    )


def _register(request, identity: Identity) -> HttpResponseRedirect:
    holder = User.objects.filter(email__iexact=identity.email).exclude(pk__in=unproven(identity.email)).first()
    if holder:
        if _find(identity):  # it was this person, in another tab, a moment ago
            return _admit(request, identity)
        return _email_taken(holder, identity)
    if not takes_new_people(SSO):
        return _to_login("no_account")
    try:
        with transaction.atomic():
            user = create_account(identity.email, SSO, resolve_lang(request), **new_account_state(SSO))
            ExternalIdentity.objects.create(
                user=user,
                issuer=identity.issuer,
                subject=identity.subject,
                username=identity.username[:255],
            )
    except EmailTaken, IntegrityError:
        # The same person at the same time in another tab, or somebody with that
        # email: look again.
        return _admit(request, identity)
    if user.state == User.WAITING:
        tell_administrators(user)
        return _to_login("pending", user)
    return _signed_in(user)


def _email_taken(user: User, identity: Identity) -> HttpResponseRedirect:
    """The provider does not vouch for the email: the person has to prove that the
    account is theirs, with what it uses until now."""
    if not can_move_to_sso(user, identity.email):
        return _to_login("email_taken", user)
    response = _to_login("link", user)
    _set_cookie(response, {"user": user.pk, **asdict(identity)}, LINK)
    return response


class LinkDestThrottle(EmailDestThrottle):
    """The same count of emails per address, which here is in the cookie."""

    def destination(self, request):
        return (_read_cookie(request, LINK) or {}).get("email")


def _to_link(request) -> tuple[User, dict] | None:
    pending = _read_cookie(request, LINK)
    user = pending and User.objects.filter(pk=pending["user"]).first()
    return (user, pending) if user and can_move_to_sso(user, pending["email"]) else None


EXPIRED = {"error": "expired"}


@api_view(["POST"])
@authentication_classes([])
@permission_classes([AllowAny])
@throttle_classes([LoginStartThrottle, LinkDestThrottle])
def link_start(request):
    """The account that the cookie wants to link: `{email, method}`, with the code
    already on its way for `otp`. Whether that method is on does not matter: it is
    the last time the account uses it."""
    if not is_on(SSO):
        return Response(METHOD_OFF, status=status.HTTP_403_FORBIDDEN)
    found = _to_link(request)
    if found is None:
        return Response(EXPIRED, status=status.HTTP_400_BAD_REQUEST)
    user, _ = found
    if user.auth_method == PIN:
        issue_otp(user, is_signup=False, lang=user.language)
    return Response({"email": user.email, "method": user.auth_method})


@api_view(["POST"])
@authentication_classes([])
@permission_classes([AllowAny])
@throttle_classes([LoginVerifyThrottle])
def link(request):
    """`{code}` or `{password}`, whichever the account uses: moves it to SSO and
    answers with a session. The identity comes from the cookie, never from the body."""
    if not is_on(SSO):
        return Response(METHOD_OFF, status=status.HTTP_403_FORBIDDEN)
    serializer = ProofSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    found = _to_link(request)
    if found is None:
        return Response(EXPIRED, status=status.HTTP_400_BAD_REQUEST)
    user, pending = found
    invalid = Response(INVALID, status=status.HTTP_400_BAD_REQUEST)
    code = serializer.validated_data.get("code")
    if (code is not None) != (user.auth_method == PIN):
        return invalid
    if code is None:
        refusal = wrong_password(user, serializer.validated_data["password"])
        if refusal:
            return refusal
    elif not verify_otp(user, code):
        return invalid
    try:
        user = move_to_sso(user.pk, pending["email"], pending["issuer"], pending["subject"], pending["username"])
    except MethodOff:
        return Response(METHOD_OFF, status=status.HTTP_403_FORBIDDEN)
    logger.info("oidc link: %s", user.pk if user else "refused")
    response = session_response(user) if user else Response(EXPIRED, status=status.HTTP_400_BAD_REQUEST)
    _clear_cookie(response)
    return response


def _signed_in(user: User) -> HttpResponseRedirect:
    response = _to_login("done", user)
    set_refresh_cookie(response, start_session(user))
    return response


def _usable_email(email: str | None) -> bool:
    if not email or len(email) > User._meta.get_field("email").max_length:
        return False
    try:
        validate_email(email)
    except ValidationError:
        return False
    return True
