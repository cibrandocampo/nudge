from django.urls import path

from . import administration, oidc
from .views import (
    admin_access,
    auth_config,
    change_password,
    contact_delete,
    contact_list_create,
    login_start,
    login_verify,
    logout,
    me,
    password_link,
    refresh_session,
    signup_request_approve,
    signup_request_list,
    signup_request_reject,
)

urlpatterns = [
    path("refresh/", refresh_session, name="token-refresh"),
    path("config/", auth_config, name="auth-config"),
    path("login/start/", login_start, name="login-start"),
    path("login/verify/", login_verify, name="login-verify"),
    path("oidc/start/", oidc.start, name="oidc-start"),
    path("oidc/callback/", oidc.callback, name="oidc-callback"),
    path("logout/", logout, name="auth-logout"),
    path("me/", me, name="auth-me"),
    path("change-password/", change_password, name="change-password"),
    path("admin-access/", admin_access, name="admin-access"),
    path("access/", administration.access, name="access"),
    path("users/", administration.user_list, name="user-list"),
    path("users/<int:pk>/", administration.user_detail, name="user-detail"),
    path("users/<int:pk>/approve/", administration.user_approve, name="user-approve"),
    path("users/<int:pk>/send-link/", administration.user_send_link, name="user-send-link"),
    path("password-link/", password_link, name="password-link"),
    path("signup-requests/", signup_request_list, name="signup-request-list"),
    path("signup-requests/<int:pk>/approve/", signup_request_approve, name="signup-request-approve"),
    path("signup-requests/<int:pk>/reject/", signup_request_reject, name="signup-request-reject"),
    path("contacts/", contact_list_create, name="contact-list-create"),
    path("contacts/<int:pk>/", contact_delete, name="contact-delete"),
]
