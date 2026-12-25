"""Sign in with the configured identity provider (OpenID Connect).

`oidc_core` speaks the protocol; here is what a proven identity may do in Nudge.
The provider does not vouch for the email, so the first time an identity comes
with an email, a code sent there links it to the account. While it keeps coming
with that same email, it signs in directly.
"""

import logging
from dataclasses import asdict
from datetime import timedelta
from functools import lru_cache

from django.conf import settings
from django.core import signing
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db import transaction
from django.http import Http404, HttpResponseRedirect
from django.utils.timezone import now
from django.views.decorators.http import require_GET
from rest_framework import status
from rest_framework.decorators import api_view, authentication_classes, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from oidc_core import Flow, Identity, InvalidResponse, OIDCClient, OIDCConfig, ProviderUnavailable

from .auth_cookies import new_session_token, origin_allowed, set_refresh_cookie
from .models import ExternalIdentity, LoginCode, User
from .serializers import LinkSerializer
from .services import (
    ACTIVE,
    REFUSED,
    WAITING,
    create_signup_user,
    issue_otp,
    resolve_lang,
    settle_signup,
    sign_in_state,
    signup_policy,
    verify_otp,
)
from .throttles import LoginVerifyThrottle, OIDCThrottle
from .views import APPROVAL_PENDING, session_response

logger = logging.getLogger(__name__)

# One cookie for the trip to the provider and then for the link that waits for
# its code; the salt tells them apart. Lax: the way back is a navigation from
# another site, which leaves out Strict cookies.
COOKIE = "nudge_oidc"
COOKIE_PATH = "/api/auth/oidc/"
COOKIE_AGE = 600  # seconds, as long as the code
FLOW = "users.oidc.flow"
LINK = "users.oidc.link"
MAX_LINK_CODES_PER_HOUR = 3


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
    """What a proven identity gets: a session, a code to link it, or a reason."""
    if not _usable_email(identity.email):
        return _to_login("no_email")
    policy = signup_policy("oidc")
    # The email counts too: a provider may use the username as `sub` and give it
    # to somebody else later.
    known = (
        ExternalIdentity.objects.filter(issuer=identity.issuer, subject=identity.subject, email=identity.email)
        .select_related("user")
        .first()
    )
    user = known.user if known else User.objects.filter(email__iexact=identity.email).first()
    state = sign_in_state(user, policy)
    if state == REFUSED:
        return _to_login("denied", user)
    if state == WAITING:
        return _to_login("pending", user)
    if known and state == ACTIVE:
        known.last_login_at = now()
        known.save(update_fields=["last_login_at"])
        response = _to_login("done", user)
        set_refresh_cookie(response, new_session_token(user))
        return response

    lang = (user and user.language) or resolve_lang(request)
    if user is None:
        user = create_signup_user(identity.email, lang)
    if not _send_link_code(user, lang):
        return _to_login("limited", user)
    response = _to_login("code", user)
    _set_cookie(response, {"user": user.pk, **asdict(identity)}, LINK)
    return response


def _usable_email(email: str | None) -> bool:
    if not email or len(email) > User._meta.get_field("email").max_length:
        return False
    try:
        validate_email(email)
    except ValidationError:
        return False
    return True


def _send_link_code(user: User, lang: str) -> bool:
    """False when the account has had too many: whoever controls a provider
    account can put anybody's email on it."""
    with transaction.atomic():
        User.objects.select_for_update().get(pk=user.pk)  # one count at a time
        sent = LoginCode.objects.filter(user=user, purpose="link", created_at__gt=now() - timedelta(hours=1)).count()
        if sent >= MAX_LINK_CODES_PER_HOUR:
            return False
        issue_otp(user, is_signup=False, lang=lang, purpose="link")
    return True


@api_view(["POST"])
@authentication_classes([])
@permission_classes([AllowAny])
@throttle_classes([LoginVerifyThrottle])
def link(request):
    """`{code}`: link the identity of the cookie to the account the code was sent
    to, and sign in as `login_verify` does (403 `approval_pending` included)."""
    if not settings.OIDC_ENABLED:
        raise Http404
    if not origin_allowed(request):
        return Response({"code": "bad_origin"}, status=status.HTTP_403_FORBIDDEN)
    pending = _read_cookie(request, LINK)
    if pending is None:
        return Response({"error": "expired"}, status=status.HTTP_400_BAD_REQUEST)

    invalid = Response({"error": "invalid"}, status=status.HTTP_400_BAD_REQUEST)
    serializer = LinkSerializer(data=request.data)
    if not serializer.is_valid():
        return invalid
    policy = signup_policy("oidc")
    user = User.objects.filter(pk=pending["user"]).first()
    if user is None or sign_in_state(user, policy) == REFUSED:
        return invalid
    if not verify_otp(user, serializer.validated_data["code"], purpose="link"):
        return invalid

    # Before settling: the notice to the administrators names the identity.
    identity, _ = ExternalIdentity.objects.update_or_create(
        issuer=pending["issuer"],
        subject=pending["subject"],
        defaults={"user": user, "email": pending["email"], "username": pending["username"][:255]},
    )
    state = settle_signup(user, policy)
    logger.info("oidc link: %s (user=%s)", state, user.pk)
    if state == ACTIVE:
        identity.last_login_at = now()
        identity.save(update_fields=["last_login_at"])
        response = session_response(user)
    elif state == WAITING:
        response = Response(APPROVAL_PENDING, status=status.HTTP_403_FORBIDDEN)
    else:  # settled otherwise since the code was checked
        response = invalid
    _clear_cookie(response)
    return response
