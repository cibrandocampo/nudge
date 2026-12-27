import hashlib
import json
import logging
from datetime import timedelta

from django.db import IntegrityError, transaction
from django.http import JsonResponse
from django.utils import timezone
from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework_simplejwt.exceptions import AuthenticationFailed, TokenError

from .models import IdempotencyRecord

logger = logging.getLogger(__name__)

MUTATION_METHODS = frozenset({"POST", "PATCH", "PUT", "DELETE"})
API_PREFIX = "/api/"
HEADER_NAME = "Idempotency-Key"
MAX_KEY_LENGTH = 64
# A reservation this old belongs to a request that died with its worker (a
# kill, an OOM): far above gunicorn's timeout, so no live request is that old.
# The next request with the key takes it over instead of waiting for the purge.
STALE_RESERVATION = timedelta(minutes=15)


class IdempotencyMiddleware:
    """
    Deduplicates mutations under /api/ based on the Idempotency-Key header.

    Reserve first: the (user, key) row is created as `in_progress` before the
    view runs, so with two concurrent requests the unique constraint lets
    exactly one run the view. The other gets the stored response if the first
    has finished, or 409 + Retry-After while it is still running (the offline
    queue waits and resends the same key). A reused key with a different body
    returns 422. Error responses are not cached: their reservation is deleted,
    so a retry runs the view again. Neither is one that sets a cookie: it opens a
    session, and its body carries the tokens.

    Requests without the header, non-mutations, non-/api/ paths and
    unauthenticated requests pass through untouched.

    The API uses JWT authentication, which runs at the DRF view level (after
    Django middleware). So this middleware authenticates the request itself
    using the same JWT authenticator, instead of relying on request.user.
    """

    def __init__(self, get_response):
        self.get_response = get_response
        self.jwt_authenticator = JWTAuthentication()

    def __call__(self, request):
        if not self._is_candidate(request):
            return self.get_response(request)

        key = request.headers.get(HEADER_NAME)
        if not key:
            logger.warning(
                "Mutation without Idempotency-Key: %s %s",
                request.method,
                request.path,
            )
            return self.get_response(request)

        if len(key) > MAX_KEY_LENGTH:
            return self.get_response(request)

        user = self._resolve_user(request)
        if user is None or not user.is_authenticated:
            return self.get_response(request)

        body_hash = hashlib.sha256(request.body or b"").hexdigest()

        record = self._reserve(user, request, key, body_hash)
        if record is None:
            return self._answer_for_existing(user, key, body_hash)

        # No try/except: Django turns a view's exception into a 500 response
        # before it reaches this layer, and a 500 drops the reservation below.
        response = self.get_response(request)

        if 200 <= response.status_code < 300 and not response.cookies:
            record.status = IdempotencyRecord.COMPLETED
            record.response_status = response.status_code
            record.response_body = self._parse_response_body(response)
            record.save(update_fields=["status", "response_status", "response_body"])
        else:
            record.delete()
        return response

    @classmethod
    def _reserve(cls, user, request, key, body_hash):
        """The new `in_progress` row, or None when another request holds the key."""
        fields = {
            "user": user,
            "key": key,
            "endpoint": request.path[:255],
            "method": request.method,
            "body_hash": body_hash,
            "status": IdempotencyRecord.IN_PROGRESS,
        }
        record = cls._create(fields)
        if record is None and cls._take_over_stale(user, key):
            record = cls._create(fields)
        return record

    @staticmethod
    def _create(fields):
        try:
            with transaction.atomic():
                return IdempotencyRecord.objects.create(**fields)
        except IntegrityError:
            return None

    @staticmethod
    def _take_over_stale(user, key):
        """Drop the key's reservation if it is stale: one conditional query, so
        a reservation that completes meanwhile is left alone."""
        deleted, _ = IdempotencyRecord.objects.filter(
            user=user,
            key=key,
            status=IdempotencyRecord.IN_PROGRESS,
            created_at__lt=timezone.now() - STALE_RESERVATION,
        ).delete()
        return deleted > 0

    @staticmethod
    def _answer_for_existing(user, key, body_hash):
        existing = IdempotencyRecord.objects.filter(user=user, key=key).first()
        if existing is not None and existing.body_hash != body_hash:
            return JsonResponse(
                {"error": "Idempotency-Key reused with a different body"},
                status=422,
            )
        if existing is None or existing.status == IdempotencyRecord.IN_PROGRESS:
            # Still running, or it just failed and dropped its reservation: in
            # both cases a resend with the same key gets a real answer.
            response = JsonResponse({"error": "in_progress"}, status=409)
            response["Retry-After"] = "1"
            return response
        return JsonResponse(
            existing.response_body,
            status=existing.response_status,
            safe=False,
        )

    @staticmethod
    def _is_candidate(request):
        if request.method not in MUTATION_METHODS:
            return False
        if not request.path.startswith(API_PREFIX):
            return False
        return True

    def _resolve_user(self, request):
        """
        Resolve the authenticated user.

        Tries JWT first (production path, matches DRF's authentication class).
        Falls back to request.user which may already be set by Django's
        session middleware or by APIClient.force_login in tests.
        """
        try:
            user_token = self.jwt_authenticator.authenticate(request)
        except AuthenticationFailed, TokenError:
            # A malformed or expired token, or one whose user was deleted or
            # deactivated: let the view reject it with a 401.
            user_token = None
        if user_token is not None:
            user, _ = user_token
            return user

        user = getattr(request, "user", None)
        if user is not None and user.is_authenticated:
            return user
        return None

    @staticmethod
    def _parse_response_body(response):
        content = getattr(response, "content", b"")
        if not content:
            return None
        try:
            return json.loads(content.decode("utf-8"))
        except ValueError, UnicodeDecodeError:
            return None
