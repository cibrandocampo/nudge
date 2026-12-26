"""The link with which people set their own password: nobody else ever knows it.

It is Django's signed token, void after `PASSWORD_RESET_TIMEOUT` (3 days) and as
soon as the password or the email changes, or the person signs in. It travels
after the `#`, which browsers do not send, so no server writes it in its logs.
"""

import logging

from django.conf import settings
from django.contrib.auth.password_validation import validate_password
from django.contrib.auth.tokens import default_token_generator
from django.db import transaction
from kombu.exceptions import OperationalError

from .models import User
from .services import clear_failed_logins
from .tasks import send_password_link_email

logger = logging.getLogger(__name__)


class NoSiteUrl(Exception):
    """`NUDGE_SITE_URL` is not set: a link would lead nowhere."""


class InvalidLink(Exception):
    """Used, expired, altered, or of an account that cannot use it."""


def can_use_link(user: User) -> bool:
    return user.auth_method == User.PASSWORD and user.state in (User.ACTIVE, User.UNFINISHED)


def link_path(user: User) -> str:
    return f"/activate#{user.pk}.{default_token_generator.make_token(user)}"


def link_for(user: User) -> str:
    return settings.NUDGE_SITE_URL.strip().rstrip("/") + link_path(user)


def require_site_url() -> None:
    if not settings.NUDGE_SITE_URL.strip():
        raise NoSiteUrl


def send_link(user: User) -> bool:
    """Email the link. False if it could not be left for sending. The link itself
    is made by the task, so the queue does not hold it."""
    try:
        send_password_link_email.delay(user.pk)
    except OperationalError:
        logger.exception("password link not enqueued (user=%s)", user.pk)
        return False
    return True


def set_password(uid: int, token: str, password: str) -> User:
    """Set the password and finish the account. Raises `InvalidLink`, or Django's
    `ValidationError` for a password that is not good enough."""
    with transaction.atomic():
        user = User.objects.select_for_update().filter(pk=uid).first()
        if user is None or not can_use_link(user) or not default_token_generator.check_token(user, token):
            raise InvalidLink
        validate_password(password, user)
        user.set_password(password)
        user.is_active, user.signup_pending, user.setup_pending = True, False, False
        user.save(update_fields=["password", "is_active", "signup_pending", "setup_pending"])
    clear_failed_logins(user)
    return user
