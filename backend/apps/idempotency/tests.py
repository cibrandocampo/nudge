from datetime import timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.http import HttpResponse
from django.test import SimpleTestCase, TestCase, TransactionTestCase
from django.utils import timezone
from rest_framework.test import APITestCase
from rest_framework_simplejwt.tokens import RefreshToken

from apps.routines.models import Routine

from .middleware import IdempotencyMiddleware
from .models import IdempotencyRecord
from .tasks import cleanup_idempotency_records

User = get_user_model()


def auth_headers(user):
    """Build a real JWT Authorization header — required because the
    idempotency middleware authenticates requests itself, not via
    APIClient.force_authenticate (which only sets the user at DRF view level)."""
    token = RefreshToken.for_user(user).access_token
    return {"HTTP_AUTHORIZATION": f"Bearer {token}"}


class MiddlewareTest(APITestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="alice", password="pw", email="alice@example.com")
        self.other = User.objects.create_user(username="bob", password="pw", email="bob@example.com")
        self.auth = auth_headers(self.user)

    # ── No header ────────────────────────────────────────────────────────────
    def test_no_header_passes_through(self):
        response = self.client.post(
            "/api/routines/",
            {"name": "R1", "interval_hours": 24, "is_active": True},
            **self.auth,
        )
        self.assertEqual(response.status_code, 201)
        self.assertEqual(IdempotencyRecord.objects.count(), 0)

    # ── An answer that opens a session ───────────────────────────────────────
    def test_an_answer_that_opens_a_session_is_not_stored(self):
        # A browser with a Django Admin session: the middleware knows the user.
        User.objects.filter(pk=self.user.pk).update(auth_method="password")
        self.client.force_login(self.user)
        response = self.client.post(
            "/api/auth/login/verify/",
            {"email": "alice@example.com", "password": "pw"},
            format="json",
            HTTP_IDEMPOTENCY_KEY="sign-in",
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertIn("nudge_refresh", response.cookies)
        self.assertFalse(IdempotencyRecord.objects.exists())

    # ── First request + replay (same body) ───────────────────────────────────
    def test_first_request_creates_record_and_replay_returns_cached(self):
        payload = {"name": "Replay", "interval_hours": 12, "is_active": True}
        headers = {**self.auth, "HTTP_IDEMPOTENCY_KEY": "abc-123"}

        first = self.client.post("/api/routines/", payload, **headers)
        self.assertEqual(first.status_code, 201)
        first_body = first.json()
        routine_id = first_body["id"]

        self.assertEqual(IdempotencyRecord.objects.count(), 1)
        record = IdempotencyRecord.objects.get()
        self.assertEqual(record.key, "abc-123")
        self.assertEqual(record.user, self.user)
        self.assertEqual(record.method, "POST")
        self.assertEqual(record.endpoint, "/api/routines/")
        self.assertEqual(record.response_status, 201)

        # Replay with the same key + body
        second = self.client.post("/api/routines/", payload, **headers)
        self.assertEqual(second.status_code, 201)
        self.assertEqual(second.json(), first_body)

        # No second routine was created
        self.assertEqual(Routine.objects.filter(user=self.user).count(), 1)
        self.assertEqual(Routine.objects.filter(pk=routine_id).count(), 1)

    # ── Replay with different body → 422 ─────────────────────────────────────
    def test_replay_with_different_body_returns_422(self):
        headers = {**self.auth, "HTTP_IDEMPOTENCY_KEY": "reuse-key"}
        self.client.post(
            "/api/routines/",
            {"name": "First", "interval_hours": 24, "is_active": True},
            **headers,
        )
        response = self.client.post(
            "/api/routines/",
            {"name": "Different", "interval_hours": 48, "is_active": True},
            **headers,
        )
        self.assertEqual(response.status_code, 422)
        self.assertIn("error", response.json())

    # ── Unauthenticated request ──────────────────────────────────────────────
    def test_unauthenticated_passes_through(self):
        # No auth header → JWT auth fails → middleware bypasses, view returns 401
        response = self.client.post(
            "/api/routines/",
            {"name": "R", "interval_hours": 24},
            HTTP_IDEMPOTENCY_KEY="xyz",
        )
        self.assertEqual(response.status_code, 401)
        self.assertEqual(IdempotencyRecord.objects.count(), 0)

    # ── Valid token for a user that no longer exists ─────────────────────────
    def test_token_of_deleted_user_returns_401(self):
        # A reseed (or an account deletion) leaves a signed, unexpired token
        # behind. It used to escape the middleware as a 500, which the client
        # shows as a generic error instead of sending the user to log in.
        headers = {**auth_headers(self.other), "HTTP_IDEMPOTENCY_KEY": "gone-key"}
        self.other.delete()
        response = self.client.post("/api/routines/", {"name": "R", "interval_hours": 24}, **headers)
        self.assertEqual(response.status_code, 401)
        self.assertEqual(IdempotencyRecord.objects.count(), 0)

    def test_token_of_inactive_user_returns_401(self):
        headers = {**auth_headers(self.other), "HTTP_IDEMPOTENCY_KEY": "inactive-key"}
        self.other.is_active = False
        self.other.save()
        response = self.client.post("/api/routines/", {"name": "R", "interval_hours": 24}, **headers)
        self.assertEqual(response.status_code, 401)
        self.assertEqual(IdempotencyRecord.objects.count(), 0)

    # ── GET not processed ────────────────────────────────────────────────────
    def test_get_is_not_processed(self):
        response = self.client.get(
            "/api/routines/",
            HTTP_IDEMPOTENCY_KEY="should-ignore",
            **self.auth,
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(IdempotencyRecord.objects.count(), 0)

    # ── Non-/api path not processed ──────────────────────────────────────────
    def test_non_api_path_is_not_a_candidate(self):
        # Unit-test the candidate check directly to avoid pulling in admin
        # template rendering (which needs staticfiles collected).
        from django.test import RequestFactory

        from .middleware import IdempotencyMiddleware

        factory = RequestFactory()
        request = factory.post("/admin/login/", {"x": "y"})
        self.assertFalse(IdempotencyMiddleware._is_candidate(request))

        api_request = factory.post("/api/routines/", {})
        self.assertTrue(IdempotencyMiddleware._is_candidate(api_request))

    # ── 5xx response not cached ──────────────────────────────────────────────
    def test_server_error_not_cached(self):
        # Patch the viewset to raise, forcing a 500.
        from rest_framework.viewsets import ModelViewSet

        # `assertLogs` captures Django's `django.request` ERROR emitted for
        # the unhandled exception so it doesn't spam CI output, while
        # simultaneously verifying that Django IS logging the 500 (the
        # production behaviour we rely on).
        with patch.object(ModelViewSet, "create", side_effect=RuntimeError("boom")):
            headers = {**self.auth, "HTTP_IDEMPOTENCY_KEY": "fails"}
            with self.assertLogs("django.request", level="ERROR"):
                with self.assertRaises(RuntimeError):
                    self.client.post(
                        "/api/routines/",
                        {"name": "R", "interval_hours": 24, "is_active": True},
                        **headers,
                    )
        self.assertEqual(IdempotencyRecord.objects.count(), 0)

    # ── 4xx response is NOT cached ───────────────────────────────────────────
    def test_client_error_is_not_cached(self):
        # Invalid payload → 400. Error responses are not cached so the client
        # can retry after fixing the problem (e.g. re-authenticating on 401,
        # restocking on 422 insufficient-stock, etc.).
        headers = {**self.auth, "HTTP_IDEMPOTENCY_KEY": "bad-payload"}
        first = self.client.post("/api/routines/", {}, **headers)
        self.assertEqual(first.status_code, 400)
        self.assertEqual(IdempotencyRecord.objects.count(), 0)

        # Second attempt also hits the view (no cached record).
        second = self.client.post("/api/routines/", {}, **headers)
        self.assertEqual(second.status_code, 400)
        self.assertEqual(IdempotencyRecord.objects.count(), 0)

    # ── Same key for two different users is independent ──────────────────────
    def test_same_key_different_users_is_independent(self):
        headers_a = {**self.auth, "HTTP_IDEMPOTENCY_KEY": "shared-uuid"}
        headers_b = {**auth_headers(self.other), "HTTP_IDEMPOTENCY_KEY": "shared-uuid"}
        payload = {"name": "R", "interval_hours": 24, "is_active": True}

        r1 = self.client.post("/api/routines/", payload, **headers_a)
        r2 = self.client.post("/api/routines/", payload, **headers_b)
        self.assertEqual(r1.status_code, 201)
        self.assertEqual(r2.status_code, 201)
        self.assertEqual(IdempotencyRecord.objects.count(), 2)
        self.assertNotEqual(r1.json()["id"], r2.json()["id"])

    # ── Oversized key is ignored ─────────────────────────────────────────────
    def test_oversized_key_is_ignored(self):
        headers = {**self.auth, "HTTP_IDEMPOTENCY_KEY": "x" * 100}
        response = self.client.post(
            "/api/routines/",
            {"name": "R", "interval_hours": 24, "is_active": True},
            **headers,
        )
        self.assertEqual(response.status_code, 201)
        self.assertEqual(IdempotencyRecord.objects.count(), 0)


class CleanupTaskTest(TestCase):
    def test_cleanup_deletes_old_and_preserves_recent(self):
        user = User.objects.create_user(username="alice", password="pw", email="alice@example.com")

        fresh = IdempotencyRecord.objects.create(
            user=user,
            key="fresh",
            endpoint="/api/x/",
            method="POST",
            body_hash="h1",
            response_status=201,
            response_body={},
        )
        stale = IdempotencyRecord.objects.create(
            user=user,
            key="stale",
            endpoint="/api/x/",
            method="POST",
            body_hash="h2",
            response_status=201,
            response_body={},
        )
        IdempotencyRecord.objects.filter(pk=stale.pk).update(created_at=timezone.now() - timedelta(days=8))

        deleted = cleanup_idempotency_records()

        self.assertEqual(deleted, 1)
        self.assertTrue(IdempotencyRecord.objects.filter(pk=fresh.pk).exists())
        self.assertFalse(IdempotencyRecord.objects.filter(pk=stale.pk).exists())


class IdempotencyRecordStrTest(TestCase):
    def test_str_truncates_key_and_shows_user_and_endpoint(self):
        user = User.objects.create_user(username="alice", password="pw", email="alice@example.com")
        record = IdempotencyRecord.objects.create(
            user=user,
            key="abcdefghijklmnop",  # 16 chars; first 8 shown
            endpoint="/api/routines/",
            method="POST",
            body_hash="h",
            response_status=201,
            response_body={},
        )
        self.assertEqual(str(record), "alice POST /api/routines/ [abcdefgh…]")


class IdempotencyRecordAdminTest(TestCase):
    def setUp(self):
        from django.contrib.admin.sites import AdminSite

        from .admin import IdempotencyRecordAdmin

        self.admin = IdempotencyRecordAdmin(IdempotencyRecord, AdminSite())

    def test_add_permission_is_denied(self):
        # Admins cannot create idempotency records manually — they are
        # written by the middleware only.
        self.assertFalse(self.admin.has_add_permission(request=None))

    def test_change_permission_is_denied(self):
        # Records are immutable snapshots of a past response.
        self.assertFalse(self.admin.has_change_permission(request=None))
        self.assertFalse(self.admin.has_change_permission(request=None, obj=object()))


class ReserveFirstTest(APITestCase):
    """C2: the reservation is written before the view runs (T065)."""

    payload = {"name": "R", "interval_hours": 24, "is_active": True}

    def setUp(self):
        self.user = User.objects.create_user(username="alice", password="pw", email="alice@example.com")
        self.headers = {**auth_headers(self.user), "HTTP_IDEMPOTENCY_KEY": "k-1"}

    def _hash(self, body):
        import hashlib
        import json

        # The test client sends compact JSON, as DRF renders it.
        return hashlib.sha256(json.dumps(body, separators=(",", ":")).encode()).hexdigest()

    def _reservation(self, *, age=timedelta(0), body=None):
        record = IdempotencyRecord.objects.create(
            user=self.user,
            key="k-1",
            endpoint="/api/routines/",
            method="POST",
            body_hash=self._hash(body if body is not None else self.payload),
            status=IdempotencyRecord.IN_PROGRESS,
        )
        IdempotencyRecord.objects.filter(pk=record.pk).update(created_at=timezone.now() - age)
        return record

    def _post(self, body=None):
        return self.client.post("/api/routines/", body or self.payload, format="json", **self.headers)

    def test_a_running_request_answers_409_with_retry_after_and_does_not_run_the_view(self):
        self._reservation()
        response = self._post()
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response["Retry-After"], "1")
        self.assertEqual(response.json(), {"error": "in_progress"})
        self.assertEqual(Routine.objects.filter(user=self.user).count(), 0)

    def test_a_different_body_on_a_running_key_answers_422(self):
        self._reservation(body={"name": "Other"})
        self.assertEqual(self._post().status_code, 422)

    def test_a_stale_reservation_is_taken_over(self):
        self._reservation(age=timedelta(minutes=16))
        response = self._post()
        self.assertEqual(response.status_code, 201)
        self.assertEqual(Routine.objects.filter(user=self.user).count(), 1)
        record = IdempotencyRecord.objects.get(user=self.user, key="k-1")
        self.assertEqual(record.status, IdempotencyRecord.COMPLETED)
        self.assertEqual(record.response_status, 201)

    def test_a_recent_reservation_is_not_taken_over(self):
        self._reservation(age=timedelta(minutes=14))
        self.assertEqual(self._post().status_code, 409)
        self.assertEqual(Routine.objects.filter(user=self.user).count(), 0)

    def test_a_completed_run_stores_the_response_and_replays_it(self):
        first = self._post()
        record = IdempotencyRecord.objects.get(user=self.user, key="k-1")
        self.assertEqual(record.status, IdempotencyRecord.COMPLETED)
        self.assertEqual(record.response_body, first.json())

        replay = self._post()
        self.assertEqual(replay.status_code, 201)
        self.assertEqual(replay.json(), first.json())
        self.assertEqual(Routine.objects.filter(user=self.user).count(), 1)

    def test_a_key_whose_holder_just_failed_answers_409_so_the_client_resends(self):
        # The holder deleted its reservation between our failed create and our
        # read: there is nothing to replay yet, and a resend will run the view.
        from .middleware import IdempotencyMiddleware

        response = IdempotencyMiddleware._answer_for_existing(self.user, "gone", "h")
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response["Retry-After"], "1")


class ConcurrentRequestsTest(TransactionTestCase):
    """Two concurrent requests with one key run the view once (C2, T065)."""

    def test_two_concurrent_requests_run_the_view_once(self):
        import threading

        from django.db import connection
        from rest_framework.test import APIClient
        from rest_framework.viewsets import ModelViewSet

        user = User.objects.create_user(username="alice", password="pw", email="alice@example.com")
        headers = {**auth_headers(user), "HTTP_IDEMPOTENCY_KEY": "race"}
        payload = {"name": "Race", "interval_hours": 24, "is_active": True}
        inside_view = threading.Event()
        release_view = threading.Event()
        runs = []
        original_create = ModelViewSet.create

        def slow_create(self, request, *args, **kwargs):
            runs.append(1)
            inside_view.set()
            release_view.wait(timeout=10)
            return original_create(self, request, *args, **kwargs)

        results = {}

        def send(name):
            try:
                results[name] = APIClient().post("/api/routines/", payload, format="json", **headers)
            finally:
                connection.close()

        with patch.object(ModelViewSet, "create", slow_create):
            first = threading.Thread(target=send, args=("first",))
            first.start()
            self.assertTrue(inside_view.wait(timeout=10), "the first request never reached the view")

            # The first request holds the key inside its view: the second
            # one must not run the view, and is told to come back.
            second = threading.Thread(target=send, args=("second",))
            second.start()
            second.join(timeout=10)
            release_view.set()
            first.join(timeout=10)

        self.assertEqual(len(runs), 1)
        self.assertEqual(results["first"].status_code, 201)
        self.assertEqual(results["second"].status_code, 409)
        self.assertEqual(Routine.objects.filter(user=user).count(), 1)

        # A resend after the first finished gets the stored answer.
        replay = APIClient().post("/api/routines/", payload, format="json", **headers)
        self.assertEqual(replay.status_code, 201)
        self.assertEqual(replay.json(), results["first"].json())
        self.assertEqual(len(runs), 1)


class ParseResponseBodyTest(SimpleTestCase):
    """What is stored to replay a response: its JSON, or nothing when the body is not JSON."""

    def parse(self, content):
        return IdempotencyMiddleware._parse_response_body(HttpResponse(content))

    def test_a_json_body_is_parsed(self):
        self.assertEqual(self.parse(b'{"id": 1}'), {"id": 1})

    def test_an_empty_body_is_none(self):
        self.assertIsNone(self.parse(b""))

    def test_a_body_that_is_not_json_is_none(self):
        self.assertIsNone(self.parse(b"<html>Server Error</html>"))

    def test_a_body_that_is_not_utf8_is_none(self):
        self.assertIsNone(self.parse(b"\xff\xfe{}"))
