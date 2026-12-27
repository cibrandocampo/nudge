"""The refresh token in an httpOnly cookie (S1 phase 2, T081).

The refresh token never reaches JavaScript: `login_verify` and `auth/refresh/`
set it as a cookie scoped to `/api/auth/`, and the browser sends it back on
its own. The access token stays short-lived and travels in the
`Authorization` header, held only in the page's memory.
"""

import uuid
from datetime import timedelta
from urllib.parse import urlsplit

from django.conf import settings
from django.contrib.auth.models import update_last_login
from django.db import IntegrityError, transaction
from django.utils import timezone
from rest_framework_simplejwt.exceptions import TokenBackendError
from rest_framework_simplejwt.settings import api_settings
from rest_framework_simplejwt.state import token_backend
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken
from rest_framework_simplejwt.tokens import RefreshToken

from .models import RefreshTokenReuse, RevokedRefreshSession

REFRESH_COOKIE = "nudge_refresh"
REFRESH_COOKIE_PATH = "/api/auth/"
# A refresh token rotated this recently is accepted once more (a reuse window,
# as identity providers offer): the response that carried its successor may
# have been lost (a page load cut off mid-refresh, a dropped connection), or
# another tab sent the same cookie at the same moment. Never once its session
# is signed out.
REFRESH_REUSE_GRACE = timedelta(seconds=10)
SID_CLAIM = "sid"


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


def start_session(user):
    """The refresh token of somebody who has just signed in."""
    update_last_login(None, user)
    return new_session_token(user)


def new_session_token(user, sid=None):
    """A refresh token for `user` in session `sid` (a new session when None).
    The `sid` claim rides along every rotation, so a sign-out can revoke the
    whole session and the reuse window can tell this session from any other."""
    token = RefreshToken.for_user(user)
    token[SID_CLAIM] = sid or uuid.uuid4().hex
    # As it is sent: `revoke_sessions` reads its session there.
    OutstandingToken.objects.filter(jti=token[api_settings.JTI_CLAIM]).update(token=str(token))
    return token


def with_session_id(token):
    """The rotated `token`, with a session id if it had none: a token from before
    v2.10 (an installed PWA's localStorage) or an API client's plain one. From
    its first refresh on, the reuse window and a sign-out cover its session.
    The jti is unchanged, so the rotation's bookkeeping still holds."""
    if not token.get(SID_CLAIM):
        token[SID_CLAIM] = uuid.uuid4().hex
    return token


def _payload(token):
    try:
        return token_backend.decode(token, verify=True)
    except TokenBackendError:
        return None  # Not a genuine, unexpired token of ours.


def session_revoked(token):
    """Whether the token belongs to a signed-out session."""
    sid = (_payload(token) or {}).get(SID_CLAIM)
    return bool(sid) and RevokedRefreshSession.objects.filter(sid=sid).exists()


def revoke_session(token):
    """Sign out the token's whole session: every token of it, the ones a reuse
    may have forked included, stops refreshing."""
    sid = (_payload(token) or {}).get(SID_CLAIM)
    if sid:
        RevokedRefreshSession.objects.get_or_create(sid=sid)


def revoke_sessions(user):
    """Sign `user` out everywhere."""
    live = OutstandingToken.objects.filter(user=user, blacklistedtoken=None, expires_at__gt=timezone.now())
    for outstanding in live:
        revoke_session(outstanding.token)
        BlacklistedToken.objects.get_or_create(token=outstanding)  # one from before the session id


def reusable_session(token):
    """`(user_id, sid)` when a refresh token that failed may be used once more:
    a genuine token of a session, rotated (blacklisted) within the reuse window,
    and not reused before. Else None. The caller has already refused a
    signed-out session (`session_revoked`), for every refresh.

    The response that carried its successor may have been lost (a page load cut
    off mid-refresh, a dropped connection), so the browser still sends it."""
    payload = _payload(token)
    sid = (payload or {}).get(SID_CLAIM)
    if not sid:
        return None
    jti = payload.get(api_settings.JTI_CLAIM)
    rotated = BlacklistedToken.objects.filter(
        token__jti=jti, blacklisted_at__gte=timezone.now() - REFRESH_REUSE_GRACE
    ).exists()
    if not rotated:
        return None
    try:
        with transaction.atomic():
            RefreshTokenReuse.objects.create(jti=jti)  # once per token
    except IntegrityError:
        return None
    return payload.get(api_settings.USER_ID_CLAIM), sid
