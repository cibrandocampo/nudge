---
name: api-design
description: REST conventions of Nudge's API — routes under /api, DRF viewsets, pagination, typed error bodies, idempotency and preconditions for offline writes, auth. Use when adding or reviewing endpoints.
---

# API Design

## Routes

- Everything under `/api/` (`backend/nudge/urls.py`): `api/auth/` (`apps/users/urls.py`), `api/push/`
  (`apps/notifications/urls.py`), and the routines app at the root of `api/`
  (`apps/routines/urls.py`).
- Resources are DRF `ModelViewSet`s registered on a `DefaultRouter`: plural or collective nouns,
  lowercase with hyphens (`routines`, `stock`, `stock-groups`, `stock-consumptions`, `entries`).
  Nested resources use a second router under their parent (`stock/<stock_pk>/lots/`).
- **Trailing slash on every route** (DRF's and Django's default): `/api/routines/`,
  `/api/auth/login/start/`.
- Actions that are not CRUD are viewset `@action`s or function views on a sub-path
  (`routines/<id>/log/`, `auth/change-password/`, `dashboard/`).
- `GET stock/lookup/?category=medical|other&gtin=&cn=` (`StockViewSet.lookup`, `apps/routines/lookup.py`):
  what the creation flow proposes for a product before its stock exists, from CIMA (medical) and
  Open Food Facts (other, or a code CIMA does not know). 400 for invalid input with no outbound call;
  otherwise always 200 with `found` and `unavailable` (an upstream off or down is not an error).
- `api/internal/seed/` exists only when `seed_allowed()` (`apps/core/urls.py`): never in production.

## Methods and statuses

| | |
|---|---|
| `GET` list/detail → 200 | `POST` create → 201 (with the resource) |
| `PATCH` partial update → 200 (with the resource) | `DELETE` → 204 |
| action endpoints → 200 with a body, or 204 | |

| Status | Meaning in Nudge |
|---|---|
| 400 | serializer validation (`{"field": ["message"]}`), `lot_selections` shape errors |
| 401 | missing or expired access token: the client refreshes once and retries |
| 403 | authenticated but not allowed (not the owner, not shared) |
| 404 | not found **or not visible to this user** (querysets are filtered by owner/shared) |
| 409 | a request with the same `Idempotency-Key` is still running: `{"error": "in_progress"}` + `Retry-After: 1` (the offline queue resends the same key); a domain conflict with a `code` and no `Retry-After` (`official_name_unavailable`; `routine_consumption`: editing or deleting a routine's consumption, undone only from the routine) is final |
| 412 | precondition failed: the resource changed since the client read it (`If-Unmodified-Since`) |
| 422 | well-formed but refused by the domain: `insufficient_stock`, `lot_unavailable`, `lot_expired`; a reused `Idempotency-Key` with a different body |
| 429 | throttled (`DEFAULT_THROTTLE_RATES` in `settings.py`) |

## Error bodies

- Domain rules raise the framework-free exceptions of `apps/routines/exceptions.py`
  (`InsufficientStock`, `InvalidLotSelection`, `LotUnavailable`, `LotExpired`). The single place that
  decides their HTTP shape is `apps/core/exception_handler.py`; a new domain error gets its branch
  there, with `set_rollback()`.
- A body the client reacts to carries a stable `code` in `snake_case` and the data the UI needs:
  `{"detail": "Insufficient stock.", "code": "insufficient_stock", "required": 3, "available": 1}`.
- **For a typed error body return a plain `Response(..., status=...)`**: DRF stringifies every value
  in a `ValidationError` detail (`{"max": 4}` arrives as `"4"`, `code` wrapped in `ErrorDetail`).
- A nested `many=True` serializer reports item errors keyed by index
  (`{"lot_selections": {"0": {"quantity": [...]}}}`), not as a list.
- The frontend maps codes to translated messages (`frontend/src/api/errors.js`, `utils/errors.js`);
  add the three translations with every new code. `detail` is for developers (English).

## Bodies

- One serializer per resource, plus input serializers for actions
  (`ConsumeInputSerializer`-style) that validate before the domain runs.
- Shared resources expose `shared_with` and its details through `SharedWithMixin`
  (`apps/core/mixins.py`).
- Dates are ISO 8601; `expiry_date` is a date, not a datetime. Times are evaluated in the user's time
  zone where a "today" is involved (see `docs/ARCHITECTURE.md`, Timezone handling).

## Lists and pagination

`PageNumberPagination`, `PAGE_SIZE = 50` (`REST_FRAMEWORK` in `settings.py`):

```json
{"count": 120, "next": "…?page=2", "previous": null, "results": [...]}
```

Backend tests read `res.data["results"]`; the frontend reads `data.results ?? data`. Every list
endpoint keeps a constant query count: `QueryBudgetTests` asserts the exact count per endpoint, and
a new `prefetch_related` updates that constant **and** adds a `CaptureQueriesContext` test that adds
rows to prove there is no N+1.

## Offline writes: idempotency and preconditions

- Every mutation the PWA queues offline carries an `Idempotency-Key` header (≤ 64 chars). The
  middleware (`apps/idempotency/middleware.py`) reserves `(user, key)` before the view runs, so two
  concurrent requests with one key run the view once: the other gets 409 `{"error": "in_progress"}`
  with `Retry-After: 1` while the first runs (the queue retries a 409 only when it carries
  `Retry-After`), then the stored response. It replays the stored response for a repeated
  `(user, key, body)`; a reused key with another body is 422 `{"error": "Idempotency-Key reused with a different body"}`. Errors are not stored.
- Updates and deletes of shared resources send `If-Unmodified-Since` (an HTTP date:
  `new Date(iso).toUTCString()`, not ISO); `OptimisticLockingMixin` answers 412
  `{"error": "conflict", "current": <resource>}` when it changed (the client says someone else changed
  it and reloads the current version; edits are online-only, so the queue never meets a 412),
  and 400 `{"error": "Invalid If-Unmodified-Since header"}` for a malformed date. These four
  middleware/mixin bodies use `error`, not the `detail` + `code` shape of the domain errors.
- A value that is a reading rather than an edit is decided by **event time**, not by a
  precondition: a bottle's level (`PATCH /api/stock/{id}/containers/{cid}/`) is refused with 409
  `{"code": "level_outdated"}` when its `client_created_at` is earlier than the bottle's
  `level_set_at`, so a reading queued offline cannot overwrite one taken later.

## Auth

- `Authorization: Bearer <access token>` (SimpleJWT) on every protected call; the default
  permission is `IsAuthenticated` (`REST_FRAMEWORK` in `settings.py`). Object access through
  filtered querysets and `apps/core/permissions.py` (`IsOwner`).
- `auth/login/start/` → `otp`, `password` or `sso`; `auth/login/verify/`; `auth/oidc/` (`link/start/` and `link/` move an account to SSO); `auth/refresh/`;
  `auth/users/` and `auth/access/` are for administrators (`is_staff`);
  `auth/logout/` revokes the refresh token and clears its cookie; `auth/me/` reads and updates the
  profile. The refresh token travels in the httpOnly `nudge_refresh` cookie (path `/api/auth/`);
  `auth/refresh/` answers `{access}`; a token rotated in the last 10 s (its successor lost on
  the way, or sent by two tabs at once) is accepted once more within its own session (the `sid`
  claim). `auth/logout/` revokes the whole session (`RevokedRefreshSession`), so no token of it
  refreshes again, forks included. The body path (`refresh` in and out) stays for one version.
- Throttles: the scopes in `DEFAULT_THROTTLE_RATES` (`refresh`, `login_start`, `login_verify`, `password_link`, `oidc`,
  `email_dest`, `change_password`, `product_lookup`), raised to `9999/…` under `DEBUG`.

## Checklist for a new endpoint

- [ ] Queryset filtered by owner/shared; tests for anonymous (401), another user (404/403) and the
      happy path.
- [ ] Every typed error has a test, a `code` and its three translations.
- [ ] Throttle if it sends email, checks a secret or is expensive.
- [ ] Offline-queueable mutation → idempotent under `Idempotency-Key`; shared update → precondition.
- [ ] List endpoint → paginated, entry in `QueryBudgetTests`.
- [ ] The frontend client call, its data hook and its MSW handler in tests (stateful if the test
      asserts what the UI shows after the mutation).
