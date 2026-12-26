"""The link with which people set their own password, and `restore_access`."""

import io
import logging
import re
from datetime import datetime, timedelta
from unittest.mock import patch

from django.contrib.auth.tokens import default_token_generator
from django.core import mail
from django.core.cache import cache
from django.core.management import CommandError, call_command
from django.test import override_settings
from kombu.exceptions import OperationalError
from rest_framework.test import APITestCase

from . import accounts
from .models import ExternalIdentity, FailedLoginAttempt, User
from .password_link import link_path
from .tests_accounts import make_account, set_level
from .tests_administration import USERS, AdministratorTestCase, make_admin

URL = "/api/auth/password-link/"
GOOD = "a-Long-one-91"


@override_settings(NUDGE_SITE_URL="https://nudge.example.com/")
class SendLinkTest(AdministratorTestCase):
    def link(self):
        return re.search(r"https://nudge\.example\.com/activate#(\d+)\.(\S+)", mail.outbox[-1].body)

    def test_creating_a_password_account_sends_it(self):
        response = self.client.post(USERS, {"email": "ana@example.com", "method": "password"}, format="json")
        self.assertIs(response.json()["link_sent"], True)
        user = User.objects.get(email="ana@example.com")
        self.assertEqual(mail.outbox[0].to, ["ana@example.com"])
        self.assertEqual(self.link()[1], str(user.pk))
        self.assertTrue(default_token_generator.check_token(user, self.link()[2]))

    def test_changing_to_password_sends_it_and_nothing_else_does(self):
        user = make_account("active", "pin@example.com")
        self.assertNotIn("link_sent", self.patch(user, first_name="Ana").json())
        self.assertIs(self.patch(user, method="password").json()["link_sent"], True)
        self.assertNotIn("link_sent", self.patch(user, method="password").json())
        self.assertNotIn("link_sent", self.patch(user, method="otp").json())
        response = self.client.post(USERS, {"email": "ana@example.com", "method": "otp"}, format="json")
        self.assertNotIn("link_sent", response.json())
        self.assertEqual(len(mail.outbox), 1)

    def test_changing_to_password_a_closed_account_does_not(self):
        user = make_account("deactivated", "pin@example.com")
        self.assertNotIn("link_sent", self.patch(user, method="password").json())
        self.assertIs(self.patch(user, is_active=True).json()["link_sent"], True)

    def test_a_new_email_for_an_unfinished_account_sends_it_there(self):
        user = make_account("unfinished", "typo@example.com", "password")
        self.assertIs(self.patch(user, email="ana@example.com").json()["link_sent"], True)
        self.assertEqual(mail.outbox[0].to, ["ana@example.com"])

    def test_a_name_reads_as_it_is_in_the_plain_text(self):
        user = make_account("unfinished", "oneil@example.com", "password")
        self.patch(user, first_name="O'Neil")
        self.client.post(f"{USERS}{user.pk}/send-link/")
        self.assertIn("O'Neil", mail.outbox[-1].body)

    def test_a_password_with_spaces_around_keeps_working(self):
        user = make_account("unfinished", "ana@example.com", "password")
        uid, token = link_path(user).split("#")[1].split(".", 1)
        spaced = f" {GOOD} "
        self.client.force_authenticate(None)
        response = self.client.post(URL, {"uid": uid, "token": token, "password": spaced}, format="json")
        self.assertEqual(response.status_code, 200, response.content)
        login = {"email": "ana@example.com", "password": spaced}
        self.assertEqual(self.client.post("/api/auth/login/verify/", login, format="json").status_code, 200)

    def test_on_request(self):
        for state, expected in (("active", 204), ("unfinished", 204), ("waiting", 409), ("deactivated", 409)):
            with self.subTest(state=state):
                user = make_account(state, f"{state}@example.com", "password")
                self.assertEqual(self.client.post(f"{USERS}{user.pk}/send-link/").status_code, expected)
        user = make_account("active", "pin@example.com")
        self.assert_refused(self.client.post(f"{USERS}{user.pk}/send-link/"), "no_link")
        set_level("password", "off")
        self.assert_refused(self.client.post(f"{USERS}{self.admin.pk}/send-link/"), "method_off")
        self.assertEqual(self.client.post(f"{USERS}0/send-link/").status_code, 404)
        self.assertEqual(len(mail.outbox), 2)

    def test_administrators_only(self):
        self.client.force_authenticate(make_account("active", "plain@example.com", "password"))
        self.assertEqual(self.client.post(f"{USERS}{self.admin.pk}/send-link/").status_code, 403)

    def test_without_a_site_url_nothing_is_done(self):
        user = make_account("active", "pin@example.com")
        with override_settings(NUDGE_SITE_URL=""):
            response = self.client.post(USERS, {"email": "ana@example.com", "method": "password"}, format="json")
            self.assert_refused(response, "no_site_url")
            self.assert_refused(self.patch(user, method="password"), "no_site_url")
            self.assert_refused(self.client.post(f"{USERS}{self.admin.pk}/send-link/"), "no_site_url")
        self.assertFalse(User.objects.filter(email="ana@example.com").exists())
        self.assertEqual(user.auth_method, "otp")
        self.assertEqual(mail.outbox, [])

    def test_with_the_broker_down_it_says_so(self):
        with (
            patch("apps.users.password_link.send_password_link_email.delay", side_effect=OperationalError),
            self.assertLogs("apps.users.password_link", "ERROR"),
        ):
            response = self.client.post(USERS, {"email": "ana@example.com", "method": "password"}, format="json")
            self.assertEqual((response.status_code, response.json()["link_sent"]), (201, False))
            self.assertEqual(self.client.post(f"{USERS}{self.admin.pk}/send-link/").status_code, 503)

    def test_the_email_in_every_language(self):
        for lang, new, again in (
            ("en", "Your Nudge account is ready", "A new password for Nudge"),
            ("es", "Tu cuenta de Nudge está lista", "Una contraseña nueva para Nudge"),
            ("gl", "A túa conta de Nudge está lista", "Un contrasinal novo para Nudge"),
        ):
            for state, subject in (("unfinished", new), ("active", again)):
                with self.subTest(lang=lang, state=state):
                    user = make_account(state, f"{lang}-{state}@example.com", "password")
                    User.objects.filter(pk=user.pk).update(language=lang)
                    self.client.post(f"{USERS}{user.pk}/send-link/")
                    message = mail.outbox[-1]
                    self.assertEqual(message.subject, subject)
                    html = message.alternatives[0][0]
                    self.assertIn(f'href="{self.link()[0]}"', html)
                    self.assertIn(f'lang="{lang}"', html)

    def test_neither_link_nor_token_is_logged(self):
        logging.disable(logging.NOTSET)  # the settings silence the test run
        self.addCleanup(logging.disable, logging.WARNING)
        lines = []
        with patch.object(logging.Logger, "handle", lambda _, record: lines.append(record.getMessage())):
            self.client.post(f"{USERS}{self.admin.pk}/send-link/")
            uid, token = self.link()[1], self.link()[2]
            self.client.force_authenticate(None)
            for password in ("short", GOOD, GOOD):
                self.client.post(URL, {"uid": uid, "token": token, "password": password}, format="json")
        self.assertTrue(lines)
        self.assertNotIn(token, "\n".join(lines))


class PasswordLinkTest(APITestCase):
    def setUp(self):
        cache.clear()
        self.user = make_account("unfinished", "ana@example.com", "password")

    def use(self, link=None, password=GOOD):
        uid, _, token = (link or link_path(self.user)).split("#")[1].partition(".")
        response = self.client.post(URL, {"uid": uid, "token": token, "password": password}, format="json")
        self.user.refresh_from_db()
        return response

    def assert_invalid(self, response):
        self.assertEqual((response.status_code, response.json()), (400, {"error": "invalid_link"}))
        self.assertNotIn("nudge_refresh", response.cookies)

    def test_it_finishes_the_account_and_signs_in(self):
        FailedLoginAttempt.objects.create(user=self.user)
        response = self.use()
        self.assertEqual(response.status_code, 200)
        self.assertIn("access", response.json())
        self.assertIn("nudge_refresh", response.cookies)
        self.assertEqual(self.user.state, "active")
        self.assertTrue(self.user.check_password(GOOD))
        self.assertFalse(self.user.failed_logins.exists())

    def test_it_works_once(self):
        link = link_path(self.user)
        self.use(link)
        self.assert_invalid(self.use(link, "another-Long-one-92"))
        self.assertTrue(self.user.check_password(GOOD))

    def test_it_works_with_a_dead_session_in_the_browser(self):
        self.client.credentials(HTTP_AUTHORIZATION="Bearer garbage")
        self.assertEqual(self.use().status_code, 200)

    def test_it_lasts_three_days(self):
        link = link_path(self.user)
        for days, status in ((2.9, None), (3.1, 400)):
            later = datetime.now() + timedelta(days=days)
            with self.subTest(days=days), patch.object(default_token_generator, "_now", return_value=later):
                if status:
                    self.assert_invalid(self.use(link))
                else:
                    self.assertTrue(default_token_generator.check_token(self.user, link.split(".", 1)[1]))

    def test_altered_or_of_somebody_else(self):
        other = make_account("active", "other@example.com", "password")
        token = link_path(self.user).split(".", 1)[1]
        for link in (f"#{self.user.pk}.x{token}", f"#{other.pk}.{token}", f"#0.{token}"):
            with self.subTest(link=link):
                self.assert_invalid(self.use(link))
        for body in ({}, {"uid": "x", "token": token, "password": GOOD}, {"uid": self.user.pk, "password": GOOD}):
            with self.subTest(body=body):
                self.assertEqual(self.client.post(URL, body, format="json").status_code, 400)

    def test_accounts_that_cannot_use_it(self):
        for fields in ({"signup_pending": False}, {"auth_method": "otp"}, {"auth_method": "sso"}):
            with self.subTest(fields=fields):
                User.objects.filter(pk=self.user.pk).update(
                    **{"signup_pending": True, "auth_method": "password", **fields}
                )
                self.user.refresh_from_db()
                self.assert_invalid(self.use())
                self.assertFalse(self.user.is_active)

    def test_a_new_email_voids_it(self):
        link = link_path(self.user)
        User.objects.filter(pk=self.user.pk).update(email="new@example.com")
        self.assert_invalid(self.use(link))

    def test_with_password_turned_off(self):
        set_level("password", "off")
        response = self.use()
        self.assertEqual((response.status_code, response.json()), (403, {"error": "method_off"}))
        self.assertEqual(self.user.state, "unfinished")

    def test_a_weak_password_does_not_spend_it(self):
        link = link_path(self.user)
        response = self.use(link, "12345678")
        self.assertEqual((response.status_code, response.json()["error"]), (400, "weak_password"))
        self.assertTrue(response.json()["detail"])
        self.assertEqual(self.user.state, "unfinished")
        self.assertEqual(self.use(link).status_code, 200)

    def test_it_is_throttled(self):
        with patch("apps.users.throttles.PasswordLinkThrottle.get_rate", return_value="2/minute"):
            self.assertEqual([self.use("#0.x").status_code for _ in range(3)], [400, 400, 429])


class RestoreAccessTest(APITestCase):
    def restore(self, email):
        out = io.StringIO()
        call_command("restore_access", email, stdout=out)
        return re.search(r"/activate#(\d+)\.(\S+)", out.getvalue())

    def test_an_administrator_of_any_method_gets_back_in(self):
        for method in ("otp", "sso", "password"):
            with self.subTest(method=method):
                set_level("password", "off")
                user = make_admin(f"{method}@example.com", method)
                User.objects.filter(pk=user.pk).update(is_active=method != "sso")
                if method == "sso":
                    ExternalIdentity.objects.create(user=user, issuer="https://nas", subject="1")
                uid, token = self.restore(user.email.upper()).groups()
                self.assertTrue(accounts.is_on("password"))
                response = self.client.post(URL, {"uid": uid, "token": token, "password": GOOD}, format="json")
                self.assertEqual(response.status_code, 200)
                user.refresh_from_db()
                self.assertEqual((user.auth_method, user.state), ("password", "active"))

    def test_the_password_it_had_keeps_working_until_then(self):
        user = make_admin()
        self.restore(user.email)
        user.refresh_from_db()
        self.assertTrue(user.is_active and user.check_password("pw"))

    def test_nobody_else(self):
        make_account("active", "plain@example.com")
        for email in ("plain@example.com", "nobody@example.com"):
            with self.subTest(email=email), self.assertRaises(CommandError):
                self.restore(email)
        self.assertEqual(User.objects.get().auth_method, "otp")
