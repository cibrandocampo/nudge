---
name: architecture
description: Architecture of Nudge (Django + DRF + Celery API, PostgreSQL, Redis, an offline-first React PWA, a static landing site) and the checks to run before implementing a feature or fix. Use at the start of any feature or fix, before writing code.
---

# Architecture

The long form, with the data model, the notification pipeline and the offline pipeline, is
`docs/ARCHITECTURE.md`. This skill is the map and the rules.

## The system

```
Phone / browser ── React PWA (frontend/) ──fetch /api──► nginx ──► Django + DRF (gunicorn) ──► PostgreSQL
   │  IndexedDB offline queue, Service Worker                          │
   │                                                                   ├─► Redis ◄── Celery worker
   └◄────────────── Web Push (VAPID) ◄─────────────────────────────────┘       Celery beat (own container)
                                                                       └─► CIMA (AEMPS) regulatory API
                                                                       └─► Open Food Facts / Beauty / Products (product names)
site/ (Astro landing) ── GitHub Pages
```

- **Production** (`docker-compose.yml`): pre-built images `cibrandocampo/nudge-backend` and
  `nudge-frontend`, Postgres 17, Redis 8, a Celery worker and Celery beat in separate containers.
  The frontend image is nginx: it serves the built PWA with a strict CSP
  (`frontend/nginx-security-headers.conf`) and proxies `/api` and `/admin` to the backend.
- **Development** (`dev/docker-compose.yml`): bind mounts and live reload; Vite on :15173 proxies
  `/api` to the backend on :18000; `frontend-preview` (profile `preview`, :14173) serves a production
  build with the same CSP. The dev `celery` container does not autoreload: restart it after editing
  tasks or services.
- **Same origin everywhere**: the API is always reached through `/api` on the PWA's origin.

## Backend layout (`backend/`)

| Path | Holds |
|---|---|
| `nudge/` | `settings.py` (env-driven), `urls.py`, `celery.py` (the Celery app and the beat scheduler class; the schedule itself is `CELERY_BEAT_SCHEDULE` in `settings.py`), `test_settings.py` |
| `apps/core/` | cross-cutting: `exception_handler.py` (domain errors → HTTP), `mixins.py` (optimistic locking with `If-Unmodified-Since`, `shared_with`), `permissions.py`, health/version endpoints, the gated seed endpoint and the `seed` command |
| `apps/users/` | custom `User`, one sign-in method per account (SSO, PIN, password), `accounts.py` (every change to accounts and to the access table), `oidc.py`, JWT, logout, lockout and throttles, contacts, disposable-email blocking, `services.py`, emails |
| `apps/routines/` | routines, entries, stock, lots, groups, consumptions; `exceptions.py` (framework-free domain errors); the dashboard endpoint; `clients/openfoodfacts.py` and `lookup.py` (product lookup for the stock creation flow) |
| `apps/notifications/` | Web Push subscriptions, `push.py`, Celery tasks for reminders and digests |
| `apps/regulatory/` | official medicine data from CIMA: `clients/` (HTTP), `services.py`, `sanitize.py`, daily sync tasks |
| `apps/idempotency/` | `Idempotency-Key` middleware for offline replays, its records and their cleanup task |

A feature lives in its app: `models.py`, `serializers.py`, `views.py` (HTTP only: parse, call,
answer), `services.py` when rules are shared or non-trivial, `tasks.py` for Celery. Domain rules
raise the exceptions of `apps/routines/exceptions.py`, never DRF errors. Stock mutations always run
inside `transaction.atomic()`.

## Frontend layout (`frontend/src/`)

| Path | Holds |
|---|---|
| `App.jsx`, `main.jsx` | routes, guards (`ProtectedRoute`, `OfflineRouteGuard`), appearance applied before render |
| `api/` | `client.js` (fetch wrapper, auth, refresh), `errors.js` |
| `query/` | TanStack Query client, persisted to IndexedDB |
| `offline/` | `queue.js` (IndexedDB mutation queue), `sync.js` (sync worker), `reachability.js`, rollbacks |
| `contexts/` | `AuthContext`, app version |
| `hooks/` | data hooks (`useRoutines`, `useStock`, `useDashboard`, `useEntries`…), `useOfflineMutation`, `useOverlay`, `useKeyboardOpen`… |
| `components/` | shared UI: `Layout` (header + bottom nav), `ModalFrame`, `Icon`, notices, pickers, scanner |
| `pages/` | one component per route, with their tests |
| `styles/` | `buttons`, `cards`, `forms`, `layout` CSS modules; tokens in `index.css` |
| `utils/` | pure helpers (`time`, `cx`, `lotsForSelection`, `stockSeverity`…) |
| `i18n/` | `en.json`, `es.json`, `gl.json`: flat objects with dotted keys, same keys in all three |
| `sw.js`, `swRouting.js`, `swCacheFallback.js` | the Service Worker (Workbox) |

## Before implementing — checklist

- [ ] I know which app the code belongs to; views only do HTTP, rules live in models or services.
- [ ] I searched for an existing helper first (`frontend-patterns` pre-write checklist; `apps/core/`,
      the app's `services.py`).
- [ ] Every mutation the PWA can make offline goes through the queue (`useOfflineMutation`) and is
      safe to replay (`Idempotency-Key`); every update of a shared resource uses the precondition
      header (`OptimisticLockingMixin`).
- [ ] Shared resources (stock, routines shared with contacts) are checked for owner vs shared access.
- [ ] Every new endpoint has a permission check, a typed error body where the client reacts to it,
      and a test per error (`api-design`).
- [ ] Every new UI string exists in the three languages.
- [ ] Celery: a task that reads what a request wrote is enqueued with `transaction.on_commit`.
- [ ] No abstraction without a second real use (the 1 / 2 / 3 rule in `frontend-patterns`).

## Red flags — stop and discuss

Business rules in a view or a React component; a new global state store; network calls from a
component outside the API client and the data hooks; a mutation that bypasses the offline queue; a
background job outside Celery; a second database or cache; disabling a security header or a CSP rule
to make something work; a third-party origin in the frontend.

Document significant decisions in the plan or task file, and the lasting ones in `MEMORY.md`.
