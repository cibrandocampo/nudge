from django.contrib import admin
from django.urls import include, path
from django.views.generic import RedirectView

urlpatterns = [
    # Administrators sign in to Nudge, with their own method, and enter from there.
    path("admin/login/", RedirectView.as_view(url="/login")),
    path("admin/password_change/", RedirectView.as_view(url="/settings")),
    path("admin/", admin.site.urls),
    path("api/", include("apps.core.urls")),
    path("api/auth/", include("apps.users.urls")),
    path("api/push/", include("apps.notifications.urls")),
    path("api/", include("apps.routines.urls")),
]
