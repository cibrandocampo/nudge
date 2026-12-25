from django.contrib import admin
from django.contrib.auth.admin import UserAdmin as BaseUserAdmin

from .models import ExternalIdentity, User


class ExternalIdentityInline(admin.TabularInline):
    """Linked by signing in, never by hand; deleting one unlinks it."""

    model = ExternalIdentity
    extra = 0
    fields = readonly_fields = ("issuer", "username", "subject", "email", "created_at", "last_login_at")

    def has_add_permission(self, request, obj=None):
        return False


@admin.register(User)
class UserAdmin(BaseUserAdmin):
    inlines = [ExternalIdentityInline]
    # Añadir los campos propios al formulario de edición
    fieldsets = BaseUserAdmin.fieldsets + (
        (
            "Auth method",
            {
                "fields": ("auth_method", "signup_pending"),
                "description": (
                    "OTP users log in with a 6-digit code emailed to them. "
                    "Password users log in with username + password. Admins "
                    "typically use Password."
                ),
            },
        ),
        (
            "Nudge settings",
            {
                "fields": ("timezone", "daily_notification_time", "language", "theme", "text_size"),
            },
        ),
        (
            "Contacts",
            {
                "fields": ("contacts",),
            },
        ),
    )
    filter_horizontal = ("contacts",)
    add_fieldsets = BaseUserAdmin.add_fieldsets + (
        (
            "Auth method",
            {
                "fields": ("auth_method",),
            },
        ),
        (
            "Nudge settings",
            {
                "fields": ("timezone", "daily_notification_time", "language", "theme", "text_size"),
            },
        ),
    )
    list_display = [
        "display_name",
        "username",
        "email",
        "auth_method",
        "timezone",
        "daily_notification_time",
        "is_staff",
        "is_active",
    ]
    list_filter = ["auth_method", "is_staff", "is_active", "timezone"]
    search_fields = ["username", "email", "first_name", "last_name"]

    def save_model(self, request, obj, form, change):
        # Activated by hand: the sign-up is settled, so a later deactivation holds.
        if obj.is_active:
            obj.signup_pending = False
            obj.approval_requested_at = None
        super().save_model(request, obj, form, change)
