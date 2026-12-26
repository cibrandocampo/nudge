from django.contrib import admin
from django.contrib.auth.admin import UserAdmin as BaseUserAdmin
from django.contrib.auth.models import Group
from django.core.exceptions import PermissionDenied
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken

from .models import ExternalIdentity, User

# Whoever reads a person's token enters as them.
admin.site.unregister([OutstandingToken, BlacklistedToken])
# There is one kind of administrator: nothing to grant by groups.
admin.site.unregister(Group)


class ExternalIdentityInline(admin.TabularInline):
    """Who an SSO account is for the identity provider."""

    model = ExternalIdentity
    extra = 0
    can_delete = False  # nothing could put it back
    fields = readonly_fields = ("issuer", "username", "subject", "created_at", "last_login_at")

    def has_add_permission(self, request, obj=None):
        return False


@admin.register(User)
class UserAdmin(BaseUserAdmin):
    """For looking and for the preferences. Creating and deleting accounts, and
    who may sign in and how, is done in Nudge's Settings, where the rules are
    applied (`accounts.py`)."""

    readonly_fields = ("password", "email", "auth_method", "is_active", "is_staff", "is_superuser")
    inlines = [ExternalIdentityInline]
    fieldsets = (
        (
            None,
            {
                "fields": ("username", "first_name", "last_name", "last_login", "date_joined"),
            },
        ),
        (
            "Access (changed in Nudge's Settings)",
            {
                "fields": ("email", "auth_method", "password", "is_active", "is_staff", "is_superuser"),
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
    list_display = [
        "display_name",
        "username",
        "email",
        "auth_method",
        "timezone",
        "daily_notification_time",
        "is_staff",
        "state",
    ]
    list_filter = ["auth_method", "is_staff", "is_active", "timezone"]
    search_fields = ["username", "email", "first_name", "last_name"]

    def has_add_permission(self, request):
        return False

    def has_delete_permission(self, request, obj=None):
        return False

    def user_change_password(self, request, id, form_url=""):
        raise PermissionDenied

    def save_model(self, request, obj, form, change):
        # Only what was changed here: access may have changed since the page was opened.
        columns = {field.name for field in obj._meta.concrete_fields}
        obj.save(update_fields=columns.intersection(form.changed_data))
