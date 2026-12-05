from django.urls import path

from .views import (
    LockedTokenObtainPairView,
    admin_access,
    auth_config,
    change_password,
    contact_delete,
    contact_list_create,
    login_start,
    login_verify,
    logout,
    me,
    refresh_session,
)

urlpatterns = [
    path("token/", LockedTokenObtainPairView.as_view(), name="token-obtain"),
    path("refresh/", refresh_session, name="token-refresh"),
    path("config/", auth_config, name="auth-config"),
    path("login/start/", login_start, name="login-start"),
    path("login/verify/", login_verify, name="login-verify"),
    path("logout/", logout, name="auth-logout"),
    path("me/", me, name="auth-me"),
    path("change-password/", change_password, name="change-password"),
    path("admin-access/", admin_access, name="admin-access"),
    path("contacts/", contact_list_create, name="contact-list-create"),
    path("contacts/<int:pk>/", contact_delete, name="contact-delete"),
]
