import logging
import os
import subprocess
import sys
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import requests
from django.contrib.auth import get_user_model
from django.core import mail
from django.core.cache import cache
from django.test import SimpleTestCase, override_settings
from django.utils.timezone import now
from rest_framework.test import APIClient, APITestCase

from oidc_core import tests as core

from . import oidc
from .accounts import set_levels, takes_new_people
from .models import ExternalIdentity
from .services import LOGIN_LOCKOUT_ATTEMPTS
from .tests_accounts import make_account, set_level
from .throttles import OIDCThrottle

User = get_user_model()

START = "/api/auth/oidc/start/"
CALLBACK = "/api/auth/oidc/callback/"


@override_settings(
    OIDC_ENABLED=True,
    OIDC_DISCOVERY_URL=core.CONFIG.discovery_url,
    OIDC_CLIENT_ID=core.CONFIG.client_id,
    OIDC_CLIENT_SECRET=core.CONFIG.client_secret,
    OIDC_PROVIDER_NAME="Ana's NAS",
    NUDGE_SITE_URL="https://nudge.example.com/",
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
        self.assertEqual("nudge_refresh" in response.cookies, result == "done")
        # The trip is over; what remains is to link the account.
        self.assertEqual(response.cookies["nudge_oidc"].value != "", result == "link")

    def member(self, state="active", email="ana@example.com", subject=None):
        """An SSO account that the claims of `sign_in` belong to."""
        user = make_account(state, email, "sso")
        ExternalIdentity.objects.create(
            user=user, issuer=core.ISSUER, subject=subject or self.claims()["sub"], username="ana"
        )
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

    def test_no_trip_when_an_administrator_turned_it_off(self):
        query = self.start()
        self.member()
        set_level("sso", "off")
        self.assert_result(self.client.get(START), "off")
        self.assert_result(self.come_back(query), "off")

    def test_config_names_the_provider_only_when_enabled(self):
        self.assertEqual(self.client.get("/api/auth/config/").json()["sso_name"], "Ana's NAS")
        with override_settings(OIDC_ENABLED=False):
            self.assertIsNone(self.client.get("/api/auth/config/").json()["sso_name"])


class CallbackRefusedTest(OIDCTestCase):
    """Each way back that must not be believed. The account exists, so that
    a check that did not run would end in a session."""

    def setUp(self):
        super().setUp()
        self.member()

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


class MemberTest(OIDCTestCase):
    """Somebody who already has an SSO account."""

    def test_signs_in(self):
        user = self.member()
        self.assert_result(self.sign_in(), "done")
        self.assertEqual(mail.outbox, [])
        self.assertIsNotNone(User.objects.get().last_login)
        # What the login screen does next: the cookie is a session of that account.
        access = self.client.post("/api/auth/refresh/", {}, format="json").json()["access"]
        me = self.client.get("/api/auth/me/", HTTP_AUTHORIZATION=f"Bearer {access}")
        self.assertEqual(me.json()["email"], user.email)

    def test_by_state(self):
        for state, result in (("waiting", "pending"), ("deactivated", "denied")):
            with self.subTest(state=state):
                User.objects.all().delete()
                self.member(state)
                self.assert_result(self.sign_in(), result)

    def test_an_account_that_uses_another_method_now(self):
        user = self.member()
        for method in ("otp", "password"):
            with self.subTest(method=method):
                User.objects.filter(pk=user.pk).update(auth_method=method)
                self.assert_result(self.sign_in(), "link")
                self.assert_result(self.sign_in(email="new@example.com"), "email_taken")

    def test_the_email_is_compared_without_case(self):
        self.member(email="Ana@example.com")
        self.assert_result(self.sign_in(email="ANA@example.com"), "done")

    def test_another_email_is_refused_until_it_changes_in_nudge(self):
        # Also what stops somebody who was given the username of another person.
        user = self.member()
        self.assert_result(self.sign_in(email="new@example.com"), "email_changed")
        self.assertEqual(User.objects.count(), 1)
        User.objects.filter(pk=user.pk).update(email="new@example.com")
        self.assert_result(self.sign_in(email="new@example.com"), "done")

    def test_the_same_subject_of_another_provider_is_somebody_else(self):
        self.member()
        ExternalIdentity.objects.update(issuer="https://other.example.com")
        self.assert_result(self.sign_in(), "email_taken")


class NewPersonTest(OIDCTestCase):
    def test_by_level(self):
        for level, result in (("login", "no_account"), ("signup", "pending"), ("signup_access", "done")):
            with self.subTest(level=level):
                User.objects.all().delete()
                set_level("sso", level)
                with patch("apps.users.accounts.notify_signup_request.delay") as notify:
                    self.assert_result(self.sign_in(email="Ana@Example.com"), result)
                self.assertEqual(notify.call_count, int(result == "pending"))
                self.assertEqual(mail.outbox, [])
                if result == "no_account":
                    self.assertFalse(User.objects.exists())
                    continue
                user = User.objects.get()
                self.assertEqual((user.email, user.auth_method), ("ana@example.com", "sso"))
                self.assertEqual(user.state, "waiting" if result == "pending" else "active")
                self.assertFalse(user.has_usable_password())
                self.assertFalse(user.is_staff)
                identity = user.external_identity
                self.assertEqual((identity.issuer, identity.subject), (core.ISSUER, self.claims()["sub"]))
                # The same person again is known, and asks for nothing new.
                with patch("apps.users.accounts.notify_signup_request.delay") as notify:
                    self.assert_result(self.sign_in(), result)
                notify.assert_not_called()

    def test_waiting_by_default(self):
        self.assert_result(self.sign_in(), "pending")

    def test_the_email_of_another_account_opens_and_changes_nothing(self):
        for level in ("login", "signup", "signup_access"):
            set_level("sso", level)
            for method in ("otp", "password", "sso"):
                for state in ("active", "waiting", "deactivated"):
                    with self.subTest(level=level, method=method, state=state):
                        User.objects.all().delete()
                        user = make_account(state, "Ana@example.com", method)
                        can_link = state == "active" and method != "sso"
                        self.assert_result(self.sign_in(), "link" if can_link else "email_taken")
                        self.assertFalse(ExternalIdentity.objects.exists())
                        self.assertEqual(User.objects.get().pk, user.pk)

    def test_an_unproven_registration_does_not_hold_the_email(self):
        squatter = make_account("unfinished", "ana@example.com")
        set_level("sso", "login")
        self.assert_result(self.sign_in(), "no_account")
        self.assertTrue(User.objects.filter(pk=squatter.pk).exists())
        set_level("sso", "signup")
        self.assert_result(self.sign_in(), "pending")
        self.assertEqual(User.objects.get().auth_method, "sso")

    def test_an_account_that_waits_for_its_password_holds_the_email(self):
        make_account("unfinished", "ana@example.com", "password")
        self.assert_result(self.sign_in(), "email_taken")

    def test_no_usable_email(self):
        for email in (..., "", "not an email", f"{'a' * 250}@example.com"):
            with self.subTest(email=email):
                self.assert_result(self.sign_in(email=email), "no_email")
        self.assertFalse(User.objects.exists())

    def test_the_account_speaks_the_language_of_the_browser(self):
        self.client.defaults["HTTP_ACCEPT_LANGUAGE"] = "gl"
        self.sign_in()
        self.assertEqual(User.objects.get().language, "gl")

    def test_no_code_token_or_email_in_the_logs(self):
        logging.disable(logging.NOTSET)  # the test settings silence INFO
        self.addCleanup(logging.disable, logging.WARNING)
        with self.assertLogs("apps.users.oidc", "INFO") as logs:
            self.sign_in()
        text = "\n".join(logs.output)
        for secret in ("the-code", self.provider.token, "ana@example.com"):
            self.assertNotIn(secret, text)


class LinkTest(OIDCTestCase):
    """A PIN or password account whose person comes with SSO."""

    def arrive(self, method="password", **fields):
        user = make_account("active", "Ana@example.com", method)
        User.objects.filter(pk=user.pk).update(**fields)
        self.assert_result(self.sign_in(), "link")
        self.user = user
        return user

    def link_start(self):
        return self.client.post("/api/auth/oidc/link/start/", {}, format="json")

    def link(self, **proof):
        response = self.client.post("/api/auth/oidc/link/", proof, format="json")
        self.user.refresh_from_db()
        return response

    def code(self):
        with patch("apps.users.services.send_login_email.delay") as send:
            self.assertEqual(self.link_start().json(), {"email": self.user.email, "method": "otp"})
        return send.call_args.args[1]

    def assert_error(self, response, error, status=400):
        self.assertEqual((response.status_code, response.json()), (status, {"error": error}))
        self.assertNotIn("nudge_refresh", response.cookies)
        self.assertNotEqual(self.user.auth_method, "sso")
        self.assertFalse(ExternalIdentity.objects.exists())

    def assert_linked(self, response):
        self.assertEqual(response.status_code, 200, response.content)
        self.assertIn("nudge_refresh", response.cookies)
        self.assertEqual(response.cookies["nudge_oidc"].value, "")
        self.assertEqual((self.user.auth_method, self.user.state), ("sso", "active"))
        self.assertFalse(self.user.has_usable_password())
        self.assertEqual(self.user.external_identity.subject, self.claims()["sub"])
        self.assertEqual(User.objects.count(), 1)

    def test_with_the_password(self):
        self.arrive()
        with patch("apps.users.services.send_login_email.delay") as send:
            self.assertEqual(self.link_start().json(), {"email": self.user.email, "method": "password"})
        send.assert_not_called()
        self.assert_error(self.link(password="wrong"), "invalid")
        self.assert_linked(self.link(password="pw"))
        # From now on, only the button.
        self.assert_result(self.sign_in(), "done")
        verify = self.client.post(
            "/api/auth/login/verify/", {"email": "ana@example.com", "password": "pw"}, format="json"
        )
        self.assertEqual(verify.json(), {"error": "method_mismatch"})

    def test_with_the_code(self):
        self.arrive("otp")
        code = self.code()
        self.assert_error(self.link(code="000000" if code != "000000" else "111111"), "invalid")
        self.assert_linked(self.link(code=code))
        self.assertEqual(self.link(code="123456").json(), {"error": "expired"})

    def test_whatever_the_access_table_says_of_the_method_it_leaves(self):
        for method in ("otp", "password"):
            with self.subTest(method=method):
                User.objects.all().delete()
                set_level(method, "off")
                set_level("sso", "login")  # nobody new: this person is not
                self.arrive(method)
                self.assert_linked(self.link(**({"code": self.code()} if method == "otp" else {"password": "pw"})))

    def test_an_administrator_goes_on_being_one(self):
        self.arrive(is_staff=True, is_superuser=True)
        self.assert_linked(self.link(password="pw"))
        self.assertTrue(self.user.is_staff and self.user.is_superuser)

    def test_only_with_what_the_account_uses(self):
        self.arrive("otp")
        self.assert_error(self.link(password="pw"), "invalid")
        self.assertEqual(self.link().status_code, 400)

    def test_wrong_passwords_lock_it_as_when_signing_in(self):
        self.arrive()
        for _ in range(LOGIN_LOCKOUT_ATTEMPTS):
            self.link(password="wrong")
        self.assert_error(self.link(password="pw"), "locked", 429)

    def test_without_the_cookie_of_this_browser(self):
        self.arrive()
        for cookie in (None, "altered", self.start(APIClient())["state"]):
            with self.subTest(cookie=cookie):
                self.client.cookies.clear()
                if cookie:
                    self.client.cookies["nudge_oidc"] = cookie
                self.assert_error(self.link_start(), "expired")
                self.assert_error(self.link(password="pw"), "expired")

    def test_the_cookie_of_the_trip_does_not_link(self):
        self.arrive()
        self.start()
        self.assert_error(self.link(password="pw"), "expired")

    def test_an_account_that_changed_meanwhile(self):
        for change in ({"is_active": False}, {"email": "new@example.com"}, {"setup_pending": True}):
            with self.subTest(change=change):
                User.objects.all().delete()
                self.arrive()
                User.objects.filter(pk=self.user.pk).update(**change)
                self.assert_error(self.link(password="pw"), "expired")

    def test_the_first_administrator_sets_the_account_up_before(self):
        user = make_account("active", "ana@example.com", "password")
        User.objects.filter(pk=user.pk).update(setup_pending=True)
        self.assert_result(self.sign_in(), "email_taken")

    def test_the_identity_became_of_another_account(self):
        self.arrive()
        other = make_account("active", "other@example.com", "sso")
        ExternalIdentity.objects.create(user=other, issuer=core.ISSUER, subject=self.claims()["sub"])
        self.assertEqual(self.link(password="pw").json(), {"error": "expired"})
        self.assertEqual(self.user.auth_method, "password")
        self.assertTrue(self.user.check_password("pw"))

    def test_sso_turned_off_meanwhile(self):
        self.arrive()
        set_level("sso", "off")
        self.assert_error(self.link_start(), "method_off", 403)
        self.assert_error(self.link(password="pw"), "method_off", 403)

    def link_while(self, happens):
        """Link with the right password; `happens` runs once it has been checked."""
        check = oidc.wrong_password

        def slowly(*args):
            answer = check(*args)
            happens()
            return answer

        with patch("apps.users.oidc.wrong_password", slowly):
            return self.link(password="pw")

    def test_deactivated_while_the_password_is_checked(self):
        self.arrive()
        response = self.link_while(lambda: User.objects.filter(pk=self.user.pk).update(is_active=False))
        self.assertEqual((response.status_code, response.json()), (400, {"error": "expired"}))
        self.assertEqual(self.user.auth_method, "password")
        self.assertFalse(ExternalIdentity.objects.filter(user=self.user).exists())

    def test_sso_turned_off_while_the_password_is_checked(self):
        # It would leave no administrator able to sign in: the other one uses SSO.
        self.member(email="other@example.com", subject="other")
        User.objects.update(is_staff=True)
        self.arrive(is_staff=True)
        response = self.link_while(lambda: set_levels({"sso": "off"}))
        self.assertEqual((response.status_code, response.json()), (403, {"error": "method_off"}))
        self.assertEqual(self.user.auth_method, "password")
        self.assertTrue(self.user.check_password("pw"))

    def test_codes_to_one_address_are_limited(self):
        self.arrive("otp")
        with patch("apps.users.throttles.EmailDestThrottle.get_rate", return_value="1/hour"):
            self.assertEqual(self.link_start().status_code, 200)
            self.assertEqual(self.link_start().status_code, 429)


class SimultaneousTest(OIDCTestCase):
    """Another request writes between the check and the write of this one."""

    def meanwhile(self, happen):
        done = []

        def check(method):
            if not done:
                done.append(True)
                happen()
            return takes_new_people(method)

        return patch("apps.users.oidc.takes_new_people", check)

    def test_the_same_person_in_two_tabs(self):
        set_level("sso", "signup_access")
        with self.meanwhile(self.member):
            self.assert_result(self.sign_in(), "done")
        self.assertEqual(User.objects.count(), 1)

    def test_the_same_person_in_two_tabs_before_the_email_is_checked(self):
        set_level("sso", "signup_access")
        find, finished = oidc._find, []

        def not_yet(identity):
            found = find(identity)
            if not finished:
                finished.append(self.member())
            return found

        with patch("apps.users.oidc._find", not_yet):
            self.assert_result(self.sign_in(), "done")
        self.assertEqual(User.objects.count(), 1)

    def test_the_same_person_with_another_email(self):
        with self.meanwhile(lambda: self.member(email="old@example.com")):
            self.assert_result(self.sign_in(), "email_changed")
        self.assertEqual(User.objects.count(), 1)

    def test_somebody_else_with_that_email(self):
        with self.meanwhile(lambda: make_account("active", "ana@example.com")):
            self.assert_result(self.sign_in(), "link")
        self.assertEqual(User.objects.count(), 1)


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
