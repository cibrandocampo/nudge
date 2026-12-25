"""Sign in with the configured identity provider (OpenID Connect).

`oidc_core` speaks the protocol; here is what a proven identity may do in Nudge:
enter the SSO account it belongs to or, the first time, register one.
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
from django.utils.timezone import now
from django.views.decorators.http import require_GET

from oidc_core import Flow, Identity, InvalidResponse, OIDCClient, OIDCConfig, ProviderUnavailable

from .accounts import (
    SSO,
    EmailTaken,
    create_account,
    is_on,
    new_account_state,
    takes_new_people,
    tell_administrators,
    unproven,
)
from .auth_cookies import new_session_token, set_refresh_cookie
from .models import ExternalIdentity, User
from .services import resolve_lang
from .throttles import OIDCThrottle

logger = logging.getLogger(__name__)

# The trip to the provider. Lax: the way back is a navigation from another site,
# which leaves out Strict cookies.
COOKIE = "nudge_oidc"
COOKIE_PATH = "/api/auth/oidc/"
COOKIE_AGE = 600  # seconds
SALT = "users.oidc.flow"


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


def _set_cookie(response, flow: Flow) -> None:
    response.set_cookie(
        COOKIE,
        signing.dumps(asdict(flow), salt=SALT),
        max_age=COOKIE_AGE,
        path=COOKIE_PATH,
        secure=settings.SESSION_COOKIE_SECURE,
        httponly=True,
        samesite="Lax",
    )


def _clear_cookie(response) -> None:
    response.delete_cookie(COOKIE, path=COOKIE_PATH, samesite="Lax")


def _read_cookie(request) -> Flow | None:
    try:
        return Flow(**signing.loads(request.COOKIES.get(COOKIE, ""), salt=SALT, max_age=COOKIE_AGE))
    except signing.BadSignature:  # altered, expired or absent
        return None


def _to_login(result: str, user: User | None = None) -> HttpResponseRedirect:
    """Back to the login screen, which explains `result`. The trip is over."""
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
    _set_cookie(response, flow)
    return response


@require_GET
def callback(request):
    """The browser is back from the provider. Always ends on the login screen."""
    provider = client()
    if not is_on(SSO):
        return _to_login("off")
    if _throttled(request):
        return _to_login("limited")
    flow = _read_cookie(request)
    if flow is None or "error" in request.GET:
        return _to_login("failed")
    try:
        identity = provider.complete(flow, request.GET.get("code", ""), request.GET.get("state", ""))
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
        return _to_login("email_taken", user)
    # A provider may use the username as `sub` and give it to somebody else later:
    # the email tells them apart, and an administrator can change it here too.
    if user.email.lower() != identity.email.lower():
        return _to_login("email_changed", user)
    if user.state == User.WAITING:
        return _to_login("pending", user)
    if user.state != User.ACTIVE:
        return _to_login("denied", user)
    known.last_login_at = now()
    known.save(update_fields=["last_login_at"])
    return _signed_in(user)


def _find(identity: Identity) -> ExternalIdentity | None:
    return (
        ExternalIdentity.objects.filter(issuer=identity.issuer, subject=identity.subject).select_related("user").first()
    )


def _register(request, identity: Identity) -> HttpResponseRedirect:
    if User.objects.filter(email__iexact=identity.email).exclude(pk__in=unproven(identity.email)).exists():
        if _find(identity):  # it was this person, in another tab, a moment ago
            return _admit(request, identity)
        return _to_login("email_taken")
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
                last_login_at=now() if user.is_active else None,
            )
    except EmailTaken, IntegrityError:
        # The same person at the same time in another tab, or somebody with that
        # email: look again.
        return _admit(request, identity)
    if user.state == User.WAITING:
        tell_administrators(user)
        return _to_login("pending", user)
    return _signed_in(user)


def _signed_in(user: User) -> HttpResponseRedirect:
    response = _to_login("done", user)
    set_refresh_cookie(response, new_session_token(user))
    return response


def _usable_email(email: str | None) -> bool:
    if not email or len(email) > User._meta.get_field("email").max_length:
        return False
    try:
        validate_email(email)
    except ValidationError:
        return False
    return True
