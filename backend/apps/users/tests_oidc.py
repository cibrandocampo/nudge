import json
import logging
import os
import re
import subprocess
import sys
from datetime import timedelta
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import requests
from django.contrib.auth import get_user_model
from django.core import mail, signing
from django.core.cache import cache
from django.test import SimpleTestCase, override_settings
from django.utils.timezone import now
from rest_framework.test import APIClient, APITestCase

from oidc_core import tests as core

from . import oidc
from .models import ExternalIdentity, LoginCode
from .services import approve_signup, issue_otp
from .tests import make_account
from .throttles import LoginVerifyThrottle, OIDCThrottle

User = get_user_model()

START = "/api/auth/oidc/start/"
CALLBACK = "/api/auth/oidc/callback/"
LINK = "/api/auth/oidc/link/"


@override_settings(
    OIDC_ENABLED=True,
    OIDC_DISCOVERY_URL=core.CONFIG.discovery_url,
    OIDC_CLIENT_ID=core.CONFIG.client_id,
    OIDC_CLIENT_SECRET=core.CONFIG.client_secret,
    OIDC_PROVIDER_NAME="Ana's NAS",
    NUDGE_SITE_URL="https://nudge.example.com/",
    OIDC_SIGNUP_POLICY="closed",
)
class OIDCTestCase(APITestCase):
    """A browser (`self.client`) and a fake provider behind `requests`."""

    def setUp(self):
        cache.clear()
        mail.outbox = []
        oidc._client.cache_clear()
        self.provider = core.FakeProvider()
        patcher = patch("oidc_core.client.requests.request", self.provider)
        patcher.start()
        self.addCleanup(patcher.stop)

    def start(self, client=None):
        """Leave for the provider; its query, as it receives it."""
        response = (client or self.client).get(START)
        self.assertEqual(response.status_code, 302)
        return {name: values[0] for name, values in parse_qs(urlsplit(response["Location"]).query).items()}

    def come_back(self, query, client=None, **claims):
        claims = {"email": "ana@example.com", **claims, "nonce": query["nonce"]}
        core.ClientTest.sign(self, **claims)
        return (client or self.client).get(CALLBACK, {"code": "the-code", "state": query["state"]})

    def claims(self, **changes):
        return core.ClientTest.claims(self, **changes)

    def sign_in(self, client=None, **claims):
        return self.come_back(self.start(client), client, **claims)

    def assert_result(self, response, result):
        self.assertEqual((response.status_code, response["Location"]), (302, f"/login?sso={result}"))
        self.assertEqual(response["Cache-Control"], "no-store")
        # Only a sign-in that finished has a session, and only a wait for a code keeps the cookie.
        self.assertEqual("nudge_refresh" in response.cookies, result == "done")
        self.assertEqual(bool(response.cookies["nudge_oidc"].value), result == "code")

    def code(self):
        return re.search(r"\b\d{6}\b", mail.outbox[-1].body).group()

    def link(self, code=None, client=None, **extra):
        return (client or self.client).post(LINK, {"code": code or self.code()}, format="json", **extra)

    def linked(self, email="ana@example.com", **claims):
        """An active account already linked, and no trace of how."""
        user = make_account("active", email)
        self.sign_in(email=email, **claims)
        self.assertEqual(self.link().status_code, 200)
        self.client.cookies.clear()
        mail.outbox = []
        return user


class StartTest(OIDCTestCase):
    def test_goes_to_the_provider_with_a_cookie_only_for_the_way_back(self):
        response = self.client.get(START)
        self.assertTrue(response["Location"].startswith(f"{core.ISSUER}/authorize?"))
        query = parse_qs(urlsplit(response["Location"]).query)
        self.assertEqual(query["redirect_uri"], ["https://nudge.example.com/api/auth/oidc/callback/"])
        self.assertEqual(response["Cache-Control"], "no-store")
        cookie = response.cookies["nudge_oidc"]
        self.assertEqual((cookie["path"], cookie["samesite"], cookie["max-age"]), ("/api/auth/oidc/", "Lax", 600))
        self.assertTrue(cookie["httponly"])

    @override_settings(SESSION_COOKIE_SECURE=True)
    def test_the_cookie_is_secure_where_the_others_are(self):
        self.assertTrue(self.client.get(START).cookies["nudge_oidc"]["secure"])

    def test_the_provider_does_not_answer(self):
        self.start()  # it did a moment ago
        self.provider.answers[core.CONFIG.discovery_url] = requests.ConnectionError()
        self.assert_result(self.client.get(START), "unavailable")

    def test_too_many_from_one_address(self):
        with patch.object(OIDCThrottle, "get_rate", return_value="1/minute"):
            self.assertEqual(self.client.get(START)["Location"][:5], "https")
            self.assert_result(self.client.get(START), "limited")
            self.assert_result(self.client.get(CALLBACK), "limited")

    @override_settings(OIDC_ENABLED=False)
    def test_nothing_is_there_when_disabled(self):
        self.assertEqual(self.client.get(START).status_code, 404)
        self.assertEqual(self.client.get(CALLBACK).status_code, 404)
        self.assertEqual(self.client.post(LINK, {"code": "123456"}, format="json").status_code, 404)

    def test_config_names_the_provider_only_when_enabled(self):
        self.assertEqual(self.client.get("/api/auth/config/").json()["sso_name"], "Ana's NAS")
        with override_settings(OIDC_ENABLED=False):
            self.assertIsNone(self.client.get("/api/auth/config/").json()["sso_name"])


class CallbackRefusedTest(OIDCTestCase):
    """Each way back that must not be believed. The account is linked, so that
    a check that did not run would end in a session."""

    def setUp(self):
        super().setUp()
        self.linked()

    def test_control_the_same_return_untouched_signs_in(self):
        self.assert_result(self.sign_in(), "done")

    def test_a_return_in_another_browser(self):
        self.assert_result(self.come_back(self.start(), APIClient()), "failed")

    def test_the_state_of_another_sign_in(self):
        mine, theirs = self.start(), self.start(APIClient())
        self.assert_result(self.come_back({**mine, "state": theirs["state"]}), "failed")

    def test_a_token_for_another_sign_in(self):
        mine, theirs = self.start(), self.start(APIClient())
        self.assert_result(self.come_back({**mine, "nonce": theirs["nonce"]}), "failed")

    def test_a_replayed_return(self):
        query = self.start()
        self.assert_result(self.come_back(query), "done")
        self.assert_result(self.come_back(query), "failed")

    def test_an_altered_cookie(self):
        query = self.start()
        self.client.cookies["nudge_oidc"] = self.client.cookies["nudge_oidc"].value[:-1] + "!"
        self.assert_result(self.come_back(query), "failed")

    def test_an_expired_cookie(self):
        query = self.start()
        with patch("django.core.signing.time.time", return_value=now().timestamp() + 601):
            response = self.client.get(CALLBACK, {"code": "the-code", "state": query["state"]})
        self.assert_result(response, "failed")

    def test_the_person_cancels(self):
        self.start()
        self.assert_result(self.client.get(CALLBACK, {"error": "access_denied"}), "failed")

    def test_the_provider_refuses_the_code(self):
        query = self.start()
        self.provider.answers[core.METADATA["token_endpoint"]] = (400, {"error": "invalid_grant"})
        self.assert_result(self.come_back(query), "failed")

    def test_the_provider_goes_down_meanwhile(self):
        query = self.start()
        self.provider.answers[core.METADATA["token_endpoint"]] = requests.Timeout()
        self.assert_result(self.come_back(query), "unavailable")


class KnownIdentityTest(OIDCTestCase):
    def test_signs_in_with_no_code(self):
        user = self.linked()
        response = self.sign_in()
        self.assert_result(response, "done")
        self.assertEqual(mail.outbox, [])
        self.assertGreater(user.external_identities.get().last_login_at, now() - timedelta(minutes=1))
        # What the login screen does next: the cookie is a session of that account.
        access = self.client.post("/api/auth/refresh/", {}, format="json").json()["access"]
        me = self.client.get("/api/auth/me/", HTTP_AUTHORIZATION=f"Bearer {access}")
        self.assertEqual(me.json()["email"], user.email)

    def test_the_account_changed_its_email_in_nudge(self):
        user = self.linked()
        User.objects.filter(pk=user.pk).update(email="other@example.com")
        self.assert_result(self.sign_in(), "done")

    def test_a_username_given_to_somebody_else_does_not_open_the_old_account(self):
        old = self.linked()
        new = make_account("active", "new@example.com")
        self.assert_result(self.sign_in(email="new@example.com"), "code")
        self.assertEqual(mail.outbox[-1].to, ["new@example.com"])
        self.assertEqual(self.link().status_code, 200)
        self.assertEqual(ExternalIdentity.objects.get().user, new)
        self.assertFalse(old.external_identities.exists())

    def test_the_same_subject_of_another_provider_is_somebody_else(self):
        user = self.linked()
        ExternalIdentity.objects.update(issuer="https://other.example.com")
        self.assert_result(self.sign_in(), "code")
        self.assertEqual(user.external_identities.count(), 1)

    def test_deactivated(self):
        user = self.linked()
        User.objects.filter(pk=user.pk).update(is_active=False)
        self.assert_result(self.sign_in(), "denied")

    def test_waiting_for_an_administrator(self):
        user = self.linked()
        User.objects.filter(pk=user.pk).update(is_active=False, approval_requested_at=now())
        self.assert_result(self.sign_in(), "pending")

    @override_settings(OIDC_SIGNUP_POLICY="open")
    def test_waiting_when_the_provider_is_open_gets_a_code(self):
        user = self.linked()
        User.objects.filter(pk=user.pk).update(is_active=False, approval_requested_at=now())
        self.assert_result(self.sign_in(), "code")


class NewIdentityTest(OIDCTestCase):
    def test_policies_by_account(self):
        table = {
            # account: (closed, approval, open)
            None: ("denied", "code", "code"),
            "active": ("code", "code", "code"),
            "unfinished": ("denied", "code", "code"),
            "waiting": ("pending", "pending", "code"),
            "deactivated": ("denied", "denied", "denied"),
        }
        for account, results in table.items():
            for policy, result in zip(("closed", "approval", "open"), results, strict=True):
                with self.subTest(account=account, policy=policy), override_settings(OIDC_SIGNUP_POLICY=policy):
                    User.objects.all().delete()
                    mail.outbox = []
                    if account:
                        make_account(account, "Ana@example.com")
                    self.assert_result(self.sign_in(), result)
                    self.assertEqual(len(mail.outbox), int(result == "code"))
                    self.assertFalse(ExternalIdentity.objects.exists())

    @override_settings(OIDC_SIGNUP_POLICY="open")
    def test_no_usable_email(self):
        for email in (..., "", "not an email", f"{'a' * 250}@example.com"):
            with self.subTest(email=email):
                self.assert_result(self.sign_in(email=email), "no_email")
        self.assertFalse(User.objects.exists())

    def test_somebody_elses_email_gives_nothing_without_their_code(self):
        make_account("active", "victim@example.com")
        self.assert_result(self.sign_in(email="victim@example.com"), "code")
        self.assertEqual(mail.outbox[0].to, ["victim@example.com"])
        self.assertEqual(self.link("000000" if self.code() != "000000" else "111111").status_code, 400)
        self.assertEqual(self.client.post("/api/auth/refresh/", {}, format="json").status_code, 401)
        self.assertFalse(ExternalIdentity.objects.exists())

    def test_at_most_three_codes_an_hour(self):
        user = make_account("active", "ana@example.com")
        for _ in range(3):
            self.assert_result(self.sign_in(), "code")
        self.assert_result(self.sign_in(), "limited")
        self.assertEqual(len(mail.outbox), 3)
        LoginCode.objects.filter(user=user).update(created_at=now() - timedelta(minutes=61))
        for _ in range(3):  # the codes to sign in by email have their own limit
            issue_otp(user, is_signup=False, lang="en")
        self.assert_result(self.sign_in(), "code")

    @override_settings(OIDC_SIGNUP_POLICY="open")
    def test_the_code_comes_in_the_language_of_the_account_or_the_browser(self):
        self.client.defaults["HTTP_ACCEPT_LANGUAGE"] = "gl"
        self.sign_in()
        self.assertEqual(mail.outbox[-1].subject, "O teu código para usar Ana's NAS con Nudge")
        self.assertIn("Alguén iniciou sesión cunha conta de Ana's NAS", mail.outbox[-1].body)
        User.objects.update(language="es")
        self.sign_in()
        self.assertEqual(mail.outbox[-1].subject, "Tu código para usar Ana's NAS con Nudge")

    def test_no_code_token_or_email_in_the_logs(self):
        logging.disable(logging.NOTSET)  # the test settings silence INFO
        self.addCleanup(logging.disable, logging.WARNING)
        make_account("active", "ana@example.com")
        with self.assertLogs("apps.users.oidc", "INFO") as logs:
            self.sign_in()
            self.link()
        text = "\n".join(logs.output)
        for secret in (self.code(), "the-code", self.provider.token, "ana@example.com"):
            self.assertNotIn(secret, text)


class SimultaneousSignupTest(OIDCTestCase):
    def signed_up_first(self, **fields):
        """Another request creates an account between the check and the write."""
        names = iter(["ana", "ana2"])

        def unique(base):
            if not User.objects.exists():
                User.objects.create_user(username="ana", is_active=False, signup_pending=True, **fields)
            return next(names)

        return patch("apps.users.services._unique_username", unique)

    @override_settings(OIDC_SIGNUP_POLICY="open")
    def test_the_same_person_twice_gets_one_account(self):
        with self.signed_up_first(email="ana@example.com"):
            self.assert_result(self.sign_in(), "code")
        self.assertEqual(User.objects.get().login_codes.count(), 1)

    @override_settings(OIDC_SIGNUP_POLICY="open")
    def test_two_people_with_the_same_name_get_one_each(self):
        with self.signed_up_first(email="ana@other.example.com"):
            self.assert_result(self.sign_in(), "code")
        self.assertEqual(User.objects.get(email="ana@example.com").username, "ana2")


class LinkTest(OIDCTestCase):
    def test_links_and_signs_in(self):
        user = make_account("active", "ana@example.com")
        self.sign_in()
        response = self.link()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(set(response.json()), {"access", "refresh", "is_new"})
        self.assertTrue(response.cookies["nudge_refresh"].value)
        self.assertEqual(response.cookies["nudge_oidc"].value, "")
        identity = user.external_identities.get()
        self.assertEqual(
            (identity.issuer, identity.subject, identity.email, identity.username),
            (core.ISSUER, "ana", "ana@example.com", "ana"),
        )

    def test_a_password_account_keeps_its_way_in(self):
        user = make_account("active", "ana@example.com")
        User.objects.filter(pk=user.pk).update(auth_method="password")
        self.sign_in()
        self.assertEqual(self.link().status_code, 200)
        user.refresh_from_db()
        self.assertEqual(user.auth_method, "password")

    @override_settings(OIDC_SIGNUP_POLICY="open")
    def test_a_new_account_opens(self):
        self.sign_in()
        self.assertFalse(User.objects.get().is_active)
        self.assertTrue(self.link().json()["is_new"])
        self.assertTrue(User.objects.get().is_active)

    @override_settings(OIDC_SIGNUP_POLICY="approval")
    def test_a_new_account_waits_and_then_signs_in_with_no_code(self):
        self.sign_in()
        response = self.link()
        self.assertEqual((response.status_code, response.json()), (403, {"error": "approval_pending"}))
        self.assertNotIn("nudge_refresh", response.cookies)
        self.assert_result(self.sign_in(), "pending")
        approve_signup(User.objects.get().pk)
        self.assert_result(self.sign_in(), "done")

    @override_settings(OIDC_SIGNUP_POLICY="approval")
    def test_the_administrators_notice_finds_the_identity(self):
        self.sign_in()
        seen = []
        with patch(
            "apps.users.services._notify",
            lambda task, pk: seen.append(ExternalIdentity.objects.get(user=pk).username),
        ):
            self.link()
        self.assertEqual(seen, ["ana"])

    def test_wrong_codes_can_be_retried_up_to_the_limit(self):
        make_account("active", "ana@example.com")
        self.sign_in()
        wrong = "000000" if self.code() != "000000" else "111111"
        for code in (wrong, "", None, 5, ["1"], "\ud800", "1\x00"):
            # `json`: the test client cannot send a lone surrogate.
            response = self.client.post(LINK, json.dumps({"code": code}), content_type="application/json")
            self.assertEqual((response.status_code, response.json()), (400, {"error": "invalid"}))
        self.assertEqual(self.link(f" {self.code()} ").status_code, 200)

    def test_five_wrong_codes_burn_it(self):
        make_account("active", "ana@example.com")
        self.sign_in()
        wrong = "000000" if self.code() != "000000" else "111111"
        for _ in range(5):
            self.link(wrong)
        self.assertEqual(self.link().status_code, 400)

    def test_a_body_that_is_not_an_object(self):
        make_account("active", "ana@example.com")
        self.sign_in()
        self.assertEqual(self.client.post(LINK, ["x"], format="json").json(), {"error": "invalid"})

    def test_the_code_alone_is_not_enough(self):
        make_account("active", "ana@example.com")
        self.sign_in()
        response = self.link(client=APIClient())
        self.assertEqual((response.status_code, response.json()), (400, {"error": "expired"}))

    def test_the_cookie_of_the_trip_is_not_a_pending_link(self):
        make_account("active", "ana@example.com")
        self.sign_in()
        code = self.code()
        self.start()  # the cookie now holds a flow
        self.assertEqual(self.link(code).json(), {"error": "expired"})

    def test_a_pending_link_is_not_the_cookie_of_a_trip(self):
        make_account("active", "ana@example.com")
        self.sign_in()
        self.assert_result(self.client.get(CALLBACK, {"code": "x", "state": "x"}), "failed")

    def test_the_cookie_expires(self):
        make_account("active", "ana@example.com")
        self.sign_in()
        with patch("django.core.signing.time.time", return_value=now().timestamp() + 601):
            self.assertEqual(self.link().json(), {"error": "expired"})

    def test_a_sign_in_code_does_not_link(self):
        make_account("active", "ana@example.com")
        with patch("apps.users.services.secrets.randbelow", side_effect=[111111, 222222]):
            self.sign_in()
            # Asked for later, so it is the newest code of the account.
            self.client.post("/api/auth/login/start/", {"email": "ana@example.com"}, format="json")
        self.assertEqual(self.link("222222").json(), {"error": "invalid"})
        self.assertEqual(self.link("111111").status_code, 200)

    def test_too_many_tries_from_one_address(self):
        with patch.object(LoginVerifyThrottle, "get_rate", return_value="1/minute"):
            self.assertEqual(self.link("123456").status_code, 400)
            self.assertEqual(self.link("123456").status_code, 429)

    def test_deactivated_or_deleted_meanwhile(self):
        for change in ({"is_active": False}, None):
            with self.subTest(change=change):
                User.objects.all().delete()
                user = make_account("active", "ana@example.com")
                self.sign_in()
                rows = User.objects.filter(pk=user.pk)
                rows.update(**change) if change else rows.delete()
                self.assertEqual(self.link().json(), {"error": "invalid"})
                self.assertFalse(ExternalIdentity.objects.exists())

    def test_deactivated_while_the_code_is_checked(self):
        user = make_account("active", "ana@example.com")
        self.sign_in()

        def deactivate(*args, **kwargs):
            User.objects.filter(pk=user.pk).update(is_active=False)
            return True

        with patch("apps.users.oidc.verify_otp", deactivate):
            response = self.link()
        self.assertEqual(response.json(), {"error": "invalid"})
        self.assertNotIn("nudge_refresh", response.cookies)

    def test_a_request_from_another_site(self):
        make_account("active", "ana@example.com")
        self.sign_in()
        self.assertEqual(self.link(HTTP_ORIGIN="https://evil.example.com").status_code, 403)
        self.assertEqual(self.link().status_code, 200)

    def test_an_expired_session_in_the_header_does_not_get_in_the_way(self):
        make_account("active", "ana@example.com")
        self.sign_in()
        self.assertEqual(self.link(HTTP_AUTHORIZATION="Bearer old").status_code, 200)

    def test_a_long_username_is_cut_not_an_error(self):
        make_account("active", "ana@example.com")
        self.sign_in(username="a" * 300)
        self.assertEqual(self.link().status_code, 200)
        self.assertEqual(len(ExternalIdentity.objects.get().username), 255)

    def test_the_cookie_is_signed_for_its_use(self):
        make_account("active", "ana@example.com")
        self.sign_in()
        value = self.client.cookies["nudge_oidc"].value
        self.assertEqual(signing.loads(value, salt=oidc.LINK)["subject"], "ana")
        with self.assertRaises(signing.BadSignature):
            signing.loads(value, salt=oidc.FLOW)


class SettingsTest(SimpleTestCase):
    """The settings are read once per process: each case is a process."""

    def load(self, **env):
        clean = {name: value for name, value in os.environ.items() if name != "CELERY_LOG_LEVEL"}
        defaults = {
            "OIDC_DISCOVERY_URL": "https://nas.example.com/.well-known/openid-configuration",
            "OIDC_CLIENT_ID": "id",
            "OIDC_CLIENT_SECRET": "secret",
            "NUDGE_SITE_URL": "https://nudge.example.com",
            "DJANGO_DEBUG": "False",
            "DJANGO_ALLOWED_HOSTS": "nudge.example.com",
        }
        return subprocess.run(
            [sys.executable, "-c", "from django.conf import settings; print(settings.OIDC_ENABLED)"],
            env=clean | defaults | env,
            capture_output=True,
            text=True,
        )

    def test_enabled_with_the_three(self):
        self.assertEqual(self.load().stdout, "True\n")
        self.assertEqual(self.load(OIDC_CLIENT_SECRET="").stdout, "False\n")

    def test_a_configuration_that_cannot_work_stops_the_start(self):
        self.assertIn("NUDGE_SITE_URL", self.load(NUDGE_SITE_URL="").stderr)
        http = "http://nas.example.com/.well-known/openid-configuration"
        self.assertIn("must be https", self.load(OIDC_DISCOVERY_URL=http).stderr)
        self.assertEqual(self.load(OIDC_DISCOVERY_URL=http, DJANGO_DEBUG="True").stdout, "True\n")
