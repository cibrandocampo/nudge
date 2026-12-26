"""What administrators do from Settings: the access table and the accounts."""

import threading
from unittest.mock import patch

from django.core import mail
from django.db import connection
from django.test import TransactionTestCase, override_settings
from rest_framework.test import APITestCase
from rest_framework_simplejwt.tokens import RefreshToken

from . import accounts
from .models import ExternalIdentity, SignInMethod, User
from .services import issue_otp
from .tests_accounts import make_account, set_level

USERS = "/api/auth/users/"
ACCESS = "/api/auth/access/"


def make_admin(email="boss@example.com", method="password"):
    user = make_account("active", email, method)
    User.objects.filter(pk=user.pk).update(is_staff=True, is_superuser=True)
    user.refresh_from_db()
    return user


@override_settings(NUDGE_SITE_URL="https://nudge.example.com")
class AdministratorTestCase(APITestCase):
    def setUp(self):
        mail.outbox = []
        self.admin = make_admin()
        self.client.force_authenticate(self.admin)

    def patch(self, user, **changes):
        response = self.client.patch(f"{USERS}{user.pk}/", changes, format="json")
        user.refresh_from_db()
        return response

    def assert_refused(self, response, code):
        self.assertEqual((response.status_code, response.json().get("code")), (409, code), response.content)


class AdministratorsOnlyTest(AdministratorTestCase):
    def test_nobody_else(self):
        user = make_account("waiting")
        calls = [
            ("get", ACCESS),
            ("patch", ACCESS),
            ("get", USERS),
            ("post", USERS),
            ("patch", f"{USERS}{user.pk}/"),
            ("delete", f"{USERS}{user.pk}/"),
            ("post", f"{USERS}{user.pk}/approve/"),
            ("post", f"{USERS}{user.pk}/reject/"),
            ("post", f"{USERS}{user.pk}/send-link/"),
        ]
        for who, expected in ((make_account("active", "plain@example.com"), 403), (None, 401)):
            self.client.force_authenticate(who)
            for method, url in calls:
                with self.subTest(expected=expected, method=method, url=url):
                    self.assertEqual(getattr(self.client, method)(url).status_code, expected)
        user.refresh_from_db()
        self.assertEqual(user.state, "waiting")


class AccessTest(AdministratorTestCase):
    def test_reads_and_changes_the_levels(self):
        expected = {"levels": {"sso": "off", "otp": "login", "password": "login"}, "sso_configured": False}
        self.assertEqual(self.client.get(ACCESS).json(), expected)
        expected["levels"]["otp"] = "signup"
        self.assertEqual(self.client.patch(ACCESS, {"otp": "signup"}, format="json").json(), expected)
        self.assertEqual(accounts.sign_in_levels()["otp"], "signup")

    def test_what_the_table_does_not_take(self):
        for body in ({"password": "signup"}, {"password": "signup_access"}, {"otp": "all"}, {"sso": "login"}):
            with self.subTest(body=body):
                self.assertEqual(self.client.patch(ACCESS, body, format="json").status_code, 400)
        self.assertFalse(SignInMethod.objects.exists())

    @override_settings(OIDC_ENABLED=True)
    def test_sso_with_its_connection_data(self):
        body = self.client.patch(ACCESS, {"sso": "signup_access"}, format="json").json()
        self.assertEqual((body["levels"]["sso"], body["sso_configured"]), ("signup_access", True))

    def test_keeps_a_method_of_an_administrator_on(self):
        self.assert_refused(
            self.client.patch(ACCESS, {"otp": "signup", "password": "off"}, format="json"), "last_admin"
        )
        self.assertFalse(SignInMethod.objects.exists())  # none of the two
        make_admin("other@example.com", "otp")
        self.assertEqual(self.client.patch(ACCESS, {"password": "off"}, format="json").status_code, 200)
        self.assert_refused(self.client.patch(ACCESS, {"otp": "off"}, format="json"), "last_admin")


class AccountListTest(AdministratorTestCase):
    def test_every_account_with_its_state(self):
        for state in ("unfinished", "waiting", "deactivated"):
            make_account(state, f"{state}@example.com")
        nas = make_account("active", "nas@example.com", "sso")
        ExternalIdentity.objects.create(user=nas, issuer="https://nas", subject="1", username="nas-name")
        body = {row["email"]: row for row in self.client.get(USERS).json()}
        self.assertEqual(
            {email: row["state"] for email, row in body.items()},
            {
                "boss@example.com": "active",
                "unfinished@example.com": "unfinished",
                "waiting@example.com": "waiting",
                "deactivated@example.com": "deactivated",
                "nas@example.com": "active",
            },
        )
        self.assertEqual(
            body["nas@example.com"],
            {
                "id": nas.pk,
                "first_name": "",
                "last_name": "",
                "email": "nas@example.com",
                "method": "sso",
                "is_admin": False,
                "state": "active",
                "requested_at": None,
                "external_username": "nas-name",
                "last_login": None,
            },
        )
        self.assertTrue(body["boss@example.com"]["is_admin"])
        self.assertIsNone(body["boss@example.com"]["external_username"])
        self.assertIsNotNone(body["waiting@example.com"]["requested_at"])

    def test_signing_in_is_dated(self):
        self.client.force_authenticate(None)
        self.client.post("/api/auth/login/verify/", {"email": "boss@example.com", "password": "pw"}, format="json")
        self.admin.refresh_from_db()
        self.assertIsNotNone(self.admin.last_login)

    def test_more_accounts_are_not_more_queries(self):
        for n in range(5):
            user = make_account("active", f"n{n}@example.com", "sso")
            ExternalIdentity.objects.create(user=user, issuer="https://nas", subject=str(n))
            make_account("waiting", f"w{n}@example.com")
        with self.assertNumQueries(1):
            self.client.get(USERS)


class NewAccountTest(AdministratorTestCase):
    def create(self, **data):
        return self.client.post(USERS, {"email": "Ana@Example.com", "method": "otp", **data}, format="json")

    def test_with_a_pin_it_works_at_once(self):
        User.objects.filter(pk=self.admin.pk).update(language="gl")
        self.admin.refresh_from_db()
        response = self.create(first_name=" Ana ", last_name="Rey")
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual((response.json()["state"], response.json()["email"]), ("active", "ana@example.com"))
        user = User.objects.get(email="ana@example.com")
        self.assertEqual((user.first_name, user.language, user.is_staff), ("Ana", "gl", False))

    def test_with_a_password_it_is_unfinished(self):
        self.assertEqual(self.create(method="password", is_active=True).json()["state"], "unfinished")
        self.assertFalse(User.objects.get(email="ana@example.com").has_usable_password())

    def test_an_administrator(self):
        self.assertTrue(self.create(is_admin=True).json()["is_admin"])
        user = User.objects.get(email="ana@example.com")
        self.assertTrue(user.is_staff and user.is_superuser)

    def test_refusals(self):
        make_account("deactivated", "ana@example.com")
        self.assert_refused(self.create(), "email_taken")
        self.assert_refused(self.create(method="sso"), "method_fixed")
        set_level("otp", "off")
        self.assert_refused(self.create(email="new@example.com"), "method_off")
        self.assertEqual(self.create(email="nothing").status_code, 400)
        self.assertEqual(self.client.post(USERS, {"email": "x@example.com"}, format="json").status_code, 400)
        self.assertEqual(User.objects.count(), 2)

    def test_it_replaces_a_registration_nobody_proved(self):
        before = make_account("unfinished", "ana@example.com")
        self.assertEqual(self.create().json()["state"], "active")
        self.assertNotEqual(User.objects.get(email="ana@example.com").pk, before.pk)


class ChangeAccountTest(AdministratorTestCase):
    def setUp(self):
        super().setUp()
        self.user = make_account("active", "ana@example.com", "password")

    def test_name_and_email(self):
        response = self.patch(self.user, first_name="Ana", email="Ana.Rey@example.com")
        self.assertEqual(response.json()["email"], "ana.rey@example.com")
        self.assertEqual((self.user.first_name, self.user.email), ("Ana", "ana.rey@example.com"))
        self.assertTrue(self.user.check_password("pw"))

    def test_an_email_already_taken_changes_nothing(self):
        response = self.patch(self.user, first_name="Ana", email="BOSS@example.com")
        self.assert_refused(response, "email_taken")
        self.assertEqual(self.user.first_name, "")

    def test_an_email_taken_while_saving(self):
        save = User.save

        def after_another(user, **kwargs):
            User.objects.filter(pk=self.admin.pk).update(email=user.email)
            save(user, **kwargs)

        with patch.object(User, "save", after_another):
            self.assert_refused(self.patch(self.user, email="new@example.com"), "email_taken")
        self.assertEqual(User.objects.get(pk=self.admin.pk).email, "boss@example.com")  # all undone

    def test_an_email_somebody_began_to_register_is_free(self):
        make_account("unfinished", "new@example.com")
        self.assertEqual(self.patch(self.user, email="new@example.com").status_code, 200)
        self.assertEqual(User.objects.filter(email="new@example.com").count(), 1)

    def test_codes_sent_to_the_previous_email_stop_working(self):
        user = make_account("active", "pin@example.com")
        issue_otp(user, is_signup=False, lang="en")
        self.patch(user, email="pin2@example.com")
        self.assertFalse(user.login_codes.exists())

    def test_to_pin_erases_the_password(self):
        self.assertEqual(self.patch(self.user, method="otp").json()["state"], "active")
        self.assertFalse(self.user.has_usable_password())

    def test_to_password_closes_it_until_there_is_one(self):
        user = make_account("active", "pin@example.com")
        self.assertEqual(self.patch(user, method="password").json()["state"], "unfinished")
        self.assertFalse(user.has_usable_password())
        self.assertEqual(self.patch(user, method="otp").json()["state"], "active")  # and back

    def test_the_same_method_again_keeps_the_password(self):
        self.patch(self.user, method="password")
        self.assertTrue(self.user.check_password("pw"))

    def test_changing_the_method_does_not_open_a_closed_account(self):
        for state in ("waiting", "deactivated"):
            with self.subTest(state=state):
                user = make_account(state, f"{state}@example.com")
                self.assertEqual(self.patch(user, method="password").json()["state"], state)
                self.assertEqual(self.patch(user, is_active=True).json()["state"], "unfinished")

    def test_methods_it_cannot_change_to(self):
        nas = make_account("active", "nas@example.com", "sso")
        self.assert_refused(self.patch(self.user, method="sso"), "method_fixed")
        self.assert_refused(self.patch(nas, method="otp"), "method_fixed")
        set_level("otp", "off")
        self.assert_refused(self.patch(self.user, method="otp"), "method_off")
        self.assertTrue(self.user.check_password("pw"))

    def test_administrator_sets_both_flags(self):
        self.patch(self.user, is_admin=True)
        self.assertTrue(self.user.is_staff and self.user.is_superuser)
        self.patch(self.user, is_admin=False)
        self.assertFalse(self.user.is_staff or self.user.is_superuser)

    def test_a_deactivated_account_loses_its_session(self):
        refresh = RefreshToken.for_user(self.user)
        self.assertEqual(self.patch(self.user, is_active=False).json()["state"], "deactivated")
        self.client.force_authenticate(None)
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {refresh.access_token}")
        self.assertEqual(self.client.get("/api/auth/me/").status_code, 401)
        self.client.credentials()
        response = self.client.post("/api/auth/refresh/", {"refresh": str(refresh)}, format="json")
        self.assertEqual(response.status_code, 401)

    def test_saving_preferences_meanwhile_does_not_open_it_again(self):
        stale = User.objects.get(pk=self.user.pk)
        self.patch(self.user, is_active=False)
        self.client.force_authenticate(stale)
        response = self.client.patch("/api/auth/me/", {"theme": "dark"}, format="json")
        self.assertEqual(response.status_code, 200)
        self.user.refresh_from_db()
        self.assertEqual((self.user.theme, self.user.is_active), ("dark", False))

    def test_activating_again(self):
        self.patch(self.user, is_active=False)
        self.assertEqual(self.patch(self.user, is_active=True).json()["state"], "active")
        self.assertTrue(self.user.check_password("pw"))

    def test_activating_a_waiting_account_is_approving_it(self):
        user = make_account("waiting")
        self.assertEqual(self.patch(user, is_active=True).json()["state"], "active")
        self.assertEqual(mail.outbox[0].to, [user.email])

    def test_deactivating_closes_an_account_in_any_state(self):
        for state, method in (("unfinished", "password"), ("unfinished", "otp"), ("waiting", "otp"), ("active", "otp")):
            with self.subTest(state=state, method=method):
                user = make_account(state, f"{state}-{method}@example.com", method)
                self.assertEqual(self.patch(user, is_active=False).json()["state"], "deactivated")
                self.assertEqual(User.objects.get(pk=user.pk).state, "deactivated")

    def test_deactivating_while_changing_the_method_closes_it(self):
        user = make_account("active", "pin@example.com")
        response = self.patch(user, method="password", is_active=False)
        self.assertEqual((response.json()["state"], mail.outbox), ("deactivated", []))

    def test_activating_again_does_not_bring_sessions_back(self):
        self.client.force_authenticate(None)
        login = {"email": self.user.email, "password": "pw"}
        for rotated in (False, True):
            with self.subTest(rotated=rotated):
                self.assertEqual(self.client.post("/api/auth/login/verify/", login, format="json").status_code, 200)
                if rotated:
                    self.assertEqual(self.client.post("/api/auth/refresh/").status_code, 200)
                accounts.change_account(self.user.pk, {"is_active": False})
                accounts.change_account(self.user.pk, {"is_active": True})
                self.assertEqual(self.client.post("/api/auth/refresh/").status_code, 401)

    def test_an_email_stored_with_capitals_is_taken(self):
        User.objects.filter(pk=self.admin.pk).update(email="Boss@example.com")
        self.assert_refused(self.patch(self.user, email="boss@example.com"), "email_taken")

    def test_approving_one_moved_to_a_password_does_not_say_it_can_enter(self):
        user = make_account("waiting")
        self.patch(user, method="password")
        response = self.client.post(f"{USERS}{user.pk}/approve/")
        self.assertEqual((response.status_code, response.json()["state"]), (200, "unfinished"))
        self.assertIs(response.json()["link_sent"], True)
        self.assertNotIn("Nudge now", "".join(m.subject for m in mail.outbox))

    def test_approve(self):
        user = make_account("waiting")
        response = self.client.post(f"{USERS}{user.pk}/approve/")
        self.assertEqual((response.status_code, response.json()["state"]), (200, "active"))
        self.assertEqual(self.client.post(f"{USERS}{user.pk}/approve/").status_code, 404)

    def test_delete(self):
        for state in ("active", "waiting", "unfinished", "deactivated"):
            user = make_account(state, f"{state}@example.com")
            with self.subTest(state=state):
                self.assertEqual(self.client.delete(f"{USERS}{user.pk}/").status_code, 204)
                self.assertFalse(User.objects.filter(pk=user.pk).exists())

    def test_an_account_that_does_not_exist(self):
        self.assertEqual(self.client.patch(f"{USERS}0/", {}, format="json").status_code, 404)
        self.assertEqual(self.client.delete(f"{USERS}0/").status_code, 404)


class LastAdministratorTest(AdministratorTestCase):
    def lose(self, change):
        if change is None:
            return self.client.delete(f"{USERS}{self.admin.pk}/")
        return self.client.patch(f"{USERS}{self.admin.pk}/", change, format="json")

    def test_the_last_one_stays(self):
        for change in ({"is_active": False}, {"is_admin": False}, None):
            with self.subTest(change=change):
                self.assert_refused(self.lose(change), "last_admin")
                self.admin.refresh_from_db()
                self.assertTrue(self.admin.is_active and self.admin.is_staff)
        User.objects.filter(pk=self.admin.pk).update(auth_method="otp")
        self.assert_refused(self.lose({"method": "password"}), "last_admin")  # no password yet

    def test_with_another_one_it_may_go(self):
        make_admin("other@example.com")
        for change in ({"is_admin": False}, {"is_active": False}, None):
            with self.subTest(change=change):
                self.assertIn(self.lose(change).status_code, (200, 204))

    def test_another_one_who_cannot_sign_in_does_not_count(self):
        other = make_admin("other@example.com")
        unusable = (
            {"is_active": False},
            {"auth_method": "otp"},  # turned off below
            {"auth_method": "sso"},  # no provider
            {"password": "!"},
        )
        set_level("otp", "off")
        before = User.objects.filter(pk=other.pk).values("is_active", "auth_method", "password").get()
        for fields in unusable:
            with self.subTest(fields=fields):
                User.objects.filter(pk=other.pk).update(**{**before, **fields})
                self.assert_refused(self.lose(None), "last_admin")
        with override_settings(OIDC_ENABLED=True), self.subTest("sso without identity"):
            User.objects.filter(pk=other.pk).update(**{**before, "auth_method": "sso"})
            self.assert_refused(self.lose(None), "last_admin")

    def test_nothing_is_refused_if_there_was_none_before(self):
        User.objects.filter(is_staff=True).update(is_active=False)
        user = make_account("active", "plain@example.com")
        self.assertEqual(self.patch(user, is_active=False).status_code, 200)

    def test_what_does_not_touch_it_is_free(self):
        self.assertEqual(self.lose({"first_name": "Ana"}).status_code, 200)
        self.assertEqual(self.lose({"method": "otp"}).status_code, 200)


class SimultaneousRemovalTest(TransactionTestCase):
    def test_two_administrators_removing_each_other_leave_one(self):
        first, second = make_admin(), make_admin("other@example.com")
        outcome = []

        def remove_the_other():
            try:
                accounts.delete_account(second.pk)
                outcome.append("deleted")
            except accounts.LastAdministrator:
                outcome.append("refused")
            finally:
                connection.close()

        other = threading.Thread(target=remove_the_other)
        with accounts._keeping_an_administrator():
            User.objects.filter(pk=first.pk).delete()
            other.start()
            other.join(0.7)  # time to reach the lock and wait
            self.assertEqual(outcome, [])
        other.join(10)
        self.assertEqual(outcome, ["refused"])
        self.assertEqual(User.objects.get().pk, second.pk)
