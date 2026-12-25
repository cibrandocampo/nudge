"""Sign-in methods, the state of each account, registering and approving."""

import os
import re
import subprocess
import sys
import threading
from datetime import timedelta
from unittest.mock import patch

from django.conf import settings
from django.core import mail
from django.core.cache import cache
from django.db import IntegrityError, connection, transaction
from django.test import TestCase, TransactionTestCase, override_settings
from django.utils.timezone import now
from kombu.exceptions import OperationalError
from rest_framework.test import APITestCase

from . import accounts
from .models import ExternalIdentity, LoginCode, SignInMethod, User
from .services import issue_otp, verify_otp
from .tasks import notify_signup_request, send_account_approved_email


def set_level(method, level):
    SignInMethod.objects.update_or_create(method=method, defaults={"level": level})


def make_account(state, email="new@example.com", method="otp"):
    fields = {
        "active": {},
        "unfinished": {"is_active": False, "signup_pending": True},
        "waiting": {"is_active": False, "approval_requested_at": now()},
        "deactivated": {"is_active": False},
    }[state]
    return User.objects.create_user(
        username=email.split("@")[0], email=email, password="pw", auth_method=method, **fields
    )


class SignInMethodTest(TestCase):
    def test_levels_nobody_has_set(self):
        self.assertEqual(accounts.sign_in_levels(), {"sso": "off", "otp": "login", "password": "login"})
        with override_settings(OIDC_ENABLED=True):
            self.assertEqual(accounts.sign_in_levels()["sso"], "signup")

    def test_sso_is_off_without_its_connection_data(self):
        set_level("sso", "signup_access")
        self.assertFalse(accounts.is_on("sso"))
        self.assertFalse(accounts.takes_new_people("sso"))

    def test_what_each_level_allows(self):
        for level, on, new in (
            ("off", False, False),
            ("login", True, False),
            ("signup", True, True),
            ("signup_access", True, True),
        ):
            with self.subTest(level=level):
                set_level("otp", level)
                self.assertEqual((accounts.is_on("otp"), accounts.takes_new_people("otp")), (on, new))

    def test_nobody_registers_with_a_password(self):
        for level in ("signup", "signup_access"):
            with self.subTest(level=level), self.assertRaises(IntegrityError), transaction.atomic():
                set_level("password", level)
        set_level("password", "off")
        self.assertEqual(str(SignInMethod.objects.get()), "password: off")

    def test_state_of_an_account(self):
        for state in ("active", "unfinished", "waiting", "deactivated"):
            with self.subTest(state=state):
                self.assertEqual(make_account(state, f"{state}@example.com").state, state)


class CreateAccountTest(TestCase):
    def test_email_taken_whatever_its_case(self):
        make_account("active", "Ana@example.com")
        with self.assertRaises(accounts.EmailTaken):
            accounts.create_account("ana@example.com", "password", "en")

    def test_replaces_only_an_unproven_pin_registration(self):
        squatter = make_account("unfinished", "ana@example.com")
        new = accounts.create_account("ana@example.com", "password", "gl", is_active=False, signup_pending=True)
        self.assertFalse(User.objects.filter(pk=squatter.pk).exists())
        self.assertEqual((new.auth_method, new.language, new.has_usable_password()), ("password", "gl", False))
        with self.assertRaises(accounts.EmailTaken):
            accounts.create_account("ana@example.com", "otp", "en")

    def test_a_username_taken_meanwhile_gets_another(self):
        make_account("active", "ana@one.example.com")
        with patch("apps.users.accounts._unique_username", side_effect=["ana", "ana2"]):
            self.assertEqual(accounts.create_account("ana@two.example.com", "otp", "en").username, "ana2")

    def test_two_pin_registrations_at_once_share_the_account(self):
        first = make_account("unfinished", "ana@example.com")
        self.assertEqual(accounts.register_by_pin("ana@example.com", "en"), first)


class ReplacedWhileProvenTest(TransactionTestCase):
    def test_a_registration_whose_code_is_entered_meanwhile_is_kept(self):
        person = make_account("unfinished", "ana@example.com")
        outcome = []

        def replace():
            try:
                accounts.create_account("ana@example.com", "sso", "en", is_active=True)
                outcome.append("replaced")
            except accounts.EmailTaken:
                outcome.append("taken")
            finally:
                connection.close()

        other = threading.Thread(target=replace)
        with transaction.atomic():  # the right code, not committed yet
            User.objects.filter(pk=person.pk).update(is_active=True, signup_pending=False)
            other.start()
            other.join(0.7)  # time to reach the row and wait for it
            self.assertEqual(outcome, [])
        other.join(10)
        self.assertEqual(outcome, ["taken"])
        self.assertEqual(User.objects.get().pk, person.pk)


class EmailFormTest(APITestCase):
    EMAIL = "new@example.com"

    def setUp(self):
        cache.clear()
        mail.outbox = []

    def start(self):
        return self.client.post("/api/auth/login/start/", {"email": self.EMAIL}, format="json")

    def verify(self, **proof):
        return self.client.post("/api/auth/login/verify/", {"email": self.EMAIL, **proof}, format="json")

    def code(self):
        return re.search(r"\b(\d{6})\b", mail.outbox[-1].body).group(1)

    def assert_answer(self, response, status, body):
        self.assertEqual((response.status_code, response.json()), (status, body))
        self.assertNotIn("nudge_refresh", response.cookies)

    @override_settings(OIDC_ENABLED=True)
    def test_start_by_method_state_and_level(self):
        found = lambda method: (200, {"method": method})  # noqa: E731
        missing = (404, {"error": "user_not_found"})
        waiting = (403, {"error": "approval_pending"})
        off = (403, {"error": "method_off"})
        idle = (403, {"error": "not_activated"})
        # account: what `off`, `login`, `signup` and `signup_access` of its method answer
        table = {
            ("otp", "none"): (missing, missing, found("otp"), found("otp")),
            ("otp", "unfinished"): (missing, missing, found("otp"), found("otp")),
            ("otp", "active"): (off, found("otp"), found("otp"), found("otp")),
            ("otp", "waiting"): (waiting,) * 4,
            ("otp", "deactivated"): (missing,) * 4,
            ("password", "unfinished"): (off, idle),
            ("password", "active"): (off, found("password")),
            ("password", "waiting"): (waiting,) * 2,
            ("password", "deactivated"): (missing,) * 2,
            ("sso", "active"): (off, found("sso"), found("sso"), found("sso")),
            ("sso", "waiting"): (waiting,) * 4,
            ("sso", "deactivated"): (missing,) * 4,
        }
        for (method, state), answers in table.items():
            for level, answer in zip(("off", "login", "signup", "signup_access"), answers, strict=False):
                with self.subTest(method=method, state=state, level=level):
                    cache.clear()
                    User.objects.all().delete()
                    mail.outbox = []
                    set_level(method, level)
                    if state != "none":
                        make_account(state, self.EMAIL, method)
                    self.assert_answer(self.start(), *answer)
                    self.assertEqual(len(mail.outbox), int(answer == found("otp")))
                    self.assertEqual(User.objects.count(), int(state != "none" or answer == found("otp")))

    @override_settings(OIDC_ENABLED=True)
    def test_only_the_credential_of_the_method_opens_an_account(self):
        for method in ("otp", "password", "sso"):
            with self.subTest(method=method):
                User.objects.all().delete()
                user = make_account("active", self.EMAIL, method)  # its password is "pw", whatever its method
                issue_otp(user, is_signup=False, lang="en")
                self.assertEqual(self.verify(password="pw").status_code, 200 if method == "password" else 400)
                self.assertEqual(self.verify(code=self.code()).status_code, 200 if method == "otp" else 400)

    def test_a_right_credential_with_the_method_off(self):
        for method in ("otp", "password"):
            with self.subTest(method=method):
                User.objects.all().delete()
                user = make_account("active", self.EMAIL, method)
                issue_otp(user, is_signup=False, lang="en")
                set_level(method, "off")
                proof = {"password": "pw"} if method == "password" else {"code": self.code()}
                self.assert_answer(self.verify(**proof), 403, {"error": "method_off"})

    def test_a_right_credential_of_an_account_that_cannot_enter(self):
        set_level("otp", "signup_access")
        for method, state in (
            ("password", "unfinished"),
            ("password", "waiting"),
            ("password", "deactivated"),
            ("otp", "waiting"),
            ("otp", "deactivated"),
        ):
            with self.subTest(method=method, state=state):
                User.objects.all().delete()
                user = make_account(state, self.EMAIL, method)
                issue_otp(user, is_signup=False, lang="en")
                proof = {"password": "pw"} if method == "password" else {"code": self.code()}
                self.assert_answer(self.verify(**proof), 400, {"error": "invalid"})
                user.refresh_from_db()
                self.assertEqual(user.state, state)

    def test_registering_and_waiting(self):
        set_level("otp", "signup")
        self.assert_answer(self.start(), 200, {"method": "otp"})
        user = User.objects.get(email=self.EMAIL)
        self.assertEqual(user.state, "unfinished")  # nothing to approve until the email is proven

        self.assert_answer(self.verify(code=self.code()), 403, {"error": "approval_pending"})
        user.refresh_from_db()
        self.assertEqual(user.state, "waiting")
        self.assertFalse(user.signup_pending)

        self.assert_answer(self.start(), 403, {"error": "approval_pending"})
        self.assertEqual(len(mail.outbox), 1)  # no more codes while it waits
        set_level("otp", "signup_access")  # those who already wait still do
        self.assert_answer(self.start(), 403, {"error": "approval_pending"})

    def test_registering_and_entering(self):
        set_level("otp", "signup_access")
        self.start()
        self.assertEqual(self.verify(code=self.code()).status_code, 200)
        self.assertEqual(User.objects.get().state, "active")

    def test_registration_closed_before_the_code_is_entered(self):
        set_level("otp", "signup_access")
        self.start()
        set_level("otp", "login")
        self.assert_answer(self.verify(code=self.code()), 400, {"error": "invalid"})
        self.assertEqual(User.objects.get().state, "unfinished")

    def test_a_wrong_code_asks_for_nothing(self):
        set_level("otp", "signup")
        self.start()
        with patch("apps.users.accounts.notify_signup_request.delay") as notify:
            self.assertEqual(self.verify(code="000000" if self.code() != "000000" else "111111").status_code, 400)
        notify.assert_not_called()
        self.assertEqual(User.objects.get().state, "unfinished")

    def test_an_account_settled_while_its_code_is_checked_gets_no_session(self):
        set_level("otp", "signup_access")
        for change in (lambda user: user.delete(), lambda user: User.objects.update(signup_pending=False)):
            User.objects.all().delete()
            cache.clear()
            self.start()

            def meanwhile(user, code, change=change):
                change(User.objects.get(pk=user.pk))
                return True

            with patch("apps.users.views.verify_otp", side_effect=meanwhile):
                self.assert_answer(self.verify(code="123456"), 400, {"error": "invalid"})

    def test_a_code_opens_once(self):
        user = make_account("active", self.EMAIL)
        issue_otp(user, is_signup=False, lang="en")
        self.assertTrue(verify_otp(user, self.code()))
        self.assertFalse(verify_otp(user, self.code()))

    def test_a_code_used_meanwhile_by_another_request(self):
        user = make_account("active", self.EMAIL)
        issue_otp(user, is_signup=False, lang="en")

        def used_meanwhile(raw):
            LoginCode.objects.update(consumed_at=now())
            return hash_code(raw)

        hash_code = LoginCode.hash_code
        with patch.object(LoginCode, "hash_code", side_effect=used_meanwhile):
            self.assertFalse(verify_otp(user, self.code()))

    def test_using_a_code_spends_the_older_ones(self):
        user = make_account("active", self.EMAIL)
        issue_otp(user, is_signup=False, lang="en")
        older = self.code()
        issue_otp(user, is_signup=False, lang="en")
        self.assertTrue(verify_otp(user, self.code()))
        self.assertFalse(verify_otp(user, older))

    def test_a_code_opens_only_its_account(self):
        user = make_account("active", self.EMAIL)
        issue_otp(user, is_signup=False, lang="en")
        other = make_account("active", "other@example.com")
        self.assertFalse(verify_otp(other, self.code()))
        issue_otp(other, is_signup=False, lang="en")
        self.assertTrue(verify_otp(other, self.code()))
        # One used does not spend the ones of the rest.
        self.assertTrue(user.login_codes.filter(consumed_at__isnull=True).exists())

    def test_a_new_account_keeps_the_language_it_signed_up_in(self):
        set_level("otp", "signup")
        for header, expected in (("gl-ES,gl;q=0.9,en;q=0.5", "gl"), ("fr", "en")):
            with self.subTest(header=header):
                email = f"{expected}@example.com"
                self.client.post("/api/auth/login/start/", {"email": email}, format="json", HTTP_ACCEPT_LANGUAGE=header)
                self.assertEqual(User.objects.get(email=email).language, expected)


class AuthConfigTest(APITestCase):
    def config(self):
        response = self.client.get("/api/auth/config/")
        self.assertEqual(response.status_code, 200)
        return response.json()

    @override_settings(OIDC_ENABLED=True, OIDC_PROVIDER_NAME="Ana's NAS")
    def test_says_what_the_sign_in_screen_shows(self):
        for sso, pin, password, form, register, name in (
            ("signup", "login", "login", True, False, "Ana's NAS"),
            ("login", "off", "login", True, False, "Ana's NAS"),
            ("login", "off", "off", False, False, "Ana's NAS"),
            ("off", "signup", "off", True, True, None),
            ("off", "signup_access", "login", True, True, None),
        ):
            with self.subTest(sso=sso, pin=pin, password=password):
                set_level("sso", sso)
                set_level("otp", pin)
                set_level("password", password)
                self.assertEqual(self.config(), {"email_form": form, "allow_self_signup": register, "sso_name": name})

    def test_without_an_identity_provider(self):
        self.assertIsNone(self.config()["sso_name"])


class SignupRequestsTest(APITestCase):
    URL = "/api/auth/signup-requests/"

    def setUp(self):
        mail.outbox = []
        self.admin = User.objects.create_user(username="boss", email="boss@example.com", password="pw", is_staff=True)
        self.client.force_authenticate(self.admin)

    def test_lists_only_the_waiting_accounts_oldest_first(self):
        for state in ("active", "unfinished", "deactivated"):
            make_account(state, f"{state}@example.com")
        late = make_account("waiting", "late@example.com")
        early = make_account("waiting", "early@example.com")
        User.objects.filter(pk=early.pk).update(approval_requested_at=now() - timedelta(days=1))
        ExternalIdentity.objects.create(user=late, issuer="https://nas", subject="1", username="late-nas")
        body = self.client.get(self.URL).json()
        self.assertEqual([r["email"] for r in body], ["early@example.com", "late@example.com"])
        self.assertEqual([r["external_username"] for r in body], [None, "late-nas"])
        self.assertEqual(set(body[0]), {"id", "email", "external_username", "requested_at"})

    def test_approve_activates_and_tells_the_person_in_their_language(self):
        user = make_account("waiting")
        User.objects.filter(pk=user.pk).update(language="gl")
        response = self.client.post(f"{self.URL}{user.pk}/approve/")
        self.assertEqual(response.status_code, 204)
        user.refresh_from_db()
        self.assertTrue(user.is_active)
        self.assertIsNone(user.approval_requested_at)
        self.assertEqual(mail.outbox[0].to, [user.email])
        self.assertEqual(mail.outbox[0].subject, "Xa podes usar Nudge")

    def test_decisions_hold_with_the_broker_down(self):
        set_level("otp", "signup")
        waiting, unfinished = make_account("waiting"), make_account("unfinished", "half@example.com")
        with (
            patch("apps.users.accounts.send_account_approved_email.delay", side_effect=OperationalError),
            patch("apps.users.accounts.notify_signup_request.delay", side_effect=OperationalError),
            self.assertLogs("apps.users.accounts", "ERROR"),
        ):
            self.assertEqual(self.client.post(f"{self.URL}{waiting.pk}/approve/").status_code, 204)
            self.assertEqual(accounts.finish_pin_registration(unfinished), "waiting")

    def test_notices_give_up_quickly_with_redis_really_down(self):
        # A process of its own: the test run executes tasks without a broker.
        script = (
            "import django; django.setup()\n"
            "from apps.users import accounts, tasks\n"
            "accounts._notify(tasks.send_account_approved_email, 0)\n"
            "accounts._notify(tasks.notify_signup_request, 0)\n"
        )
        env = {**os.environ, "REDIS_URL": "redis://127.0.0.1:1/0", "DJANGO_SETTINGS_MODULE": "nudge.settings"}
        result = subprocess.run(
            [sys.executable, "-c", script], cwd=settings.BASE_DIR, env=env, capture_output=True, text=True, timeout=15
        )
        self.assertEqual(result.returncode, 0, result.stderr[-2000:])
        self.assertEqual(result.stderr.count("not enqueued"), 2)

    def test_django_admin_shows_the_identity_but_does_not_create_one(self):
        user = make_account("active", method="sso")
        ExternalIdentity.objects.create(user=user, issuer="https://nas", subject="7", username="")
        self.admin.is_superuser = True
        self.admin.save()
        self.client.force_login(self.admin)
        page = self.client.get(f"/admin/users/user/{user.pk}/change/")
        self.assertContains(page, "https://nas")
        other = make_account("active", "other@example.com")
        page = self.client.get(f"/admin/users/user/{other.pk}/change/")
        self.assertContains(page, 'name="external_identity-TOTAL_FORMS" value="0"')
        self.assertEqual(str(user.external_identity), "7")

    def test_reject_deletes_the_request(self):
        user = make_account("waiting")
        self.assertEqual(self.client.post(f"{self.URL}{user.pk}/reject/").status_code, 204)
        self.assertFalse(User.objects.filter(pk=user.pk).exists())

    def test_only_a_waiting_account_can_be_settled(self):
        for state in ("active", "unfinished", "deactivated"):
            user = make_account(state, f"{state}@example.com")
            for action in ("approve", "reject"):
                with self.subTest(state=state, action=action):
                    self.assertEqual(self.client.post(f"{self.URL}{user.pk}/{action}/").status_code, 404)
                    before = user.is_active
                    user.refresh_from_db()  # still there
                    self.assertEqual(user.is_active, before)
        self.assertEqual(mail.outbox, [])

    def test_administrators_only(self):
        user = make_account("waiting")
        calls = [("get", self.URL), ("post", f"{self.URL}{user.pk}/approve/"), ("post", f"{self.URL}{user.pk}/reject/")]
        for who, expected in ((make_account("active", "plain@example.com"), 403), (None, 401)):
            self.client.force_authenticate(who)
            for method, url in calls:
                with self.subTest(expected=expected, url=url):
                    self.assertEqual(getattr(self.client, method)(url).status_code, expected)
        user.refresh_from_db()
        self.assertFalse(user.is_active)

    def test_push_goes_to_active_administrators_only(self):
        User.objects.create_user(username="old", email="old@example.com", is_staff=True, is_active=False)
        make_account("active", "plain@example.com")
        set_level("otp", "signup")
        user = make_account("unfinished")
        with patch("apps.notifications.push.send_push_notification") as push:
            accounts.finish_pin_registration(user)
        push.assert_called_once()
        self.assertEqual(push.call_args.args[0], self.admin)
        self.assertEqual(push.call_args.kwargs["type"], "signup_request")
        self.assertIn(user.email, push.call_args.kwargs["body"])
        self.assertEqual(push.call_args.kwargs["data"], {"path": "/settings/requests"})

    def test_no_push_for_a_request_already_settled(self):
        user = make_account("active")
        with patch("apps.notifications.push.send_push_notification") as push:
            notify_signup_request(user.pk)
        push.assert_not_called()

    def test_a_waiting_account_cannot_be_added_as_a_contact(self):
        user = make_account("waiting")
        response = self.client.post("/api/auth/contacts/", {"email": user.email}, format="json")
        self.assertEqual(response.status_code, 404)

    def test_the_approved_email_has_every_language_and_no_code_box(self):
        for lang in ("en", "es", "gl"):
            with self.subTest(lang=lang):
                user = make_account("active", f"{lang}@example.com")
                User.objects.filter(pk=user.pk).update(language=lang)
                send_account_approved_email(user.pk)
                message = mail.outbox[-1]
                html = message.alternatives[0][0]
                self.assertNotIn("letter-spacing", html)
                self.assertIn(f'lang="{lang}"', html)
