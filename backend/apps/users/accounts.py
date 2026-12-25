"""Who may sign in, who may register and how an account comes to be.

Each account has one sign-in method and uses only that one. Which methods are on,
and which of them take new people, is in `SignInMethod`, for the administrators
to change.
"""

import logging
import re

from django.conf import settings
from django.db import IntegrityError, transaction
from django.utils.timezone import now
from kombu.exceptions import OperationalError

from .models import SignInMethod, User
from .tasks import notify_signup_request, send_account_approved_email

logger = logging.getLogger(__name__)

PIN, PASSWORD, SSO = User.PIN, User.PASSWORD, User.SSO
OFF, LOGIN, SIGNUP, SIGNUP_ACCESS = (level for level, _ in SignInMethod.LEVELS)

# For a method nobody has set yet.
DEFAULT_LEVELS = {SSO: SIGNUP, PIN: LOGIN, PASSWORD: LOGIN}


def sign_in_levels() -> dict[str, str]:
    """What each method allows now."""
    levels = DEFAULT_LEVELS | dict(SignInMethod.objects.values_list("method", "level"))
    if not settings.OIDC_ENABLED:
        levels[SSO] = OFF
    return levels


def is_on(method: str) -> bool:
    return sign_in_levels()[method] != OFF


def takes_new_people(method: str) -> bool:
    return sign_in_levels()[method] in (SIGNUP, SIGNUP_ACCESS)


# ── Creating accounts ─────────────────────────────────────────────────────────


class EmailTaken(Exception):
    """Another account has that email."""


# What Django's `username` field does not take. Nobody sees it: people are known
# by their email.
_USERNAME_UNSAFE = re.compile(r"[^A-Za-z0-9._+\-]")


def _unique_username(email: str) -> str:
    local = email.split("@", 1)[0]
    base = (_USERNAME_UNSAFE.sub("", local) or "user")[:140]  # room for the number
    username, n = base, 1
    while User.objects.filter(username=username).exists():
        n += 1
        username = f"{base}{n}"
    return username


def _create(email: str, method: str, lang: str, **fields) -> User:
    email = email.lower()  # as people type it at the sign-in screen
    while True:
        if User.objects.filter(email__iexact=email).exists():
            raise EmailTaken
        user = User(username=_unique_username(email), email=email, auth_method=method, language=lang, **fields)
        user.set_unusable_password()
        try:
            with transaction.atomic():
                user.save()
            return user
        except IntegrityError:
            continue  # the username or the email was taken meanwhile: look again


def unproven(email: str):
    """The PIN registration for that email whose first code was never entered.
    Anybody can start one with an email that is not theirs, so it does not hold it."""
    return User.objects.filter(email__iexact=email, auth_method=PIN, is_active=False, signup_pending=True)


def register_by_pin(email: str, lang: str) -> User:
    """A new account that waits for its first code. Two requests at once for the
    same email get the same account."""
    try:
        return _create(email, PIN, lang, is_active=False, signup_pending=True)
    except EmailTaken:
        return User.objects.get(email__iexact=email)


def create_account(email: str, method: str, lang: str, **fields) -> User:
    """A new account for an email that is known to be right. Raises `EmailTaken`."""
    with transaction.atomic():
        # Locked first, and only then deleted: `delete()` alone would also take one
        # whose code is entered between its reading and its writing.
        replaced = list(unproven(email).select_for_update().values_list("pk", flat=True))
        User.objects.filter(pk__in=replaced).delete()
        return _create(email, method, lang, **fields)


def new_account_state(method: str) -> dict:
    """How the account of somebody who has just proved who they are starts."""
    if sign_in_levels()[method] == SIGNUP_ACCESS:
        return {"is_active": True}
    return {"is_active": False, "approval_requested_at": now()}


def finish_pin_registration(user: User) -> str:
    """The person entered a right code: open the account they were registering, or
    leave it waiting for an administrator. Returns the state of the account."""
    with transaction.atomic():
        # Read again under lock: it may have been settled or replaced meanwhile.
        locked = User.objects.select_for_update().filter(pk=user.pk).first()
        if locked is None:
            return User.DEACTIVATED
        if locked.state != User.UNFINISHED or not takes_new_people(PIN):
            return locked.state
        locked.signup_pending = False
        for name, value in new_account_state(PIN).items():
            setattr(locked, name, value)
        locked.save(update_fields=["signup_pending", "is_active", "approval_requested_at"])
    if locked.state == User.WAITING:
        tell_administrators(locked)
    return locked.state


# ── Waiting for an administrator ──────────────────────────────────────────────


def _notify(task, user_id: int) -> None:
    """Enqueue a notice about a decision already saved: with the broker down the
    notice is lost, but the decision must not be answered as an error."""
    try:
        task.delay(user_id)
    except OperationalError:
        logger.exception("%s not enqueued (user=%s)", task.name, user_id)


def tell_administrators(user: User) -> None:
    _notify(notify_signup_request, user.pk)


def signup_requests():
    return User.objects.filter(is_active=False, approval_requested_at__isnull=False).order_by("approval_requested_at")


def approve_signup(pk: int) -> bool:
    """Let a waiting account in. False if there is no such request (any more)."""
    with transaction.atomic():
        user = signup_requests().select_for_update().filter(pk=pk).first()
        if user is None:
            return False
        user.is_active = True
        user.approval_requested_at = None
        user.save(update_fields=["is_active", "approval_requested_at"])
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
