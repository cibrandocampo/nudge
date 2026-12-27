# Nudge — Architecture & Technical Design

## Authorship

Nudge was designed by **Cibran Docampo**. The implementation was built as a collaboration between Cibran and [Claude](https://claude.ai) (Anthropic), an AI assistant, over a series of structured pair-programming sessions.

The product idea, requirements, data model, UX decisions, and deployment environment are Cibran's. Claude handled the bulk of the code generation, guided by Cibran's specifications and reviewed interactively throughout.

---

## Overview

Nudge is a self-hosted personal web application for tracking recurring tasks and sending push notifications when they come due. It runs as a set of Docker containers orchestrated by Docker Compose, designed to live on a Synology NAS.

```
Browser / Mobile
      │  HTTPS
      ▼
  Reverse proxy (DSM / nginx upstream)
      │  HTTP
      ▼
 ┌─────────────────────┐
 │  frontend (nginx)   │  :80
 │  React SPA + SW     │
 └────────┬────────────┘
          │  /api/*  proxy_pass
          ▼
 ┌─────────────────────┐
 │  backend (gunicorn) │  :8000
 │  Django + DRF       │
 └────┬────────────────┘
      │
      ├──► PostgreSQL :5432
      │
      └──► Redis :6379
              │
              ▼
         ┌──────────┐
         │  Celery  │  (worker + beat)
         │  worker  │
         └──────────┘
```

---

## Tech stack

| Layer | Technology | Version |
|-------|-----------|---------|
| Frontend | Vite + React | React 19, Vite 8 |
| PWA | Workbox + vite-plugin-pwa | Workbox 7, vite-plugin-pwa 1.x |
| UI | Custom CSS (no framework) | — |
| i18n | i18next | 26.x |
| Backend | Django + Django REST Framework | Django 5.2 LTS, DRF 3.18 |
| Auth | JWT (simplejwt) | 5.5.x |
| Database | PostgreSQL | 17 |
| Task queue | Celery + Redis | Celery 5.6, Redis 8 (redis-py 8.2) |
| Push | Web Push API / VAPID (pywebpush) | 2.x |
| Runtime | Python 3.14, Node 24 | — |
| Testing (backend) | unittest + coverage.py | — |
| Testing (frontend) | Vitest + Testing Library + MSW | Vitest 5.x |
| Linting (backend) | ruff (check + format) | 0.15+ |
| Linting (frontend) | ESLint 10 (flat config) + Prettier | 10.x |
| Deploy | Docker Compose | — |

---

## Backend

### Django project structure

```
backend/
├── nudge/               # Project config (settings, URLs, WSGI)
├── apps/
│   ├── core/            # Health-check endpoint
│   ├── users/           # Custom user model + auth views
│   ├── routines/        # Domain models and API
│   ├── notifications/   # Push subscription + Celery tasks
│   └── regulatory/      # Official medicine data (CIMA / AEMPS) linked to stocks
├── entrypoint.sh        # Runs migrations + ensure_admin on startup (collectstatic runs at build time)
├── requirements.in     # Direct dependencies and their allowed ranges
└── requirements.txt    # Exact versions with hashes, what images and CI install
```

### Data model

```
User
 ├── timezone (IANA string)
 ├── daily_notification_time (local time)
 ├── language (en / es / gl)
 ├── theme (system / light / dark)
 └── text_size (normal / large / xlarge)

Routine
 ├── name, description
 ├── interval_hours
 ├── is_active
 ├── stock → Stock (optional)
 └── stock_usage (units per log)

RoutineEntry
 └── routine, created_at, notes

Stock
 ├── name, gtin, default_lot_quantity       (always 1 for a container stock)
 ├── category (medical / other)             (decides the form: only a medicine has a national code)
 ├── kind (units / container)               (a bottle product: open bottles carry a level; locked once it has history)
 ├── use_within_days, use_within_set        (period after opening; set + no days = no limit)
 ├── container_offer_pending                (ask the owner: track it by bottle? use within …?)
 ├── national_code, national_code_source   (e.g. the Spanish CN; user data)
 ├── presentation → Presentation (nullable, derived from national_code)
 ├── name_offer_pending                     (ask the owner to adopt the official name)
 ├── lots → [StockLot]  (quantity is computed from lots; for a container stock, the sealed bottles)
 ├── open_containers → [OpenContainer]
 └── level_readings → [LevelReading]

OpenContainer                               (one open bottle of a container stock)
 ├── label, opened_on, level (0 Reserve … 4 Full)
 ├── lot_number, expiry_date               (snapshot of the lot it came from)
 ├── consumption → StockConsumption         (the opening; its Undo removes the bottle)
 ├── finished_at                            (set by emptying from the gauge, cleared by its Undo)
 └── discard_by                             (property: opened_on + use within, or the expiry if earlier)

LevelReading                                (what was left, for the run-out estimate)
 └── stock, recorded_at, remaining_quarters (sealed × 4 + open levels, Reserve = ½), recorded_by

StockLot
 ├── stock
 ├── quantity
 ├── expiry_date (nullable)
 ├── lot_number
 └── created_at
 (auto-deleted via post_save signal when quantity reaches zero)

PushSubscription
 ├── user
 ├── endpoint, p256dh, auth
 └── last_used

NotificationState
 ├── routine
 ├── last_due_notification
 ├── last_reminder
 └── last_daily_notified
```

Regulatory catalogue (`apps/regulatory`) — agency-neutral tables, holding
**only** what some stock is linked to:

```
Medicine        (source, code)  name, authorized_on / suspended_on / revoked_on, agency_url, leaflet_url,
                                leaflet_pdf_url, affects_driving, form, form_simplified,
                                shelf_life_text (6.3), use_within_days_suggested, use_within_no_limit,
                                shelf_life_fetched_at, raw
 ├── presentations → [Presentation]
 └── leaflet → MedicineLeaflet  sections [{key, title, html}] (sanitised), source_url, fetched_at
Presentation    (source, code)  name, marketed, supply_severity, fetch_status, fetched_at, raw
 └── supply_problems → [SupplyProblem]  native_type, severity, note, dates, resolved_at
SafetyNotice    (source, reference)  title, url, published_on ←→ medicines (M2M)
RegulatoryEvent presentation, kind (9 kinds), payload (model terms), detected_at
 └── deliveries → [EventDelivery]  user, stock, delivered_at (unique per event + user)
```

### Regulatory data (CIMA / AEMPS)

A stock with a national code is linked to the official record of its medicine.
The data model is generic (a `source` on every row, the agency's own codes next
to normalised values such as `severity`); the code serves one agency today:
`apps/regulatory/clients/aemps.py` is the only module that knows CIMA's URLs
and fields, and it returns the standard shape of `clients/types.py`.

- **Code.** An NTIN (`0847000…`) embeds the Spanish CN; a pack with the
  manufacturer's own GTIN carries it in the scanned AI 712; the owner can also
  type it. The CN's 7th digit is the GS1 check digit of `0847000` + CN.
- **Fetch.** Saving a code links the stock and enqueues `fetch_presentation`
  (Celery, retried with backoff); the user's write never waits for the agency.
  A presentation's first fetch is its baseline (`fetched_at`).
- **Daily refresh.** Beat runs `sync_regulatory_data` at 03:00 UTC (`crontab`):
  relinks stocks with a code, refreshes every linked presentation one by one,
  fetches leaflets that are missing or older than 30 days, prunes rows no
  stock has used for 30 days, and drops deliveries nobody received in 30 days.
- **Leaflet.** Fetched by sections (`fetch_leaflet` task: when a medicine is
  first seen, monthly in the sync, and on "Refresh info"), sanitised once on
  storage with an `nh3` allowlist (`apps/regulatory/sanitize.py`: no styles,
  scripts, handlers or remote images; spacer paragraphs dropped and bullet
  paragraphs turned into real lists) and stored in its own table, so no list
  query loads it. The product page renders it as accordion sections
  inside its own fold (folded by default, still loaded, reachable by find in
  page), with the agency's PDF to download above them; it is the only remote
  HTML in the app.
- **Change detection.** `apply_presentation` compares the stored state with
  each new answer (supply started / changed / resolved, new safety notice,
  marketing stopped / resumed, authorisation suspended / revoked / reinstated)
  and records a `RegulatoryEvent`, with one `EventDelivery` per user holding
  a stock of that presentation at that moment. A first fetch, or the first
  `ok` after a `not_found`, is a silent baseline; a reworded note is no event.
- **Daily digest.** `check_notifications` sends each user's pending
  deliveries as one push at their `daily_notification_time` (a safety notice
  counted once), then marks them delivered. Its `data` opens the product
  (`stock_id`) or the inventory (`path`); `src/swRouting.js` decides.
- **Product page.** The stock's `regulatory` summary carries everything the card
  shows (pack, agency link, supply problems, safety notices), so nothing arrives
  later to push the page down; the list pays two prefetches for it.
- **Inventory.** An active supply problem, a medicine no longer marketed or a
  suspended / revoked authorisation joins the alert banner and the Attention
  filter (`utils/stockAlerts.js`), from the summary on the list — no extra
  request.
- **Switch.** `REGULATORY_FETCH_ENABLED=False` keeps the backend off the
  network (CI, E2E, tests); codes are still validated.
- **Seed.** `seed` applies recorded CIMA answers
  (`apps/regulatory/test_data/aemps/`) through the same parser, offline.
- **Upgrade.** Existing stocks are linked once with `link_regulatory_stocks`
  (see `docs/upgrade.md`).

### Product lookup (CIMA, Open Food Facts)

Creating a stock asks first what it is (medical or other); with a camera, the
pack is scanned and `GET /api/stock/lookup/` proposes the rest before the stock
exists. The stock form's scan button beside the barcode does the same on create
and edit (on edit, a dialog lists each proposed change to take or leave).

- **Medical.** The CN comes from an NTIN or the scanned AI 712; CIMA answers
  through `lookup_presentation` (a presentation already stored is not fetched
  again): the medicine's name (the one the official-name offer uses, so a
  scanned product is not asked again), the kind (bottle or units) and the period
  after opening.
- **Other, or a code CIMA does not know.** Open Food Facts (Food, Beauty,
  Products databases, in that order; a 404 means "try the next one"), from the
  backend only (`apps/routines/clients/openfoodfacts.py`): a name, never
  imposed. A CN does not mean a medicine: parapharmacy and biocides carry one
  that CIMA does not know.
- **Never an error.** An upstream that is off or down answers `unavailable`,
  and the name is typed by hand. `PRODUCT_LOOKUP_ENABLED=False` keeps the
  backend off Open Food Facts (CI, E2E, tests); its own throttle
  (`product_lookup`) limits each user.

### Inventory — FEFO

When a routine is logged, stock is decremented using FEFO (First Expired, First Out). The order lives in one place, `Stock.consumable_lots()`:

1. An expired lot (`expiry_date <= today`) is never consumed, and empty lots are skipped.
2. Ascending `expiry_date`, with `NULL` treated as furthest in the future.
3. Then `lot_number`, so units with the same expiry stay together by what is printed on them.
4. Then `quantity` ascending, so an opened box is finished before a full one is started.
5. Then `created_at`.

Each lot is decremented partially until the required `stock_usage` units are satisfied across as many lots as needed.

`requires_lot_selection` (on stocks and routines) is `Stock.has_lot_choice()`: true only when the consumable lots form more than one `(lot_number, expiry_date)` group. Two boxes of the same lot are no choice, and expired lots never count. The exception is a product with one unit per pack (`Stock.asks_for_serial`: kind `units` and `default_lot_quantity == 1`, such as glucose sensors): the box is the unit and its serial identifies the one used, so the serial joins the key, and the unserialized rows of a lot count as one more choice. A multi-unit box is never asked for its serial: a loose cartridge shows its lot, not its box's serial.

The client applies the same rule when a routine is confirmed, from the cached stock so it works offline (`routineLotDecision` in `frontend/src/utils/lotsForSelection.js`): more than one consumable lot (or, for a single-unit product, more than one sensor to pick) opens the picker, which asks the lot and then the serial; one is logged without a selection and the server picks it; none is refused with the `insufficient_stock` message. If the stock is not cached, the routine's `requires_lot_selection` decides.

A consumption is all or nothing. `Stock.consume_lots` (used by `POST /api/stock/{id}/consume/`, `POST /api/routines/{id}/log/` and opening a bottle, `POST /api/stock/{id}/containers/`; the routine log skips it for a container stock) either takes exactly the requested units or raises `InsufficientStock`, which the API returns as `422` with `code: "insufficient_stock"`, `required` and `available`. The method is atomic, so a failure leaves every lot as it was. This applies when FEFO runs out of lots and when an explicit lot selection asks a lot for more than it holds. A selected lot that no longer exists (emptied, and so deleted, after the user picked it) answers `422` with `code: "lot_unavailable"` and its `lot_ids`; a selected lot that has expired answers `422` with `code: "lot_expired"` and its `lot_ids`; a lot of another stock is still a `400`. As a result, a consumption's `consumed_lots` always adds up to the quantity it records. Both request bodies go through `ConsumeInputSerializer` / `LogInputSerializer`: `quantity >= 1`, no repeated `lot_id`, and `lot_selections` null or `[]` means FEFO.

Every use of a product is a `StockConsumption`: the ones logged by hand, opening a bottle, and each routine log on a routine with a product. A routine's consumption points at its entry (`routine_entry`, one to one, deleted with it) and holds the lots it took; a dose from a bottle is a 0-unit consumption (`quantity >= 1` unless it has a `routine_entry`, a database constraint). Undoing the routine (`DELETE /api/entries/{id}/`) restores its lots and deletes the consumption; the consumptions endpoint refuses to edit or delete it with `409` `code: "routine_consumption"` (no `Retry-After`: final). The entry's API keeps a read-only `consumed_lots`, read from its consumption. A consumption carries `routine_entry` and `routine_name` (History shows "From routine: …" and leaves it read-only); `?direct=true` lists only the hand-logged ones, which History's «All» uses so a routine's use shows once, as the routine's entry. The depletion estimate counts direct consumptions only: the routine's own rate already covers its uses.

### Timezone handling

Users set their `daily_notification_time` as a **local time**. The Celery beat task runs every 5 minutes and, for each user, converts their local time to UTC using their IANA `timezone` string before comparing against the current UTC time. This ensures the notification fires at the correct local time year-round, including across DST transitions.

### Notification pipeline

Celery beat runs `check_notifications` every 5 minutes. For each active routine of each active user it evaluates three independent checks:

| Check | Fires when | Cooldown |
|-------|-----------|---------|
| Daily heads-up | Routine has something due today, within ±5 min of user's daily time | Once per calendar day |
| Due notification | Routine has just become overdue | Once per due cycle |
| Reminder | Routine still overdue AND `reminder_mode='intensive'` AND recipient not in quiet hours | Every `routine.reminder_interval_minutes` (default 2h; choices 1h/2h/4h/8h) |

`NotificationState` tracks the last send time for each type, preventing duplicates.

Additionally, `send_scheduled_test` is a one-off Celery task (not periodic) that sends a test push notification to a given user. It is enqueued via `POST /api/push/test/scheduled/` with a 5-minute countdown, allowing verification that the full Celery → Redis → Web Push pipeline is working.

### Authentication

**Each account has one sign-in method and uses only that one** (`User.auth_method`: `sso`, `otp` or `password`). There is no fallback: when the provider is down, the screen says so.

**What each method allows** is a row of `SignInMethod` that administrators change in `/settings/access`: `off`, `login`, `signup` (self-registration, an administrator approves) or `signup_access` (self-registration, in at once). Password has no self-registration, a database constraint. Without rows, `accounts.DEFAULT_LEVELS` apply: PIN and password on `login`, SSO on `signup`. SSO counts as off without its connection data.

**The state of an account** (`User.state`) comes from `is_active`, `signup_pending` and `approval_requested_at`:

| State | Meaning | Leaves it by |
|---|---|---|
| `active` | Signs in with its method | |
| `unfinished` | A PIN registration without its first code, or a password account without its password | The code; the link |
| `waiting` | Registered, needs an administrator | Approving it, or rejecting it (deletes it) |
| `deactivated` | Closed by an administrator, its sessions revoked | Activating it |

`apps/users/accounts.py` holds every change to an account, a method or a level. The ones that could leave Nudge without an administrator able to sign in run in one transaction that locks the administrators, checks afterwards and undoes the change (`409 last_admin`).

**By email**, two steps whatever the method:

1. `login/start/ { email }` answers `{ method }`. For PIN it also sends a 6-digit code (Celery). An unknown email registers when PIN allows it, `404 user_not_found` otherwise. An SSO account gets `sso`: the screen points to the button.
2. `login/verify/ { email, code | password }` answers `{ access, is_new }` and sets the refresh token as the `nudge_refresh` cookie (httpOnly, `SameSite=Strict`, path `/api/auth/`). The body still carries `refresh` for one version, for installed PWAs that keep it in `localStorage`. `is_new`: there is no name yet, so the app asks for it before the dashboard. `403 approval_pending`: the code proved the email and the account waits.

**OTP codes** are 6 digits, expire in 10 minutes, allow 5 attempts. Only the SHA-256 hash is stored. A daily Celery beat task (`cleanup_login_codes`) sweeps rows past their `expires_at`.

**Rate limits**:

- `login/start/`: 10/hour per IP (every hit can send an email) plus a separate 3/hour per email destination (defends against an attacker rotating IPs to spam a single inbox).
- `login/verify/`: 10/minute per IP.

- `setup/`: shares the rate of `login/verify/`. `password-link/`: 10/minute per IP. `oidc/`: 30/minute per IP.

**Accounts made by an administrator** (`/settings/users`): a PIN one is active at once, since the code proves the email. A password one gets an email with a link, `/activate#<uid>.<token>`: Django's signed token, 3 days, void once the password changes, kept nowhere. After the `#` it reaches no server log, and the page takes it out of the address. The same link serves for a forgotten password. It needs `NUDGE_SITE_URL`.

**Somebody waiting**: every active `is_staff` user gets a push. The users and access screens need the server (never queued, never kept for offline use).

**The first administrator**: `ensure_admin` creates it from `.env` with `setup_pending`. Its password opens no session (`403 setup_required`, Django Admin included): it only serves for `setup/`, which asks for name, email and another password. `manage.py restore_access <email>` lets an administrator back in from the server.

**SSO (OpenID Connect)**: available when `OIDC_DISCOVERY_URL`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` are set. `backend/oidc_core/` speaks the protocol (discovery, PKCE, code exchange, `id_token` checks) and imports nothing from Django, so other projects can reuse it; `apps/users/oidc.py` decides what a proven identity may do:

1. `start/` asks the provider for its discovery document every time, so one that is down is noticed before the browser leaves, and redirects to it.
2. `callback/` signs in the account of that issuer and subject **if the email is still the account's**: a provider may use the username as `sub` and give it to somebody else later. Somebody new registers as the SSO level says (an administrator cannot create an SSO account). If an active PIN or password account has that email, the person has to prove that it is theirs: `callback/` ends in `?sso=link`, `link/start/` says which account it is (and emails the code to a PIN one) and `link/` takes the code or the password. The account then signs in only with SSO, whatever the access table says of the method it leaves.
3. It always ends in a redirect to `/login?sso=<result>`, never with an email or a token in the URL.

The trip, and then the identity that waits to be linked, travel in a signed httpOnly cookie, `nudge_oidc` (`SameSite=Lax`, path `/api/auth/oidc/`, 10 minutes). The refresh cookie stays `Strict`. Setup: [nas-login.md](nas-login.md).

**Disposable email blocking**: when people may register by PIN, registrations from throwaway providers (yopmail, mailinator, guerrillamail, 10minutemail, …) are rejected with `400 disposable_email`. The blocklist lives at `backend/apps/users/disposable_email_domains.txt` — a curated ~80-entry subset of the community-maintained [`disposable-email-domains`](https://github.com/disposable-email-domains/disposable-email-domains) project (CC0-1.0, thanks to its maintainers). It is gated by `BLOCK_DISPOSABLE_EMAIL` (default ON in production, OFF in `DJANGO_DEBUG=True`) and can be extended or trimmed via `DISPOSABLE_EMAIL_EXTRA_DOMAINS` / `DISPOSABLE_EMAIL_ALLOW_DOMAINS`. The check only applies to **new** signups — pre-existing users with such an email keep their account.

**Frontend config probe**: `GET /api/auth/config/` is public and unauthenticated. It returns `{ email_form: bool, allow_self_signup: bool, sso_name: string | null }`, which is what `/login` shows: the email form, "Sign in or register" as its title, and the button. The query inherits the global `staleTime: 30s`, so a server-side flip is picked up on the next page load without manual cache invalidation.

**Branding**: outbound emails (codes, links, approvals) are sent as multipart text/HTML with the Nudge logo embedded as CID. The HTML footer links back to `NUDGE_SITE_URL` (env var); leave it empty to render just "Nudge" without a link. Templates live in `backend/templates/emails/<email>/{en,es,gl}.body.html` and extend a shared `_layout.html`.

**JWT lifetimes**: access tokens last 2 hours, refresh tokens 60 days. The access token lives only in the page's memory (`api/client.js`), never in storage; the refresh token is the httpOnly `nudge_refresh` cookie, out of JavaScript's reach. Every start refreshes once through the cookie and loads the user before the session counts as active; offline, the persisted user stays. On a 401 the client refreshes once (one refresh at a time, serialised across tabs with Web Locks) and resends; only a 401 from the refresh ends the session. That end drops the user's cached data as a sign-out does, here and in the other tabs (`nudge_session_ended`); the queued offline writes wait, and are sent if the same user signs in again or dropped if someone else does. A sign-out leaves a `nudge_signed_out` mark until the server has revoked the cookie, so one made offline is not undone by the next start. A session still in `localStorage` (before v2.10) is handed over once through the refresh body and removed. The long refresh window keeps interactive logins infrequent given each one costs an email round-trip for OTP users.

**Username phase-out**: the legacy `username` field still exists on `AbstractUser` as an internal identifier (auto-generated on self-signup from the email local-part with a numeric suffix on collision). The frontend never renders it — display name is "first + last" (helper `getDisplayName(user)`), falling back to email when names are absent.

**Django Admin** has no sign-in of its own: `/admin/login/` leads to the app, whose Admin button trades the access token for a Django session (`admin-access/`). There the accounts are read-only in what decides how they sign in.

### REST API — key endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/auth/config/` | Public, unauthenticated. Returns `{ email_form, allow_self_signup, sso_name }`: what `/login` offers |
| POST | `/api/auth/login/start/` | Step 1 of the email form — returns `{ method }` |
| POST | `/api/auth/login/verify/` | Step 2 — accepts `{ code }` or `{ password }`, returns `{ access, is_new }` + the refresh cookie (and `refresh` in the body for one version) |
| GET | `/api/auth/oidc/start/` · `/callback/` | The trip to the identity provider and back. Page loads: they answer with redirects, `404` when it is not configured |
| POST | `/api/auth/oidc/link/start/` · `/link/` | Link a PIN or password account to the identity of the cookie: `{email, method}`; then `{code}` or `{password}`, which answers with a session |
| POST | `/api/auth/setup/` | The first administrator: the `.env` password with their details and a new one. Signs in |
| POST | `/api/auth/password-link/` | `{ uid, token, password }` from the link of the email. Signs in |
| GET / PATCH | `/api/auth/access/` | `is_staff` only: the level of each method |
| GET / POST | `/api/auth/users/` | `is_staff` only: every account, or a new one |
| PATCH / DELETE | `/api/auth/users/<id>/` | `is_staff` only: name, email, method, role, active. `409` with a `code` (`email_taken`, `last_admin`, `method_off`…) when it cannot be |
| POST | `/api/auth/users/<id>/approve/` · `/reject/` · `/send-link/` | `is_staff` only: let in somebody who waits, delete the request, or send the link to choose a password |
| POST | `/api/auth/refresh/` | Rotates the refresh token: `{ access }` + a new cookie. From the cookie (Origin checked) or, for one version, the body (then `refresh` comes back in the body too). A token rotated in the last 10 s (its successor lost on the way, or two tabs at once) is accepted once more within its own session (reuse window, tracked by the `sid` claim every token of a login carries); `401` clears the cookie |
| POST | `/api/auth/logout/` | Revokes the session: blacklists the refresh token, revokes its `sid` (no token of that login refreshes again) and clears the cookie. Always `204` |
| GET / PATCH | `/api/auth/me/` | Current user — PATCH accepts `first_name`/`last_name` for onboarding |
| GET / POST / DELETE | `/api/auth/contacts/` | Contacts — POST adds by exact email match |
| GET | `/api/dashboard/` | Due + upcoming routines |
| GET/POST/PATCH/DELETE | `/api/routines/` | Routine CRUD |
| POST | `/api/routines/{id}/log/` | Log completion (decrements stock; nothing for a container stock, never refused for it) |
| GET | `/api/routines/{id}/entries/` | Completion history |
| GET | `/api/entries/` | Global history |
| GET/POST/PATCH/DELETE | `/api/stock/` | Inventory CRUD |
| POST/DELETE | `/api/stock/{id}/lots/` | Add or delete a lot (a lot is not edited) |
| GET | `/api/stock/lookup/` | `?category=&gtin=&cn=`: what the stock form can prefill (CIMA, Open Food Facts); throttled per user |
| GET | `/api/stock/{id}/regulatory/` | Official medicine data plus its change history. The app reads the same data from the stock's `regulatory`; kept for installed PWAs a version behind |
| POST | `/api/stock/{id}/regulatory/refresh/` | Owner: fetch again and re-ask the official-name question (`202`) |
| POST | `/api/stock/{id}/regulatory/name-offer/` | Owner: `{accept}` — adopt or decline the official name |
| POST | `/api/stock/{id}/containers/` | Open a bottle of a container stock: one sealed unit through `consume_lots`, a Full `OpenContainer`, `consumption_id` for Undo (owner and guests) |
| PATCH | `/api/stock/{id}/containers/{cid}/` | Level and/or label. A level carries `client_created_at` (when it was read); one older than the bottle's `level_set_at` answers `409 level_outdated`; a finished bottle `409 container_finished` |
| POST | `/api/stock/{id}/containers/{cid}/empty/` | Finish a bottle (idempotent). Opening, a level and a finish each record a `LevelReading`; reopening removes the finish's |
| POST | `/api/stock/{id}/containers/{cid}/reopen/` | Undo a finish (idempotent): clears `finished_at` and deletes the `LevelReading` the finish wrote, so the run-out estimate counts no drop that never happened |
| POST | `/api/stock/{id}/container-offer/` | Owner: `{accept, kind?, use_within_days?, no_limit?}` — the answer to the CIMA suggestion |
| GET | `/api/stock/{id}/leaflet/` | Sanitised leaflet sections, `source_url`, `language`; `404` `leaflet_pending` / `no_national_code` |
| POST | `/api/push/subscribe/` | Register push endpoint |
| DELETE | `/api/push/unsubscribe/` | Remove push endpoint |
| POST | `/api/push/test/` | Send instant test notification |
| POST | `/api/push/test/scheduled/` | Schedule test notification via Celery (5 min) |
| GET | `/api/push/vapid-public-key/` | VAPID public key |

---

## Frontend

### Pages

| Route | Page | Description |
|-------|------|-------------|
| `/login` | LoginPage | SSO button and email form, whichever are on; setting up the first administrator |
| `/activate` | ActivatePage | Choose a password with the link of the email |
| `/` | DashboardPage | Due + upcoming routines at a glance |
| `/routines/new` | RoutineFormPage | Create routine |
| `/routines/:id` | RoutineDetailPage | Detail, history, edit/delete |
| `/routines/:id/edit` | RoutineFormPage | Edit existing routine |
| `/history` | HistoryPage | Paginated global completion log |
| `/inventory` | InventoryPage | Stock + lot management |
| `/settings` | SettingsPage | Language, theme, text size, timezone, notification time |
| `/settings/users`, `/new`, `/:id` | UsersPage, UserFormPage | Administrators: approve, create and change accounts |
| `/settings/access` | AccessPage | Administrators: what each sign-in method allows |

### PWA

The Service Worker (`src/sw.js`) handles:

- **Precaching** — Workbox caches all Vite-built assets at install time. The app works offline (read-only) after first load.
- **Push events** — Receives payloads from the backend and shows browser notifications with action buttons (`mark-done`, `dismiss`).
- **Notification clicks** — Opens `/routines/{id}` or `/` depending on the action.
- **API copies** — Keeps the last answer of every `/api/` read for offline use (`nudge-api-cache`). They end with the session: `clearApiCache` (`swCacheFallback.js`) deletes them on sign-out, here or in another tab, and when the server ends the session; the worker also refuses to store an answer asked for before that.

The Web App Manifest (`public/manifest.json`) enables home-screen installation on iOS and Android.

### i18n

Three languages: English (`en`), Spanish (`es`), Galician (`gl`). Before sign-in the language is detected from the browser (or the last one used on the device); once the profile loads, `AppearanceProvider` applies `user.language` everywhere. It is changed in Settings. All UI strings live in `src/i18n/{en,es,gl}.json`.

### Appearance

Theme (`system` / `light` / `dark`) and text size (`normal` / `large` / `xlarge`) are profile fields, changed in Settings and applied on every device the user signs in to:

- **Theme**: «System» follows `prefers-color-scheme`; «Light»/«Dark» set `data-theme` on `<html>`. The dark tokens live in two identical blocks in `index.css` (guarded by `src/test/darkTheme.test.js`). The `theme-color` metas follow the chosen theme.
- **Text size**: a percentage on `<html>` (100 / 112.5 / 125 %); every font size is a `--fs-*` rem token, so the whole scale follows and the browser's own base size is kept.
- **No flash**: the last appearance applied on the device is kept in `localStorage` (`nudge.appearance`) and applied by `main.jsx` before the first render — not by an inline script, which the CSP forbids. `AppearanceProvider` (`src/components/AppearanceProvider.jsx`) applies the profile once `/api/auth/me/` loads.

---

## Offline pipeline

Any request can fail because the network is missing, captive, or in a weird proxy state. What happens then depends on the action: completing a routine and consuming stock are captured in an IndexedDB queue and replayed when reachability recovers; creating, editing and deleting need the server and say so (see below). A queued action the server refuses on replay stays in the pending list with the reason, until the user discards it: nothing is dropped in silence.

```
   UI tap ── useOfflineMutation ──▶ api.fetch
                │                     │
     on OfflineError │                │ on 2xx
     (queueable)     │                │
                ▼                     ▼
       enqueue(entry, status='pending')   onSuccess (cache reconciliation)
                │
                │ online again + /api/health/ 2xx
                ▼
        sync.js drains queue (backoff 2s → 10s → 30s)
                │
    ┌───────────┼──────────────────────────┐
    │           │                          │
    ▼           ▼                          ▼
 2xx ok   408 / 429 / 5xx /          other 4xx (e.g. 422
    │     409+Retry-After            insufficient_stock,
 remove         │                    409 level_outdated)
            retry later                    │
                                    mark 'error' + reason
                                    (PendingBadge: discard)
```

### Mutation queue (IndexedDB)

`frontend/src/offline/queue.js` wraps a single object store `mutations` inside the `nudge-offline` IndexedDB database, addressed via `idb-keyval`. Each entry represents one mutation:

| Field | Type | Purpose |
|-------|------|---------|
| `id` | string (UUID) | `Idempotency-Key` header reused verbatim on every retry — at-most-once replay |
| `method` | `POST`/`PATCH`/`PUT`/`DELETE` | HTTP verb |
| `endpoint` | string | API path relative to `/api/` |
| `body` | any or `null` | JSON payload sent on the request |
| `resourceKey` | string or `null` | Scope tag (`routine:5`, `stock:3`, `entry:9`) used by the `SyncStatusBadge` to colour the right row |
| `labelKey` / `labelArgs` | i18n key and its arguments | What the pending list shows, in the user's current language |
| `rollbackType` / `rollbackArgs` | registry key and its arguments | How a discard undoes the optimistic update (`offline/rollbacks.js`); an undo has none, and its discard refreshes the resource's queries |
| `createdAt` | ISO timestamp | Tap time: entries drain in this order |
| `status` | `pending` / `syncing` / `error` | Drives the UI badges |
| `retryCount` | number | Incremented on each failed replay |
| `nextAttemptAt` | ISO timestamp or `null` | Backoff deadline — the worker skips entries whose attempt is still in the future |
| `errorMessage` / `errorArgs` | string, object | Why the server refused it: a backend `code` and its body, or `HTTP <status>` |

`useOfflineMutation` is the only producer. Consumers (`useQueueEntries`, `PendingBadge`, `SyncStatusBadge`) subscribe to a native `EventTarget` that emits `change` on every write, so the UI reacts without polling. Cross-tab synchronisation is out of scope — we assume one active tab per user.

**Only two kinds of action queue** (#258): completing a routine (and undoing it) and consuming stock (a consumption, its undo, opening, emptying, reopening or gauging a bottle). Creating, editing and deleting are online-only (`queueable: false`): routines, products, lots (added or deleted, never edited), a bottle's name, history entries and consumptions, as well as settings, password, contacts, categories and push. On `OfflineError` they re-throw, the optimistic update is undone and the caller shows *Action not available offline* (only the product update after a lot's reconciliation stays silent: the lot is in, the product just does not learn). No queued action sends a precondition: completions and consumptions add up whatever order they land in, and a bottle's level is decided by when each reading was taken (see *Bottle level: the latest reading wins* below), so a replay never meets a 412.

A write that goes to the queue also flips reachability to unreachable at once (`useOfflineMutation`, #254), although a 502/503/504 otherwise counts only after `SERVER_ERROR_THRESHOLD` (2) in a row: its `onSuccess` invalidations would refetch, and the service worker would answer with its copy from before the write.

### Sync worker

`frontend/src/offline/sync.js` drains the queue in `createdAt` order. Triggers:

- Native `online` browser event.
- Service Worker `sync` event (Background Sync API in Chromium). The SW posts a `PROCESS_QUEUE` message to every open client — draining always runs in the main thread so it has the auth context.
- Reachability coming back (`setReachable(true)` after `false`), whoever noticed first: the health poll, or an ordinary api response such as opening a screen or another action. It runs `processQueue()`, as the `online` event does (#255). The health poll's recovery also calls `forceSync()`, which retries the entries in `error` as app start does.

Per entry the worker:

1. Marks `status='syncing'`, registers an `AbortController` against the entry id so the UI can cancel it mid-flight (a discard from the pending list).
2. Re-issues the exact request body with the original `Idempotency-Key` header.
3. On 2xx — `remove(id)` and **focal invalidation**: only the cache keys that `resourceKey` identifies get invalidated, not the whole React Query store.
4. On 408 / 429 / 500 / 502 / 503 / 504, or a 409 with `Retry-After` (the same key still running on the server, T064) — `retryCount++`, `nextAttemptAt = now + backoff[retryCount]` where `backoff = [2s, 10s, 30s]`. When the retries run out the entry goes to `error`. Override in dev via `window.__NUDGE_SYNC_RETRY_DELAYS_MS__`.
5. On any other 4xx — `status='error'`. The entry lives in the `PendingBadge` panel; the user decides to retry or discard. When the response body carries a `code` (e.g. `insufficient_stock`), the entry stores it as `errorMessage` and the body as `errorArgs`. The panel then shows the translated message with the server's numbers (`queueErrorMessage` in `utils/errors.js`) instead of `HTTP <status>`.

A per-entry discard aborts the in-flight fetch and removes the queue row. If discard arrives while the request is mid-flight we deliberately leak the server write — correctness from the user's perspective is that they asked to throw it away.

### Reachability probe

`frontend/src/offline/reachability.js` owns the single source of truth for "can we talk to the backend right now?". `navigator.onLine` is not trusted: captive portals answer the L3 ping and a crashed backend still has the OS reporting online.

- On any fetch failure the api client calls `setReachable(false)`. That starts a poll of `GET /api/health/` every `HEALTH_POLL_INTERVAL_MS` (default 20 000 ms).
- On the first 2xx response the module flips back, stops the poll and drains the queue (`processQueue()`, on every flip back, the poll's or an api response's); the poll also fires `forceSync()`.
- A native `offline` DOM event is folded in as a lower-bound — when the OS knows there's no network, we skip the poll and mark offline immediately.

Dev / E2E hooks exposed on `window` (stripped by Rollup in production via `import.meta.env.DEV || VITE_E2E_MODE === 'true'`):

| Hook | Purpose |
|------|---------|
| `__NUDGE_REACHABILITY_SET__(bool)` | Flip the flag directly, bypassing the poll |
| `__NUDGE_REACHABILITY_POLL_MS__` | Override the poll interval (tests use 500 ms) |
| `__NUDGE_REACHABILITY_LOCK__` | `true` blocks passive state flips (SW-cached 200s, api-client success) so tests keep a deterministic offline state |
| `__NUDGE_SYNC_RETRY_DELAYS_MS__` | Replace the `[2s, 10s, 30s]` backoff with a test-friendly array |

The `OfflineBanner` component reads `getReachable()` + subscribes to changes; it is mounted once in `Layout.jsx` and renders across the whole app.

The same flag is TanStack Query's online state (`onlineManager`): the browser's `online` / `offline` events no longer drive it, and the app starts offline until the server answers (`startReachability`, called from `main.jsx`; an `online` event asks the server at once). This matters when the network is up and the server is not: the service worker then answers `/api/` reads from its cache, and a refetch would put that copy over the queued changes. So while the server is unreachable a query that already has data does not refetch (`networkMode: 'online'`); one with nothing yet still fetches (`'always'`) and may take the copy. `NudgeQueryClient` (`query/queryClient.js`) picks the mode per render unless the query sets one; `['me']` is always `'always'` so the session starts. Mutations are `'always'`: `useOfflineMutation` queues them. When the server answers, TanStack refetches the stale queries (`refetchOnReconnect`). A screen with nothing saved shows `OfflineLockedPlaceholder` once its retries fail (`QueryHandler`, the dashboard, the inventory).

### Online edits: preconditions (412)

Edits and deletes happen online only, and carry the `updated_at` the screen read as `If-Unmodified-Since`. The `OptimisticLockingMixin` in `apps/core/mixins.py` inspects it on every `PATCH`/`PUT`/`DELETE`. If the header's timestamp is older than the target row's `updated_at` (at 1-second resolution), the response is `412 Precondition Failed` with:

```json
{
  "error": "conflict",
  "current": { …serialised resource… }
}
```

Migrations `routines/0009` and `routines/0010` add `updated_at` to `RoutineEntry` and `StockConsumption`; `users/0003` adds `settings_updated_at` to `User`. Resources that already had `updated_at` (Routine, Stock, StockLot) are locked via that field directly.

The api client turns the 412 into a `ConflictError`. `useOfflineMutation` undoes the optimistic update and invalidates every query, so the screen reloads the current version; the caller shows *Someone else changed this meanwhile. The current version is loaded; try again.* (`errorToastMessage` in `utils/errors.js`, as a toast or the form's error). The user's next save carries the fresh `updated_at` and goes through. There is no merge dialog: nothing queued can meet a 412.

### Bottle level: the latest reading wins

A bottle's level (`OpenContainer.level`) is the reading taken last, by the clock of the device that took it, not the one that reaches the server last. Each level write carries `client_created_at`; the bottle keeps `level_set_at`, the time of the reading it shows. A reading older than that answers `409 {"code": "level_outdated"}` and changes nothing: online the gauge goes back and a toast says *Not saved: a newer level was set for this bottle.*; a queued one ends in the pending list with the same reason. A reading of the same time or later is taken. A label change does not touch `level_set_at`.

Every client time (`validate_client_created_at`) is capped at the server's now, so a device whose clock runs ahead cannot store a future reading that would refuse every later one; a time further off than `OFFLINE_MAX_CLIENT_TIMESTAMP_SKEW_SECONDS` is refused as before.

### Idempotency middleware

`apps/idempotency/middleware.py` scopes stored responses by `(user, Idempotency-Key)` so the sync worker's retries are safe: if the original request reached the backend but the response never made it back to the client, the replay returns the stored response instead of executing the view again.

- Scope: mutations (`POST`/`PATCH`/`PUT`/`DELETE`) on paths starting with `/api/`. GETs pass through.
- Key length limit 64 characters; oversized or missing headers are silently skipped.
- **Reserve first** (T065): the `(user, key)` row is created as `in_progress` before the view runs, and the unique constraint lets exactly one of two concurrent requests run it. The other gets the stored response once the first has finished, or `409 {"error": "in_progress"}` with `Retry-After: 1` while it is still running; the sync worker backs off and resends the same key (T064). `Retry-After` is exposed through CORS (`CORS_EXPOSE_HEADERS`).
- Body hash is compared against the stored one — replaying with a mutated body returns 422 to surface the misuse, whether the first request is running or done.
- Only 2xx responses are stored. On a 4xx, a 5xx or an exception the reservation is deleted, so a retry runs the view again (after fixing the cause, restocking, re-authenticating…).
- A reservation older than 15 minutes belongs to a request whose worker died; the next request with the key takes it over. Two windows remain by design: a worker killed after its view committed but before the row was completed leaves a reservation that, 15 minutes later, lets the view run again (before T065 the replay re-ran at once); and a request running longer than 15 minutes (impossible under gunicorn's 30 s timeout, possible under `runserver`) can be taken over.
- Records are kept 7 days, purged daily by `apps.idempotency.tasks.cleanup_idempotency_records` on the Celery beat schedule.

### See also

- Source files: `frontend/src/hooks/useOfflineMutation.js`, `frontend/src/offline/queue.js`, `frontend/src/offline/sync.js`, `frontend/src/offline/reachability.js`, `frontend/src/offline/rollbacks.js`, `frontend/src/components/PendingBadge.jsx`, `frontend/src/utils/errors.js`, `backend/apps/core/mixins.py`, `backend/apps/routines/serializers.py` (`validate_client_created_at`), `backend/apps/idempotency/middleware.py`.
- E2E coverage: `e2e/tests/offline-read.spec.js`, `e2e/tests/offline-mutations.spec.js`, `e2e/tests/offline-sync.spec.js`, `e2e/tests/offline-server-down.spec.js`, `e2e/tests/containers.spec.js` (the latest reading, both orders), `e2e/tests/routines.spec.js` (an edit overtaken in another tab).

---

## Docker setup

### Production (`docker-compose.yml`)

Five containers on a shared bridge network (`nudge_net`):

| Service | Image | Exposed port |
|---------|-------|-------------|
| db | postgres:17-alpine | — (internal only) |
| redis | redis:8-alpine | — (internal only) |
| backend | `./backend` Dockerfile | — (internal :8000) |
| celery | `./backend` Dockerfile (worker) | — |
| beat | `./backend` Dockerfile (scheduler, one instance) | — |
| frontend | `./frontend` Dockerfile (multi-stage) | 80 |

The frontend Dockerfile is multi-stage:
1. **builder** — Node 24, runs `npm run build`, produces `dist/`
2. **prod** — nginx:alpine, serves `dist/` and proxies `/api/` to `backend:8000`

The backend Dockerfile uses Python 3.14-slim with a non-root user (`appuser`, uid 1001). `collectstatic` runs at image build time (baked into the image). The entrypoint runs `migrate` and `ensure_admin` before handing off to Gunicorn. Gunicorn options that must hold whatever command a compose file passes live in `backend/gunicorn.conf.py`, which Gunicorn loads from its working directory: it disables the `gunicornc` control socket, which cannot be created in the read-only container.

### Development (`dev/docker-compose.yml`)

Identical services but with **bind mounts** (`../backend:/app`, `../frontend:/app`) instead of COPY builds. Live reloading works out of the box — Django's `runserver` and Vite's dev server both watch the mounted source trees.

Exposed to localhost:

| Service | Port |
|---------|------|
| PostgreSQL | 5432 |
| Redis | 6379 |
| Django runserver | 8000 |
| Vite dev server | 5173 |

---

## Testing

### Backend

- **Framework**: Django's built-in `unittest` + `coverage.py`
- **Coverage**: 99%
- **Run**: `docker compose -f dev/docker-compose.yml exec backend python manage.py test`

### Frontend

- **Framework**: Vitest + React Testing Library + MSW (Mock Service Worker)
- **Coverage**: ≥90% (enforced via thresholds in `vitest.config.js`)
- **Run**: `docker compose -f dev/docker-compose.yml exec frontend npm test`
- **With coverage**: `docker compose -f dev/docker-compose.yml exec frontend npm run test:coverage`

---

## Linting & formatting

### Backend — ruff

[ruff](https://docs.astral.sh/ruff/) handles both linting and formatting. Configuration lives in `backend/pyproject.toml`:

- Line length: 120
- Rules: `E` (pycodestyle errors), `F` (pyflakes), `W` (warnings), `I` (isort)
- Migrations are excluded from line-length checks

```bash
docker compose -f dev/docker-compose.yml exec backend ruff check .
docker compose -f dev/docker-compose.yml exec backend ruff format --check .
```

### Frontend — ESLint 10 + Prettier

ESLint 10 with flat config (`frontend/eslint.config.js`):

- Plugins: `react-hooks` (recommended rules), `react-refresh`
- Browser globals enabled

Prettier handles code formatting (configured in `frontend/.prettierrc`).

```bash
docker compose -f dev/docker-compose.yml exec frontend npx eslint src/
docker compose -f dev/docker-compose.yml exec frontend npm run format:check
```

### Pre-commit hook

A git pre-commit hook runs ruff, ESLint, and Prettier inside the dev Docker containers, blocking the commit if any check fails.

```bash
bash scripts/install-hooks.sh   # one-time setup
```

---

## CI / CD

### `ci.yml` — runs on every push to `main`, every PR, and on release

1. **test-backend** — Python 3.14, spins up PostgreSQL 17 + Redis 8 as services, runs ruff (check + format), then `python manage.py test` with coverage. Uploads report to Codecov (flag: `backend`).
2. **test-frontend** — Node 24, runs ESLint (`--max-warnings 0`), Prettier check, then `npm run test:coverage`. Uploads coverage to Codecov (flag: `frontend`).
3. **build-backend** — Docker multi-arch build (`linux/amd64` + `linux/arm64`), pushed to `cibrandocampo/nudge-backend`. Requires both test jobs to pass.
4. **build-frontend** — Same, pushed to `cibrandocampo/nudge-frontend`.

Tags: `latest` on main, `stable` + `X.Y.Z` on release.

### `weekly-rebuild.yml` — runs every Monday at 06:00 UTC

Rebuilds both images from scratch (`no-cache: true`) to pick up upstream base-image
security patches and `~=`-compatible dependency upgrades. No tests are run because
the code itself hasn't changed — only transitive dependencies get updated. The CI
pipeline already gates every code change with the full lint + test suite.

### `sync-disposable-email-domains.yml` — runs every Monday at 06:30 UTC

Fetches the canonical [`disposable-email-domains`](https://github.com/disposable-email-domains/disposable-email-domains)
blocklist (CC0-1.0) and, if it differs from the bundled
`backend/apps/users/disposable_email_domains.txt`, opens a PR with the
diff. The PR is the only gate: each upstream change is reviewed before
landing on `main`, so builds remain deterministic and an unexpected
upstream commit can't auto-ship to production. The first PR migrates the
bundled file from the curated subset to the full upstream mirror —
subsequent PRs are small diffs against upstream. A sanity check aborts
the sync if the fetched file has fewer than 1000 lines (the real list is
~4500), so a partial / failed fetch can't silently empty the blocklist.

---

## Dependency versioning strategy

- **Python** (`requirements.in`): `~=X.Y` compatible release specifier states the intent (e.g., `~=5.0` accepts `5.0.1`, `5.0.2` but not `5.1`). `requirements.txt` pins every package with hashes, and is the only thing images and CI install.
- **npm** (`package.json`): `~X.Y` tilde prefix. Allows patch-only upgrades within the same minor version (e.g., `~18.3` accepts `18.3.5` but not `18.4.0`).

The weekly rebuild picks up new npm patch versions and base images. Python versions only change when the lockfile is regenerated with `make lock` (see `docs/development.md`).

---

## Key architectural decisions

| Decision | Rationale |
|----------|-----------|
| Refresh token in an httpOnly cookie, access token in memory (v2.10) | A script injected into the page cannot read either. A token rotated seconds ago is accepted once more in its session, so a refresh cut off halfway does not sign the user out; a sign-out revokes the whole session |
| Celery + Redis over APScheduler | See [Celery vs APScheduler](#celery-vs-apscheduler) below. |
| Celery beat (5 min) over cron | No host cron to set up: the scheduler is one more service in the compose file (`beat`, exactly one instance), and sub-minute precision is not needed. See note below on scaling. |
| NotificationState model | Prevents duplicate pushes without requiring atomic distributed locks |
| FEFO for stock | Reduces waste by consuming soonest-to-expire lots first; `NULL` expiry treated as ∞ |
| No external UI framework | Minimal bundle size for a PWA; the app is content-light |
| Accounts managed in the app, not in Django Admin | The rules (one sign-in method, last administrator, sessions revoked) live in one place, and it works from the phone. Django Admin stays for looking at the data and correcting it |
| Monorepo | Simplifies Docker build context passing and keeps CI straightforward |

### Celery vs APScheduler

APScheduler was considered as a lighter-weight alternative — it would remove
Redis from the periodic-task path and run the scheduler in-process. We picked
Celery anyway. Reasons, in order of weight:

1. **We need a task queue, not just a scheduler.** Push delivery via
   `pywebpush` is slow, network-bound I/O that fails in interesting ways
   (410 Gone, 429, transient 5xx). Celery gives us per-task retries with
   backoff, acks-late semantics, and configurable worker concurrency out of
   the box. APScheduler only fires jobs — retry, concurrency control and
   dead-lettering would have to be built on top.

2. **Periodic and ad-hoc tasks share one runtime.** Beyond the 5-minute
   `check_notifications` sweep, we already enqueue ad-hoc jobs:
   `send_scheduled_test` (countdown=5min, triggered from `POST
   /api/push/test/scheduled/`) and `cleanup_idempotency_records`. With
   Celery both live in the same worker pool. With APScheduler we'd either
   run scheduled + ad-hoc through two different mechanisms or build our
   own job-submission API.

3. **Process isolation from the web tier.** Celery runs in its own
   container, so a slow push batch can't block gunicorn request handlers.
   APScheduler's `BackgroundScheduler` typically lives inside the Django
   process; running it standalone means writing process management
   ourselves.

4. **Crash recovery via Redis.** Queued tasks survive a worker restart
   because they're held in Redis until acked. APScheduler can persist jobs
   to a SQLAlchemy/Redis jobstore, but it's extra configuration and the
   semantics (especially around missed runs and `coalesce`) are subtler
   than Celery's "the broker holds it until someone acks".

5. **Marginal operational cost.** Redis is a single extra container in the
   compose stack. Given (1)–(4), the tradeoff favours Celery even at our
   small scale. If we ever needed to drop Redis to save resources on the
   NAS, APScheduler would be a reasonable fallback for the periodic side
   — but we'd still need *something* queue-shaped for push retries.

---

## Security notes

### CORS

CORS is configured via the `CORS_ALLOWED_ORIGINS` environment variable (comma-separated
list of allowed origins). There is **no wildcard option** — origins must always be
whitelisted explicitly.

In development (`DEBUG=True`) the allowed origins are hardcoded to
`http://localhost:5173` and `http://127.0.0.1:5173`.

In production, set `CORS_ALLOWED_ORIGINS` in your `.env` to match the domain the
frontend is served from (e.g. `https://nudge.example.com`).

### Celery worker + Beat

Two containers from the backend image: `celery` runs the worker (tasks only)
and `beat` runs the scheduler (`celery -A nudge beat`), which sends the
periodic tasks — `check_notifications` every 5 minutes, the daily regulatory
sync, the cleanups.

Until 2026-11 Beat ran embedded in the worker (`-B`), chosen for simplicity at
this scale. It failed in a way that choice could not see: the embedded
scheduler died (`sqlite3.OperationalError: locking protocol` from its schedule
store) while the worker stayed up, so the container looked healthy and every
scheduled job had silently stopped. In its own container a dead scheduler
exits, and `restart: unless-stopped` brings it back; its healthcheck also turns
unhealthy if the schedule file stops being rewritten.

- **Exactly one Beat.** Never scale `beat`, and never add `-B` to the worker:
  a second scheduler sends every periodic task twice.
- **Schedule store.** `nudge.celery.DumbDbmScheduler` (`CELERY_BEAT_SCHEDULER`)
  keeps Celery's persistent schedule in `dbm.dumb` files on `/tmp`, instead of
  the `dbm.sqlite3` that `shelve` picks by default since Python 3.13 — the store
  behind that crash.

### Security headers

The frontend nginx sends its own security headers on everything it serves (the SPA
and its assets): a strict `Content-Security-Policy`, `X-Content-Type-Options`,
`Referrer-Policy`, `X-Frame-Options` and `Permissions-Policy`. They live in
`frontend/nginx-security-headers.conf`, included per location in `nginx.conf` —
not at `server` level, so the `/api/` and `/admin/` proxies keep Django's own headers.
The reverse proxy in front (e.g. Synology DSM's nginx, Traefik, Caddy) still handles
HTTPS termination.

The CSP allows only same-origin resources: no inline `<script>`/`<style>` or `style=""`
markup (React style props are fine — they go through the CSSOM), images from `'self'`
and `data:`, and WebAssembly through `'wasm-unsafe-eval'`, which the barcode scanner's
zxing-wasm decoder needs to compile (it does not allow `eval()` of JavaScript).

`vite preview` reads the same include and serves the same headers, so the E2E spec
`e2e/tests/csp.spec.js` (the `chromium-preview` project) fails on any CSP violation
before it reaches production.

### VAPID keys

The VAPID keys (`VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`) are read from environment
variables and passed directly to `pywebpush`. If the keys are present but malformed,
push notifications will fail silently at runtime.

For a more defensive setup, consider adding startup validation in `settings.py` (e.g.
checking Base64url length and format). This is not currently implemented because the
keys are set once during initial deployment and rarely change.

### Scaling considerations

The current schema has no composite indexes beyond Django's defaults. With fewer than
100 users this is fine — PostgreSQL's planner prefers sequential scans on small tables.

If the project scales beyond ~1 000 users, consider adding:

```python
class Meta:
    indexes = [
        models.Index(fields=['user', 'is_active'], name='routine_user_active_idx'),
    ]
```

This would speed up the `check_notifications` task, which filters
`Routine.objects.filter(user=..., is_active=True)` for every active user.
