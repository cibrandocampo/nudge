"""Helpers for the email-OTP auth flow.

Kept out of `views.py` so the two endpoints (`login_start`,
`login_verify`) stay short and free of business logic that would
otherwise be duplicated between the "user exists" and "new signup"
branches.
"""

import logging
import re
import secrets
from datetime import timedelta

from django.conf import settings
from django.db import IntegrityError, transaction
from django.utils.timezone import now
from kombu.exceptions import OperationalError

from .models import FailedLoginAttempt, LoginCode, User
from .tasks import notify_signup_request, send_account_approved_email, send_login_email

logger = logging.getLogger(__name__)

OTP_TTL = timedelta(minutes=10)
OTP_MAX_ATTEMPTS = 5
LOGIN_LOCKOUT_ATTEMPTS = 5
LOGIN_LOCKOUT_WINDOW = timedelta(minutes=15)
ALLOWED_LANGS = ("en", "es", "gl")
DEFAULT_LANG = "en"

# Strips characters that aren't allowed in Django's AbstractUser.username
# field (max 150 chars, alphanumeric + @/./+/-/_). The signup helper falls
# back to a numeric suffix if the slugified local-part collides.
_USERNAME_SAFE = re.compile(r"[^A-Za-z0-9._+\-]")


def _username_from_email(email: str) -> str:
    local = email.split("@", 1)[0]
    cleaned = _USERNAME_SAFE.sub("", local) or "user"
    return cleaned[:140]  # leave headroom for a numeric suffix


def _unique_username(base: str) -> str:
    """Return `base` if free, else `base{n}` with the smallest free n."""
    if not User.objects.filter(username=base).exists():
        return base
    n = 2
    while User.objects.filter(username=f"{base}{n}").exists():
        n += 1
    return f"{base}{n}"


# What an account may do next when it comes in one way (see `sign_in_state`).
ACTIVE = "active"
NEEDS_CODE = "needs_code"
WAITING = "waiting"
REFUSED = "refused"


def signup_policy(way: str) -> str:
    """`closed`, `approval` or `open` for new accounts coming by `email` or `oidc`."""
    policy = settings.SIGNUP_POLICY or ("open" if settings.ALLOW_SELF_SIGNUP else "closed")
    if way == "oidc":
        return settings.OIDC_SIGNUP_POLICY or policy
    return policy


def sign_in_state(user: User | None, policy: str) -> str:
    """Where an account (None: nobody has that email) stands for the policy of
    the way it comes in. An inactive account that neither has its sign-up under
    way nor waits for approval was deactivated by an administrator."""
    if user is not None and user.is_active:
        return ACTIVE
    if user is None or user.signup_pending:
        return REFUSED if policy == "closed" else NEEDS_CODE
    if user.approval_requested_at:
        return NEEDS_CODE if policy == "open" else WAITING
    return REFUSED


def _notify(task, user_id: int) -> None:
    """Enqueue a notice about a decision already saved: with the broker down the
    notice is lost, but the decision must not be answered as an error."""
    try:
        task.delay(user_id)
    except OperationalError:
        logger.exception("%s not enqueued (user=%s)", task.name, user_id)


def settle_signup(user: User, policy: str) -> str:
    """The person has proved their email: open the account or leave it waiting
    for an administrator, as the policy says. Returns the resulting state."""
    with transaction.atomic():
        # Read again under lock: an administrator may have settled it meanwhile.
        locked = User.objects.select_for_update().filter(pk=user.pk).first()
        state = sign_in_state(locked, policy) if locked else REFUSED
        if state != NEEDS_CODE:
            return state
        locked.signup_pending = False
        locked.is_active = policy == "open"
        locked.approval_requested_at = None if locked.is_active else now()
        locked.save(update_fields=["signup_pending", "is_active", "approval_requested_at"])
    if locked.is_active:
        return ACTIVE
    _notify(notify_signup_request, locked.pk)
    return WAITING


def signup_requests():
    return User.objects.filter(is_active=False, approval_requested_at__isnull=False).order_by("approval_requested_at")


def approve_signup(pk: int) -> bool:
    """Let a waiting account in. False if there is no such request (any more)."""
    with transaction.atomic():
        user = signup_requests().select_for_update().filter(pk=pk).first()
        if user is None:
            return False
        user.is_active = True
        # The sign-up is settled whatever a stale admin form wrote back, so a
        # later deactivation holds.
        user.signup_pending = False
        user.approval_requested_at = None
        user.save(update_fields=["is_active", "signup_pending", "approval_requested_at"])
    _notify(send_account_approved_email, user.pk)
    return True


def reject_signup(pk: int) -> bool:
    """Delete a waiting account; the person may ask again. False as above."""
    with transaction.atomic():
        user = signup_requests().select_for_update().filter(pk=pk).first()
        if user is None:
            return False
        user.delete()
    return True


def create_signup_user(email: str, lang: str) -> User:
    """Create a new user from a self-signup. Inactive until OTP verifies. When
    two requests sign up the same email at once, both get the same account."""
    user = User(
        username=_unique_username(_username_from_email(email)),
        email=email,
        auth_method="otp",
        language=lang,
        is_active=False,
        signup_pending=True,
    )
    user.set_unusable_password()
    try:
        with transaction.atomic():
            user.save()
    except IntegrityError:
        # The email was taken meanwhile, or only the username: then, another one.
        return User.objects.filter(email__iexact=email).first() or create_signup_user(email, lang)
    return user


def issue_otp(user: User, *, is_signup: bool, lang: str, purpose: str = "login") -> None:
    """Generate a fresh 6-digit code, store its hash, enqueue the email task."""
    code = f"{secrets.randbelow(1_000_000):06d}"
    LoginCode.objects.create(
        user=user,
        purpose=purpose,
        code_hash=LoginCode.hash_code(code),
        expires_at=now() + OTP_TTL,
    )
    send_login_email.delay(user.id, code, is_signup, lang, purpose)


def verify_otp(user: User, raw_code: str, purpose: str = "login") -> bool:
    """Validate `raw_code` against the user's most recent unconsumed,
    unexpired LoginCode for that purpose. Increments `attempts` on failure; marks
    `consumed_at` on success. Returns True iff success.
    """
    candidate = (
        LoginCode.objects.filter(user=user, purpose=purpose, consumed_at__isnull=True, expires_at__gt=now())
        .order_by("-created_at")
        .first()
    )
    if candidate is None or candidate.attempts >= OTP_MAX_ATTEMPTS:
        return False
    if LoginCode.hash_code(raw_code) != candidate.code_hash:
        candidate.attempts += 1
        candidate.save(update_fields=["attempts"])
        return False
    candidate.consumed_at = now()
    candidate.save(update_fields=["consumed_at"])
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
