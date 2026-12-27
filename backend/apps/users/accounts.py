"""Who may sign in, who may register and how an account comes to be.

Each account has one sign-in method and uses only that one. Which methods are on,
and which of them take new people, is in `SignInMethod`, for the administrators
to change.
"""

import logging
import re
from contextlib import contextmanager

from django.conf import settings
from django.contrib.auth.hashers import UNUSABLE_PASSWORD_PREFIX
from django.db import IntegrityError, transaction
from django.utils.timezone import now
from kombu.exceptions import OperationalError

from .auth_cookies import revoke_sessions
from .models import ExternalIdentity, SignInMethod, User
from .password_link import require_site_url, send_link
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


def _release_email(email: str) -> None:
    """Delete the registration that nobody proved, if there is one. In a transaction."""
    # Locked first, and only then deleted: `delete()` alone would also take one
    # whose code is entered between its reading and its writing.
    replaced = list(unproven(email).select_for_update().values_list("pk", flat=True))
    User.objects.filter(pk__in=replaced).delete()


def create_account(email: str, method: str, lang: str, **fields) -> User:
    """A new account for an email that is known to be right. Raises `EmailTaken`."""
    with transaction.atomic():
        _release_email(email)
        return _create(email, method, lang, **fields)


def can_move_to_sso(user: User, email: str) -> bool:
    """Whether the person of a PIN or password account can link it to an identity
    with that email, by proving that the account is theirs."""
    return (
        user.auth_method != SSO
        and user.state == User.ACTIVE
        and not user.setup_pending  # its password is the one of `.env`
        and user.email.lower() == email.lower()
    )


def move_to_sso(pk: int, email: str, issuer: str, subject: str, username: str) -> User | None:
    """From now on the account signs in with that identity and nothing else. None if
    it cannot any more, or the identity is of another account. Raises `MethodOff`
    without SSO."""
    try:
        with transaction.atomic():
            user = User.objects.select_for_update().filter(pk=pk).first()
            if user is None or not can_move_to_sso(user, email):
                return None
            # Under the lock: `set_levels` takes the one of every administrator, and
            # turning SSO off now could leave none able to sign in.
            if not is_on(SSO):
                raise MethodOff
            ExternalIdentity.objects.update_or_create(
                user=user, defaults={"issuer": issuer, "subject": subject, "username": username[:255]}
            )
            user.auth_method = SSO
            user.set_unusable_password()
            user.save(update_fields=["auth_method", "password"])
    except IntegrityError:
        return None
    return user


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


def approve_signup(pk: int) -> bool | None:
    """Let a waiting account in. Raises `User.DoesNotExist` if it does not wait (any more)."""
    return change_account(pk, {"is_active": True}, among=signup_requests())


def reject_signup(pk: int) -> bool:
    """Delete a waiting account; the person may ask again. False if it does not wait (any more)."""
    with transaction.atomic():
        user = signup_requests().select_for_update().filter(pk=pk).first()
        if user is None:
            return False
        user.delete()
    return True


# ── What administrators do ────────────────────────────────────────────────────


class LastAdministrator(Exception):
    """No administrator would be able to sign in."""


class MethodOff(Exception):
    """An account cannot start using a method that is off."""


class MethodFixed(Exception):
    """An administrator cannot change an account to or from SSO: only its person can,
    by linking it (`move_to_sso`)."""


def _administrators_able_to_sign_in():
    levels = sign_in_levels()
    return (
        User.objects.filter(is_active=True, is_staff=True, auth_method__in=[m for m in levels if levels[m] != OFF])
        .exclude(auth_method=PASSWORD, password__startswith=UNUSABLE_PASSWORD_PREFIX)
        .exclude(auth_method=SSO, external_identity=None)
    )


@contextmanager
def _keeping_an_administrator():
    """Around every change that could leave Nudge without an administrator able to
    sign in. Undoes it and raises `LastAdministrator` if it does."""
    with transaction.atomic():
        # One such change at a time: each has to see what the others left.
        list(User.objects.select_for_update().filter(is_staff=True).order_by("pk").values_list("pk"))
        had_one = _administrators_able_to_sign_in().exists()
        yield
        if had_one and not _administrators_able_to_sign_in().exists():
            raise LastAdministrator


def set_levels(levels: dict[str, str]) -> None:
    with _keeping_an_administrator():
        for method, level in levels.items():
            SignInMethod.objects.update_or_create(method=method, defaults={"level": level})


def _let_in(user: User) -> None:
    """Active, or unfinished while a password account has no password."""
    user.approval_requested_at = None
    user.signup_pending = user.auth_method == PASSWORD and not user.has_usable_password()
    user.is_active = not user.signup_pending


def _set_method(user: User, method: str) -> None:
    if SSO in (method, user.auth_method):
        raise MethodFixed
    if not is_on(method):
        raise MethodOff
    user.auth_method = method
    user.set_unusable_password()
    user.setup_pending = False
    if user.state in (User.ACTIVE, User.UNFINISHED):
        _let_in(user)


def _set_administrator(user: User, value: bool) -> None:
    user.is_staff = user.is_superuser = value


def add_account(email: str, auth_method: str, lang: str, is_staff: bool = False, **names) -> tuple[User, bool | None]:
    """An account made by an administrator, and whether the link to set its
    password was sent (None if it needs none). With a PIN it works at once: the
    code proves the email. With a password it is unfinished until the person sets it."""
    if auth_method == SSO:
        raise MethodFixed
    if not is_on(auth_method):
        raise MethodOff
    unfinished = auth_method == PASSWORD
    if unfinished:
        require_site_url()
    user = create_account(
        email,
        auth_method,
        lang,
        is_active=not unfinished,
        signup_pending=unfinished,
        is_staff=is_staff,
        is_superuser=is_staff,
        **names,
    )
    return user, send_link(user) if unfinished else None


def change_account(pk: int, changes: dict, among=User.objects) -> bool | None:
    """Apply the fields given: `first_name`, `last_name`, `email`, `auth_method`,
    `is_staff`, `is_active`. All of them, or none if one is refused.
    Returns whether the link to set the password was sent; None if none was due."""
    with _keeping_an_administrator():
        user = among.select_for_update().get(pk=pk)
        was_waiting = user.state == User.WAITING
        before = (user.auth_method, user.state, user.email)
        for name in ("first_name", "last_name"):
            setattr(user, name, changes.get(name, getattr(user, name)))
        email = changes.get("email", user.email).lower()
        if email != user.email.lower():
            _release_email(email)
            if User.objects.filter(email__iexact=email).exclude(pk=pk).exists():
                raise EmailTaken
            user.email = email
            user.login_codes.all().delete()  # they went to the other address
        if changes.get("auth_method", user.auth_method) != user.auth_method:
            _set_method(user, changes["auth_method"])
        if "is_staff" in changes and changes["is_staff"] != user.is_staff:
            _set_administrator(user, changes["is_staff"])
        if changes.get("is_active") is False:
            user.is_active, user.signup_pending, user.approval_requested_at = False, False, None
            revoke_sessions(user)
        elif changes.get("is_active") and not user.is_active:
            _let_in(user)
        needs_link = user.auth_method == PASSWORD and user.state == User.UNFINISHED
        needs_link = needs_link and before != (user.auth_method, user.state, user.email)
        if needs_link:
            require_site_url()
        try:
            with transaction.atomic():
                user.save()
        except IntegrityError as exc:
            raise EmailTaken from exc
    if was_waiting and user.state == User.ACTIVE:
        _notify(send_account_approved_email, user.pk)
    return send_link(user) if needs_link else None


def delete_account(pk: int) -> None:
    with _keeping_an_administrator():
        User.objects.select_for_update().get(pk=pk).delete()


def restore_administrator(email: str) -> User:
    """From the server, for one who cannot sign in: an account with a password, and
    signing in with one turned on. A password it already had keeps working."""
    with transaction.atomic():
        user = User.objects.select_for_update().get(email__iexact=email, is_staff=True)
        SignInMethod.objects.update_or_create(method=PASSWORD, defaults={"level": LOGIN})
        if user.auth_method != PASSWORD:
            user.auth_method = PASSWORD
            user.set_unusable_password()
        _let_in(user)
        user.save()
    return user


# ── The first administrator ───────────────────────────────────────────────────


def complete_setup(pk: int, email: str, password: str, lang: str, **names) -> User | None:
    """Turn the account made from `.env` into a normal administrator. None if that
    is done already. Raises `EmailTaken`."""
    with transaction.atomic():
        user = User.objects.select_for_update().filter(pk=pk, setup_pending=True).first()
        if user is None:
            return None
        email = email.lower()
        _release_email(email)
        if User.objects.filter(email__iexact=email).exclude(pk=pk).exists():
            raise EmailTaken
        user.email, user.first_name, user.last_name = email, names["first_name"], names["last_name"]
        user.language = lang
        user.set_password(password)
        user.setup_pending = False
        try:
            with transaction.atomic():
                user.save()
        except IntegrityError as exc:
            raise EmailTaken from exc
    return user
