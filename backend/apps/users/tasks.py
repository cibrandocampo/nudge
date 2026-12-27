import logging
from datetime import timedelta
from email.mime.image import MIMEImage
from pathlib import Path

from celery import shared_task
from django.conf import settings
from django.core.mail import EmailMultiAlternatives
from django.template.loader import render_to_string
from django.utils.timezone import now
from rest_framework_simplejwt.settings import api_settings

from .models import FailedLoginAttempt, LoginCode, RefreshTokenReuse, RevokedRefreshSession, User

logger = logging.getLogger(__name__)

ALLOWED_LANGS = {"en", "es", "gl"}

# Logo embedded by Content-ID so the HTML can reference it as
# <img src="cid:logo">. Avoids remote-image blocking in most clients.
LOGO_PATH = Path(__file__).resolve().parent / "email_assets" / "logo.png"


@shared_task(name="apps.users.tasks.send_login_email")
def send_login_email(user_id: int, code: str, is_signup: bool, lang: str = "en") -> None:
    """Email a 6-digit OTP to the user.

    Sends multipart/alternative: a plain-text body (broad client support,
    accessibility, less spam-prone) plus an HTML body with the Nudge
    logo embedded inline via CID. The plaintext `code` is passed in
    (T193 generates and hashes it before enqueueing this task). `lang`
    is resolved by the caller — for existing users from `user.language`,
    for fresh signups from the request's Accept-Language. Unknown
    languages fall back to English.
    """
    user = User.objects.get(pk=user_id)
    _send_email(user, "welcome_signup" if is_signup else "login_code", lang, code=code)


# `ignore_result`: nobody reads it, and with Redis down asking the result store
# first would hold the request for 20 s and raise something else than the broker.
@shared_task(name="apps.users.tasks.send_account_approved_email", ignore_result=True)
def send_account_approved_email(user_id: int) -> None:
    """Tell a person that an administrator let them in: with no session yet, a
    push notification cannot reach them."""
    user = User.objects.get(pk=user_id)
    _send_email(user, "account_approved", user.language)


@shared_task(name="apps.users.tasks.send_password_link_email", ignore_result=True)
def send_password_link_email(user_id: int) -> None:
    """The link to choose a password, for a new account or a new password."""
    from .password_link import link_for  # it imports this module

    user = User.objects.get(pk=user_id)
    activation = user.state == User.UNFINISHED
    _send_email(user, "set_password", user.language, link=link_for(user), activation=activation)


@shared_task(name="apps.users.tasks.notify_signup_request", ignore_result=True)
def notify_signup_request(user_id: int) -> None:
    """Push to every administrator: somebody waits for approval."""
    from apps.notifications.push import notify_signup_request as push

    requester = User.objects.filter(pk=user_id, approval_requested_at__isnull=False).first()
    if requester is None:  # settled before the task ran
        return
    for admin in User.objects.filter(is_active=True, is_staff=True):
        push(admin, requester)


def _send_email(user: User, template: str, lang: str, **extra) -> None:
    """Render `emails/<template>/` in `lang` (English if unknown) and send it."""
    if lang not in ALLOWED_LANGS:
        lang = "en"

    template_base = f"emails/{template}"
    site_url = (settings.NUDGE_SITE_URL or "").strip().rstrip("/")
    ctx = {
        **extra,
        "first_name": user.first_name or "",
        "display_name": user.display_name,
        "lang": lang,
        "site_url": site_url,
        "site_host": _host_from_url(site_url),
    }

    subject = render_to_string(f"{template_base}/{lang}.subject.txt", ctx).strip()
    text_body = render_to_string(f"{template_base}/{lang}.body.txt", ctx)
    html_body = render_to_string(f"{template_base}/{lang}.body.html", ctx)

    msg = EmailMultiAlternatives(
        subject=subject,
        body=text_body,
        from_email=settings.DEFAULT_FROM_EMAIL,
        to=[user.email],
    )
    msg.attach_alternative(html_body, "text/html")
    msg.mixed_subtype = "related"  # so the CID logo is part of the HTML body
    _attach_logo(msg)
    msg.send()


def _host_from_url(url: str) -> str:
    """Extract the bare host from a URL (`https://nudge.example.com/x`
    → `nudge.example.com`). Empty in, empty out — the layout template
    suppresses the footer link when `site_host` is empty."""
    if not url:
        return ""
    # Strip the scheme without depending on urlparse (avoids a stdlib
    # import for a 2-line job).
    if "://" in url:
        url = url.split("://", 1)[1]
    return url.split("/", 1)[0]


def _attach_logo(msg: EmailMultiAlternatives) -> None:
    """Attach the Nudge logo with Content-ID `logo` so the HTML body can
    reference it as `<img src="cid:logo">`. Silent no-op if the asset
    file is missing — the plain-text fallback still works.
    """
    if not LOGO_PATH.is_file():
        return
    with LOGO_PATH.open("rb") as fh:
        image = MIMEImage(fh.read())
    image.add_header("Content-ID", "<logo>")
    image.add_header("Content-Disposition", "inline", filename="logo.png")
    msg.attach(image)


@shared_task(name="apps.users.tasks.cleanup_login_codes")
def cleanup_login_codes() -> int:
    """Delete LoginCode rows whose expires_at is in the past, failed logins
    outside the lockout window, signed-out sessions no token of which can
    still be alive, and reuse records long past their window. Runs daily via
    Celery beat (`cleanup-login-codes` schedule). Returns the count deleted,
    mirroring the pattern of `cleanup_idempotency_records`.
    """
    from .services import LOGIN_LOCKOUT_WINDOW  # services imports this module

    codes, _ = LoginCode.objects.filter(expires_at__lt=now()).delete()
    attempts, _ = FailedLoginAttempt.objects.filter(created_at__lt=now() - LOGIN_LOCKOUT_WINDOW).delete()
    sessions, _ = RevokedRefreshSession.objects.filter(
        revoked_at__lt=now() - api_settings.REFRESH_TOKEN_LIFETIME
    ).delete()
    reuses, _ = RefreshTokenReuse.objects.filter(created_at__lt=now() - timedelta(days=1)).delete()
    return codes + attempts + sessions + reuses
