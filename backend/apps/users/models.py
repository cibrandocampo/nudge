import hashlib
import zoneinfo
from datetime import time

from django.contrib.auth.models import AbstractUser
from django.core.exceptions import ValidationError
from django.db import models
from django.utils.timezone import now as tz_now

LANGUAGE_CHOICES = [("en", "English"), ("es", "Español"), ("gl", "Galego")]

AUTH_METHOD_CHOICES = [("sso", "SSO"), ("otp", "PIN"), ("password", "Password")]

# Appearance, applied by the frontend on every device the user signs in to.
# "system" follows the device's light/dark setting.
THEME_CHOICES = [("system", "System"), ("light", "Light"), ("dark", "Dark")]

# Scales the root font size (100 % / 112.5 % / 125 %).
TEXT_SIZE_CHOICES = [("normal", "Normal"), ("large", "Large"), ("xlarge", "Extra large")]


def validate_timezone(value):
    if value not in zoneinfo.available_timezones():
        raise ValidationError(f'"{value}" is not a valid IANA timezone.')


class User(AbstractUser):
    # Override AbstractUser's email field to be required + unique. Email is
    # now the primary user identifier for login (see auth_method below).
    email = models.EmailField(unique=True)
    # The only way this account signs in, administrators included:
    # 'sso'      — with the identity provider (`external_identity`)
    # 'otp'      — a PIN: a 6-digit code sent to the email
    # 'password' — email and password
    SSO, PIN, PASSWORD = "sso", "otp", "password"
    auth_method = models.CharField(
        max_length=10,
        choices=AUTH_METHOD_CHOICES,
        default="otp",
    )
    # An account that nobody has used yet: its first code has not been entered
    # (PIN) or its password has not been set. See `state`.
    signup_pending = models.BooleanField(default=False, editable=False)
    # The administrator made from `.env` until they give their details and a password
    # of their own. The one in `.env` is good only for that.
    setup_pending = models.BooleanField(default=False, editable=False)
    # A new account that has proved its email and waits for an administrator. It
    # is inactive until approved; rejecting it deletes it.
    approval_requested_at = models.DateTimeField(null=True, blank=True, editable=False)
    language = models.CharField(
        max_length=2,
        choices=LANGUAGE_CHOICES,
        default="en",
    )
    # Presentation only: neither field bumps `settings_updated_at`, which
    # exists for the notification scheduler (see UserUpdateSerializer).
    theme = models.CharField(max_length=8, choices=THEME_CHOICES, default="system")
    text_size = models.CharField(max_length=8, choices=TEXT_SIZE_CHOICES, default="normal")
    timezone = models.CharField(
        max_length=64,
        default="UTC",
        validators=[validate_timezone],
        help_text="IANA timezone string, e.g. Europe/Madrid",
    )
    # Stored as the user's LOCAL time (not UTC).
    # The Celery worker converts it to UTC at runtime using the timezone field,
    # which ensures DST is handled automatically.
    daily_notification_time = models.TimeField(
        default="08:30",
        help_text="Local time for the daily heads-up notification",
    )
    # Quiet hours. Reminders (every routine.reminder_interval_minutes) are
    # paused during this range when routine.respect_quiet_hours is True.
    # The initial "due" notification and the daily heads-up always fire.
    # Times are stored as the user's LOCAL time, same as daily_notification_time.
    quiet_hours_enabled = models.BooleanField(default=False)
    quiet_hours_start = models.TimeField(default=time(22, 0))
    quiet_hours_end = models.TimeField(default=time(7, 0))
    contacts = models.ManyToManyField("self", symmetrical=True, blank=True)
    # Bumped explicitly only when `timezone`, `daily_notification_time` or
    # `language` change (see UserUpdateSerializer). Exposed as an ETag for
    # optimistic concurrency on PATCH /api/auth/me/.
    settings_updated_at = models.DateTimeField(default=tz_now)

    class Meta:
        verbose_name = "user"
        verbose_name_plural = "users"

    ACTIVE, UNFINISHED, WAITING, DEACTIVATED = "active", "unfinished", "waiting", "deactivated"

    @property
    def state(self) -> str:
        if self.is_active:
            return self.ACTIVE
        if self.approval_requested_at:
            return self.WAITING
        return self.UNFINISHED if self.signup_pending else self.DEACTIVATED

    @property
    def display_name(self) -> str:
        full = f"{self.first_name} {self.last_name}".strip()
        return full or self.email

    def __str__(self):
        return self.display_name

    def is_in_quiet_hours(self, local_time):
        """True if quiet hours are enabled and `local_time` falls inside the range.

        `local_time` is a `datetime.time` in the user's local timezone — the
        caller (typically the notifications worker) is responsible for the
        UTC → user.timezone conversion before invoking this.
        """
        if not self.quiet_hours_enabled:
            return False
        start, end = self.quiet_hours_start, self.quiet_hours_end
        if start == end:
            return False
        if start < end:
            return start <= local_time < end
        # range crosses midnight
        return local_time >= start or local_time < end


class SignInMethod(models.Model):
    """What a sign-in method allows. A method with no row has the level in
    `accounts.DEFAULT_LEVELS`."""

    LEVELS = [
        ("off", "Off"),
        ("login", "Sign in"),
        ("signup", "Register, and wait for an administrator"),
        ("signup_access", "Register and enter"),
    ]

    method = models.CharField(max_length=10, choices=AUTH_METHOD_CHOICES, primary_key=True)
    level = models.CharField(max_length=13, choices=LEVELS)

    class Meta:
        constraints = [
            # Accounts with a password are created by an administrator.
            models.CheckConstraint(
                condition=~models.Q(method="password", level__in=["signup", "signup_access"]),
                name="no_registration_with_password",
            )
        ]

    def __str__(self):
        return f"{self.method}: {self.level}"


class LoginCode(models.Model):
    """One-time 6-digit code emailed to a user for OTP login or signup
    verification. The plaintext is never persisted — only the SHA-256
    digest. The most recent unconsumed, unexpired row is matched at
    verify time; `attempts` is bumped on failures and blocks after 5.
    """

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="login_codes")
    code_hash = models.CharField(max_length=64)
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()
    attempts = models.PositiveIntegerField(default=0)
    consumed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        indexes = [models.Index(fields=["user", "consumed_at", "expires_at"])]

    @staticmethod
    def hash_code(raw: str) -> str:
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()


class ExternalIdentity(models.Model):
    """Who an SSO account is for the identity provider: its issuer and, there,
    `subject`."""

    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name="external_identity")
    issuer = models.CharField(max_length=255)
    subject = models.CharField(max_length=255)
    username = models.CharField(max_length=255, blank=True)  # informative: shown to administrators
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name_plural = "external identities"
        constraints = [models.UniqueConstraint(fields=["issuer", "subject"], name="unique_external_identity")]

    def __str__(self):
        return self.username or self.subject


class FailedLoginAttempt(models.Model):
    """One wrong password for an account. Counted over a time window to lock
    the account's password login, whichever IP the attempts come from."""

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="failed_logins")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [models.Index(fields=["user", "created_at"])]


class RevokedRefreshSession(models.Model):
    """A signed-out session. Every refresh token carries the `sid` of the login
    that started its session (SimpleJWT copies it through every rotation); once
    that session is signed out, no token of it may refresh, a rotated copy
    inside the reuse window included. Kept as long as such a token can live."""

    sid = models.CharField(max_length=32, primary_key=True)
    revoked_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [models.Index(fields=["revoked_at"])]


class RefreshTokenReuse(models.Model):
    """A rotated refresh token used once more inside the reuse window. One row
    per token: a second reuse is refused."""

    jti = models.CharField(max_length=255, primary_key=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [models.Index(fields=["created_at"])]
