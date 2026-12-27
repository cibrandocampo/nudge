from rest_framework.throttling import AnonRateThrottle, SimpleRateThrottle, UserRateThrottle


class RefreshThrottle(AnonRateThrottle):
    """Per-IP rate on /api/auth/refresh/. Every page load refreshes through
    the cookie, and several tabs or devices share one address behind a home
    router: looser than the login rates, which guard secrets."""

    scope = "refresh"


class LoginStartThrottle(AnonRateThrottle):
    """Per-IP rate on /api/auth/login/start/ — every hit can trigger an
    outbound email, so the cap is per-hour rather than per-minute."""

    scope = "login_start"


class LoginVerifyThrottle(AnonRateThrottle):
    """Per-IP rate on /api/auth/login/verify/."""

    scope = "login_verify"


class PasswordLinkThrottle(AnonRateThrottle):
    """Per-IP rate on /api/auth/password-link/."""

    scope = "password_link"


class OIDCThrottle(AnonRateThrottle):
    """Per-IP rate on /api/auth/oidc/start/ and callback/: each hit may hold a
    worker while the provider answers."""

    scope = "oidc"


class ChangePasswordThrottle(UserRateThrottle):
    """Per-user rate on /api/auth/change-password/: a stolen session must not
    be able to guess the current password."""

    scope = "change_password"


class EmailDestThrottle(SimpleRateThrottle):
    """Per-email-destination rate, keyed on the `email` field in the
    request body. Defends against an attacker rotating IPs to spam OTP
    emails to a single victim address. Returns no cache key (i.e. skips
    throttling) when the body has no email — that error path is handled
    by the serializer with a 400 response instead.
    """

    scope = "email_dest"

    def destination(self, request):
        return request.data.get("email")

    def get_cache_key(self, request, view):
        email = (self.destination(request) or "").lower().strip()
        if not email:
            return None
        return f"throttle_email_dest_{email}"
