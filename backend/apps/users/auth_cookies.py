"""The refresh token in an httpOnly cookie (S1 phase 2, T081).

The refresh token never reaches JavaScript: `login_verify` and `auth/refresh/`
set it as a cookie scoped to `/api/auth/`, and the browser sends it back on
its own. The access token stays short-lived and travels in the
`Authorization` header, held only in the page's memory.
"""

from datetime import timedelta
from urllib.parse import urlsplit

from django.conf import settings
from django.utils import timezone
from rest_framework_simplejwt.exceptions import TokenBackendError
from rest_framework_simplejwt.settings import api_settings
from rest_framework_simplejwt.state import token_backend
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken

REFRESH_COOKIE = "nudge_refresh"
REFRESH_COOKIE_PATH = "/api/auth/"
# A refresh token rotated this recently was most likely rotated by another tab
# or request of the same user, whose new cookie is on its way: the client is
# told to retry, not logged out.
REFRESH_REUSE_GRACE = timedelta(seconds=10)
ROTATION_SLACK = timedelta(seconds=2)


def set_refresh_cookie(response, token):
    # The project's cookie policy, like the admin session and CSRF cookies:
    # Secure in production. Not the request's scheme: behind the documented
    # outer proxy, the frontend nginx forwards plain HTTP and would drop it.
    response.set_cookie(
        REFRESH_COOKIE,
        str(token),
        max_age=int(api_settings.REFRESH_TOKEN_LIFETIME.total_seconds()),
        path=REFRESH_COOKIE_PATH,
        secure=settings.SESSION_COOKIE_SECURE,
        httponly=True,
        samesite="Strict",
    )


def clear_refresh_cookie(response):
    response.delete_cookie(REFRESH_COOKIE, path=REFRESH_COOKIE_PATH, samesite="Strict")


def refresh_from(request):
    """The refresh token of the request and whether it came in the cookie.

    The body is the compatibility path for an installed PWA that still keeps
    its session in localStorage. TODO(v2.11): drop the body refresh.
    """
    cookie = request.COOKIES.get(REFRESH_COOKIE)
    if cookie:
        return cookie, True
    data = request.data if isinstance(request.data, dict) else {}
    body = data.get("refresh")
    return (body if isinstance(body, str) and body else None), False


def origin_allowed(request):
    """A second guard under SameSite=Strict for requests that carry the cookie:
    the Origin (or Referer) must be this site or a trusted origin. A request
    with neither comes from a non-browser client and passes."""
    source = request.headers.get("Origin") or request.headers.get("Referer")
    if not source:
        return True
    host = urlsplit(source).netloc
    trusted = {urlsplit(origin).netloc for origin in settings.CSRF_TRUSTED_ORIGINS}
    return host == request.get_host() or host in trusted


def rotated_moments_ago(token):
    """Whether a refresh token that failed was rotated within the grace window,
    by another tab or request of the same user.

    A rotation blacklists the token and issues the next one for the same user
    at once (SimpleJWT's `outstand()`); a logout only blacklists. The new
    token's `created_at` is the time its request started, a moment before the
    blacklisting, hence the slack. The rotation runs in one transaction
    (`refresh_session`), so nobody sees a token blacklisted with its successor
    not saved yet: that state is a logout. Matching the user,
    not the session, can turn a logged-out token into a retry when another
    device of the same user refreshes at that moment; no token is issued
    either way, and the logged-out device has dropped its cookie.
    """
    try:
        payload = token_backend.decode(token, verify=True)
    except TokenBackendError:
        return False  # Not a genuine, unexpired token of ours.
    blacklisted = (
        BlacklistedToken.objects.select_related("token")
        .filter(
            token__jti=payload.get(api_settings.JTI_CLAIM),
            blacklisted_at__gte=timezone.now() - REFRESH_REUSE_GRACE,
        )
        .first()
    )
    if blacklisted is None:
        return False
    return (
        OutstandingToken.objects.filter(
            user_id=blacklisted.token.user_id,
            created_at__gte=blacklisted.blacklisted_at - ROTATION_SLACK,
            created_at__lte=blacklisted.blacklisted_at + REFRESH_REUSE_GRACE,
        )
        .exclude(pk=blacklisted.token_id)
        .exists()
    )
