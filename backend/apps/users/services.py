"""The codes sent by email and the lock after too many wrong passwords."""

import secrets
from datetime import timedelta

from django.db.models import F
from django.utils.timezone import now

from .models import FailedLoginAttempt, LoginCode, User
from .tasks import send_login_email

OTP_TTL = timedelta(minutes=10)
OTP_MAX_ATTEMPTS = 5
LOGIN_LOCKOUT_ATTEMPTS = 5
LOGIN_LOCKOUT_WINDOW = timedelta(minutes=15)
ALLOWED_LANGS = ("en", "es", "gl")
DEFAULT_LANG = "en"


def issue_otp(user: User, *, is_signup: bool, lang: str) -> None:
    """Generate a fresh 6-digit code, store its hash, enqueue the email task."""
    code = f"{secrets.randbelow(1_000_000):06d}"
    LoginCode.objects.create(
        user=user,
        code_hash=LoginCode.hash_code(code),
        expires_at=now() + OTP_TTL,
    )
    send_login_email.delay(user.id, code, is_signup, lang)


def verify_otp(user: User, raw_code: str) -> bool:
    """Whether `raw_code` is the last code sent to the account, still good. A
    right one is spent; a wrong one counts as an attempt."""
    candidate = (
        LoginCode.objects.filter(user=user, consumed_at__isnull=True, expires_at__gt=now())
        .order_by("-created_at")
        .first()
    )
    if candidate is None or candidate.attempts >= OTP_MAX_ATTEMPTS:
        return False
    # Written on the row as it is now: it may have been used, or gone, meanwhile.
    row = LoginCode.objects.filter(pk=candidate.pk, consumed_at__isnull=True)
    if LoginCode.hash_code(raw_code) != candidate.code_hash:
        row.update(attempts=F("attempts") + 1)
        return False
    if row.update(consumed_at=now()) != 1:
        return False
    LoginCode.objects.filter(user=user, consumed_at__isnull=True).update(consumed_at=now())  # the older ones too
    return True


def resolve_lang(request) -> str:
    """Pick the first match against ALLOWED_LANGS from the Accept-Language
    header, else DEFAULT_LANG. Used for fresh signups (existing users
    have a stored `language` preference)."""
    header = request.META.get("HTTP_ACCEPT_LANGUAGE", "")
    for chunk in header.split(","):
        code = chunk.split(";", 1)[0].strip().lower()[:2]
        if code in ALLOWED_LANGS:
            return code
    return DEFAULT_LANG


def is_login_locked(user: User) -> bool:
    """Too many wrong passwords for this account within the window."""
    since = now() - LOGIN_LOCKOUT_WINDOW
    return FailedLoginAttempt.objects.filter(user=user, created_at__gte=since).count() >= LOGIN_LOCKOUT_ATTEMPTS


def record_failed_login(user: User) -> None:
    FailedLoginAttempt.objects.create(user=user)


def clear_failed_logins(user: User) -> None:
    FailedLoginAttempt.objects.filter(user=user).delete()
