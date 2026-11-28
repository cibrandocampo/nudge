# Regulatory product data (generic model, CIMA today)

## Context

Every stock that carries a Spanish GTIN already knows *which* medicine it is:
`gtin-and-default-lot-quantity.md` made the GTIN a field of `Stock`, and a
Spanish medicine GTIN embeds the **Código Nacional (CN)**:

```
GTIN 0 847000 728514 4
       └ ES ┘ └ CN ┘ └ check digit
```

The CN is the key of **CIMA**, the public REST API of the Spanish medicines
agency (AEMPS, `https://cima.aemps.es/cima/rest/`): no authentication, CORS `*`,
JSON. Verified live on 2026-11-09/10 against the seed's own GTIN
(`08470007285144` → CN `728514`, FIASP insulin), CIMA returns:

- official name, authorisation number (`nregistro`), holder, active
  ingredients, ATC, prescription / driving flags, marketed (`comerc`);
- authorisation state as timestamps: `estado.aut`, `estado.susp`, `estado.rev`;
- **supply problems** per presentation (`psum`, `detalleProblemaSuministro`:
  type 1–12, start, expected end, active, free-text note). FIASP has one *right
  now* (since April 2025, expected end 2027) — 921 are active nationwide;
- **safety notices** per medicine (`/notas/{nregistro}`; Hidroferol has two
  about vitamin-D overdose);
- the **patient leaflet** split in 7 sections as HTML
  (`/docSegmentado/contenido/2?nregistro=…&seccion=N`), available for ~99.5 %
  of products sampled.

Today Nudge shows none of this. The user wants it on the product page, the
official name offered as the stock name, and to be **told** — by push — when
supply, marketing status, authorisation or safety information of a medicine
they hold changes.

### Principle: the data model is for the future, the code is for CIMA today

- **Data model — generic.** Neutral names (`Medicine`, `Presentation`,
  `SupplyProblem`, …), a `source` on every catalogue row, the agency's native
  codes stored beside normalised values. Nothing in a table or column name
  says CIMA. Adding an agency later adds rows, never reshapes tables.
- **Code — CIMA only, one client per agency.** `apps/regulatory/clients/aemps.py`
  is the AEMPS client: the only code that knows CIMA's URLs, field names and
  codes. `clients/types.py` defines the **standard output** every client
  returns (model terms: converted dates, normalised severity, URLs, raw
  payload) and documents the four functions a client exposes. `services.py`
  imports `clients.aemps` directly and only understands `types.py`. There is
  **no registry, no base class, no client selection**: with one agency they
  would be speculative. A second agency adds `clients/<agency>.py` and a
  one-line choice on `source`, then.
- **One boundary rule.** Outside `clients/aemps.py`, nothing reads CIMA field names
  or the `raw` payloads. Core, serializers and frontend use model columns
  only. This is what keeps the model genuinely generic.

### Facts that shape the design (all verified)

| Fact | Consequence |
|------|-------------|
| CIMA has two levels: **medicine** (`nregistro`) and **presentation** (`CN`). Several CNs (5 / 10 capsules) share one `nregistro` | Two tables, `Medicine` and `Presentation`. Leaflet and safety notices hang on the medicine; supply and marketing on the presentation |
| Supply problems are always reported **per presentation** | `SupplyProblem` belongs to a `Presentation` — what the user cares about is *their box* |
| `medicamento?cn=<cn>` returns the medicine **and** its `presentaciones[]` with each one's supply detail — **but without the problem type** (`tipoProblemaSuministro`); only `psuministro/{cn}` carries it (verified 2026-11-10) | One call per CN, plus `psuministro/{cn}` when a problem is active and `notas/{nregistro}` when `notas: true` |
| `medicamento?cn=<GTIN>` and 7-digit CN `7285144` → **204** | Only the 6-digit CN works; a typed CN is normalised |
| AEMPS: an **NTIN-coded** pack (`0847000…`) carries the CN inside its product code; a **GTIN-coded** pack (manufacturer's own GTIN) carries it only in **AI 712** of the DataMatrix, as 7 digits with check digit (T109 research §1) | The CN comes from the NTIN, else from the scanned AI 712, else from the owner typing it |
| The CN's 7th digit is the GS1 check digit of `0847000` + CN (verified on six real CNs) | A typed or scanned 7-digit CN is validated, not just truncated |
| `psuministro?cn=X` **ignores the filter** and returns all 921 rows; the path form `psuministro/{cn}` filters correctly | Only the path form is used |
| `registroCambios?fecha=` returns ~1 200 rows/day, paged by 200 | Not used: at Nudge scale (~10 users) refetching each tracked CN daily is cheaper |
| Leaflet HTML: 966 `style=""` attributes, images as `data:` URIs, no scripts | Sanitised server-side; `data:` images already pass the CSP |
| Leaflet of one medicine ≈ 110 KB of HTML before sanitising | Stored in its own table so list queries never load it |
| CIMA and its PDFs send `X-Frame-Options: DENY`; our CSP has `connect-src 'self'`, `img-src 'self' data:` | No iframe, no browser calls: the backend is the only client |
| PDF leaflet of EU-centralised products redirects to a 1 MB EMA document | The in-app sectioned HTML is the primary format; the CIMA page is the fallback link |
| Timestamps are epoch ms at **Europe/Madrid midnight** | Converted as Madrid dates, never as UTC instants |
| CIMA texts are Spanish only | Our labels translate; agency text is shown verbatim, tagged with its language |

## Decisions confirmed with user

| Topic | Decision |
|-------|----------|
| Genericity | **Generic data model, CIMA-only code** (see the principle above) |
| Data model | A catalogue of medicines / presentations holding **only those linked to a Nudge stock** — not a mirror of CIMA |
| Supply level | Supply problems always belong to a **presentation** |
| Name | Offered **only the first time** a stock gets a national code. A **"Refresh info"** button on the product page re-fetches and offers it again |
| Offered name | The **medicine name as CIMA writes it** — upper case, no pack size: `FIASP 100 UNIDADES/ML PUMPCART SOLUCION INYECTABLE EN CARTUCHO` |
| Refresh button | **Owner only**. Guests see the data, never the button nor the name offer |
| Manual code | **Yes**: optional "CN" field in the stock form (owner only) |
| CN from the scan | **Yes**: a scanned AI 712 sets the stock's CN, with the same reconcile rules as the GTIN (blank → filled silently; different → confirmation modal). Needed for GTIN-coded Spanish packs |
| Leaflet | **In-app HTML by sections** (feels native, works offline once loaded); CIMA link as fallback |
| Push events | **Every supply change** (start, type change, expected-end change, resolution), **new safety notice**, **marketing stopped / resumed**, **authorisation suspended / revoked / reinstated** |
| Push timing | One digest per user per day, at the user's existing **`daily_notification_time`**, as its own notification |
| Inventory | Active regulatory problems also appear in the **inventory alert banner** and the **"Attention" filter** |
| Photos | **Out** — no value |
| Plan shape | **One plan, three phases**: (1) link + data on product page + daily refresh, (2) leaflet, (3) change detection + push + inventory |

## Design proposal

### 1. Shape

```
 User ─1:N─ Stock ─N:1─▶ Presentation ─N:1─▶ Medicine ─1:1─ MedicineLeaflet   (phase 2)
                              │ 1                │
                              │                  └─N:M─ SafetyNotice
                              ├─N─ SupplyProblem
                              └─N─ RegulatoryEvent ─1:N─ EventDelivery ─N:1─ User   (phase 3)

 services.py (agency-neutral) ──▶ clients/types.py ◀── clients/aemps.py (the only code that knows CIMA)
```

App: `apps/regulatory`. **Columns vs `raw`**: a column exists only for what the
code queries, diffs or shows; everything else CIMA returns stays in `raw`, so
the next iteration (holder, driving warning, prescription…) is a change in
`clients/aemps.py` that fills a new column from the stored `raw` — no refetch.

### 2. The AEMPS client (`apps/regulatory/clients/aemps.py`)

| Function | Does |
|----------|------|
| `code_from_gtin(gtin) → cn \| None` | `0847000` + CN + check digit → `gtin[7:13]`; anything else → `None` |
| `normalize_code(text) → cn \| None` | `728514`, `7285144`, `728514.4` (the printed form) → `728514`. Whether the 7th digit is a verifiable check digit is settled in T109; if it is, a wrong one is rejected |
| `fetch(cn) → PresentationData \| NotFound` | `GET medicamento?cn=` → medicine + the matching `presentaciones[]` entry; `GET psuministro/{cn}` when that entry has an active problem (the only call that returns its type); `GET notas/{nregistro}` when `notas: true`. 204, or a CN absent from `presentaciones[]` → `NotFound` |
| `fetch_leaflet(nregistro) → [sections] \| None` *(phase 2)* | `docSegmentado/contenido/2` for each section listed by `docSegmentado/secciones/2` |

Plus constants: `SOURCE = "aemps"`, `DISPLAY_NAME = "AEMPS (CIMA)"`,
`LANGUAGE = "es"`, the attribution text.

- **Outputs** are the `clients/types.py` dataclasses (framework-free, like
  `apps/routines/exceptions.py`) with normalised values — Madrid dates,
  severity, `agency_url`, `leaflet_url` — and the raw payloads to store.
- **Active supply problem** ⇔ the presentation's `psum` is true **and**
  `detalleProblemaSuministro.activo` is true.
- **Authorisation**: `estado.rev` → revoked, else `estado.susp` → suspended,
  else authorised. T109 checks against real suspended / revoked medicines that
  a lifted suspension really removes `estado.susp` (the "reinstated" event
  depends on it).
- **Polite client**: one `requests.Session`, explicit connect/read timeouts, a
  generic `User-Agent` naming the app (no personal data), a small delay between
  calls, no parallelism. Network errors and 5xx raise; malformed payloads raise
  a dedicated error instead of storing half data.
- **Two separate switches.** Parsing codes (`code_from_gtin`,
  `normalize_code`) is pure and **always** works. Only the network is gated:
  `REGULATORY_FETCH_ENABLED` (false in CI and E2E) makes `fetch` /
  `fetch_leaflet` refuse to run. Otherwise disabling the network would break
  the CN field validation in E2E.

### 3. Supply problems: native type + normalised severity

CIMA describes each problem by a **type (1–12)** whose text says what to do.
The model stores it verbatim (`native_type`) plus a **normalised `severity`**
(`warning` / `danger`) computed in `clients/aemps.py`; the banner, colours and digest
use only `severity`. Labels are translated per `(source, native_type)`
(`regulatory.supply.aemps.4`); the verbatim note is shown beside them; an
unknown type falls back to a generic label + CIMA's text.

Mapping (from the observed `observ` texts; the official meaning of each type,
and type 8, is confirmed against AEMPS documentation in T109):

| Type | Observed CIMA text | severity |
|------|--------------------|----------|
| 1 | "Consultar Nota Informativa" | danger |
| 2 | "Suministro sólo a hospitales" | warning |
| 3 | "El médico prescriptor deberá determinar la posibilidad de utilizar otros tratamientos…" | danger |
| 4 | "Desabastecimiento temporal" | danger |
| 5 | "Existe/n otro/s medicamento/s con el mismo principio activo y para la misma vía…" | warning |
| 6 | "Existe/n otro/s medicamento/s con los mismos principios activos y para la misma vía…" | warning |
| 7 | "Se puede solicitar como medicamento extranjero" | danger |
| 8 | (not observed) | danger |
| 9 | "…distribución controlada…" | warning |
| 10 | "…unidades por comercialización excepcional. En un idioma diferente al castellano" | warning |
| 11 | "Existen tratamientos alternativos no sujetos a prescripción" | warning |
| 12 | "…distribución controlada a hospitales" | warning |

A severity changed in code reaches stored rows at the next fetch, because
`apply_presentation` rewrites the active problem.

### 4. Data model

**`Stock`** — new fields:

| Field | Type | Notes |
|-------|------|-------|
| `national_code` | `CharField(20)`, blank | **User data and source of truth** for the link |
| `national_code_source` | `CharField(16)`, blank | `"aemps"` when `national_code` is set; blank otherwise |
| `presentation` | FK → `Presentation`, null, `SET_NULL`, `related_name="stocks"` | **Derived** from the two fields above. If a presentation is pruned, the stock keeps its code and relinks at the next sync |
| `name_offer_pending` | `BooleanField(default=False)` | See §5 for exactly when it is set and cleared |

Rules for `national_code` (serializer, owner writes only):

1. An NTIN from which `code_from_gtin` derives a CN **wins**: the CN is stored
   and the field is read-only in the form.
2. Otherwise a CN given in the write — typed by the owner, or sent by the
   frontend from a scanned AI 712 — is accepted when the GTIN yields none
   (empty or a manufacturer GTIN); it is normalised with `normalize_code` and
   rejected if invalid (a wrong 7th digit included). The backend cannot tell a
   typed CN from a scanned one, and does not need to.
3. Clearing a Spanish GTIN **keeps** the derived CN (the product has not
   changed); the owner can clear the CN explicitly.

**`Medicine`** — the authorised medicine:

| Field | Type | FIASP example |
|-------|------|---------------|
| `source`, `code` | `CharField`, **unique together** | `aemps`, `nregistro` `"1161160012"` (alphanumeric ones exist: `"BE114572"`) |
| `name` | `CharField(500)` | `FIASP 100 UNIDADES/ML PUMPCART SOLUCION INYECTABLE EN CARTUCHO` — the offered name |
| `authorized_on`, `suspended_on`, `revoked_on` | `DateField`, null | `estado.aut / susp / rev`. `status` (`authorised` / `suspended` / `revoked`) is a computed property |
| `agency_url` | `URLField(500)`, blank | Public CIMA page of the medicine — the "view on CIMA" link, so nothing reads `raw` for it |
| `raw` | `JSONField` | Full CIMA payload |
| `fetched_at` | `DateTimeField` | Last successful fetch |

**`MedicineLeaflet`** *(phase 2)* — kept apart so that no list query ever
loads ~100 KB of HTML through a join:

| Field | Type | Notes |
|-------|------|-------|
| `medicine` | OneToOne → `Medicine`, `CASCADE`, `related_name="leaflet"` | |
| `sections` | `JSONField` | `[{"key": "1", "title": "Qué es Fiasp…", "html": "<p>…"}]`, already sanitised; empty list when CIMA has no sections |
| `source_url` | `URLField(500)`, blank | CIMA HTML/PDF of the leaflet, the fallback link |
| `fetched_at` | `DateTimeField` | |

**`Presentation`** — the concrete pack:

| Field | Type | FIASP example |
|-------|------|---------------|
| `source`, `code` | **unique together** | `aemps`, CN `"728514"` |
| `medicine` | FK → `Medicine`, **null**, `PROTECT`, `related_name="presentations"` | Empty while `pending`: the medicine is unknown until the first fetch |
| `name` | `CharField(500)` | `…EN CARTUCHO, 5 cartuchos de 1,6 ml` |
| `marketed` | `BooleanField`, null | `comerc` of the presentation |
| `supply_severity` | choices, null | Severity of the **active** problem, denormalised so the stock list needs no extra query |
| `fetch_status` | `pending` / `ok` / `not_found` / `error` | |
| `last_error` | `TextField`, blank | |
| `fetched_at` | `DateTimeField`, null | **`null` ⇔ no baseline yet**: the first fetch never emits events |
| `last_attempt_at` | `DateTimeField`, null | Refresh throttling and orphan pruning |
| `raw` | `JSONField` | CIMA's entry for this presentation |

**`SupplyProblem`** — current and past:

| Field | Type | FIASP example |
|-------|------|---------------|
| `presentation` | FK, `CASCADE`, `related_name="supply_problems"` | 728514 |
| `native_type` | `CharField(16)` | `"1"` — text, so no format is imposed on future sources |
| `severity` | `warning` / `danger` | `danger` |
| `note` | `TextField`, blank | `observ` verbatim (contains the AEMPS note URL; the frontend linkifies plain text, never HTML) |
| `started_on`, `expected_end_on` | `DateField`, null | 2025-04-10, 2027-02-28 |
| `first_seen_at` | `DateTimeField`, auto | |
| `resolved_at` | `DateTimeField`, null | **`null` ⇔ active.** CIMA does not report the end: it is when Nudge stopped seeing it |

At most one active problem per presentation (`UniqueConstraint` on
`presentation` where `resolved_at IS NULL`). CIMA gives problems no id: "the
same problem" is the active one; a type or expected-end change updates that row
and the change history lives in `RegulatoryEvent`.

**`SafetyNotice`**:

| Field | Type | Hidroferol example |
|-------|------|--------------------|
| `source`, `reference` | **unique together** | `aemps`, `"MUH (FV), 03/2026"` (`referencia`; uniqueness verified on the fixtures in T109, `url` as fallback key) |
| `native_kind` | `CharField(16)` | `"1"` (`tipo`) |
| `title` | `TextField` | "La AEMPS recuerda cómo evitar errores de medicación por sobredosificación con vitamina D" |
| `url` | `URLField(500)` | aemps.gob.es/informa/… |
| `published_on` | `DateField` | 2026-09-16 |
| `medicines` | M2M → `Medicine`, `related_name="safety_notices"` | One notice covers all Hidroferol medicines |
| `first_seen_at` | `DateTimeField`, auto | |

**`RegulatoryEvent`** *(phase 3)*:

| Field | Type | Notes |
|-------|------|-------|
| `presentation` | FK, `CASCADE`, `related_name="events"` | A notice added to a medicine yields one event per tracked presentation of it (the digest de-duplicates, §9) |
| `kind` | choices | `supply_started`, `supply_changed`, `supply_resolved`, `safety_notice_added`, `marketing_stopped`, `marketing_resumed`, `authorization_suspended`, `authorization_revoked`, `authorization_reinstated` |
| `payload` | `JSONField` | `{"before": …, "after": …}` in model terms (severity, native type, dates, notice reference) — never raw CIMA fields |
| `detected_at` | `DateTimeField` | Index (`presentation`, `detected_at`) for the history |

**`EventDelivery`** *(phase 3)*:

| Field | Type | Notes |
|-------|------|-------|
| `event` | FK, `CASCADE` | |
| `user` | FK, `CASCADE` | Owner or `shared_with` of a linked stock **at detection time** |
| `stock` | FK, `CASCADE` | Lets the push open `/inventory/{id}` (`data.stock_id`) |
| `delivered_at` | `DateTimeField`, null | `null` ⇔ pending for the digest |
| `created_at` | `DateTimeField`, auto | Undelivered rows (users without push) expire after 30 days |

`unique(event, user)` — no double notice for a user with two stocks of the
same code. Index (`user`, `delivered_at`).

**Orphans**: presentations no stock references stop being fetched, so their
`last_attempt_at` freezes; after 30 days the daily task deletes them, and their
medicine when it has no presentation left. No extra field.

### 5. Linking, fetching and the name offer (phase 1)

1. **Owner writes** (`StockViewSet.perform_create` / `update`): when `gtin` or
   `national_code` changed, `services.link_stock(stock)` applies the §4 rules,
   `get_or_create`s `Presentation(source, code)` and links it (no code →
   unlink).
2. **`name_offer_pending` is set** when an owner write gives the stock a
   national code it did not have (or a different one), by "Refresh info", and
   by the backfill command (an existing stock getting its code for the first
   time). It is **never** set by the daily task relinking a pruned
   presentation. It is **cleared** when the owner answers, when the official
   name already equals the stock name, and when the fetch ends `not_found`.
3. Presentation without baseline → enqueue `fetch_presentation` via
   `transaction.on_commit`. The user's write **never** waits for CIMA.
4. `fetch_presentation` (first Celery task with retries in the repo:
   `autoretry_for` the client's network error (`UpstreamUnavailable`), backoff, bounded retries, time
   limit) calls `aemps.fetch` and `services.apply_presentation(presentation,
   data)` inside `transaction.atomic()`, **locking the presentation row**
   (`select_for_update`) so a refresh and the daily task can never apply the
   same change twice.
5. **Background writes never touch `Stock.updated_at`.** Linking from the
   daily task or the backfill uses `QuerySet.update()`; otherwise every
   background relink would make queued offline edits fail with 412
   (`OptimisticLockingMixin`).
6. **Daily refresh** (phase 1, state only): beat entry `sync-regulatory-data`
   at a fixed time — `crontab` 03:00 UTC, before any user's morning digest
   (the existing cleanups use intervals, but here the time of day matters).
   It links stocks that have a code but no presentation, fetches every
   presentation a stock references, and prunes orphans. One failure is
   recorded on its presentation and never stops the run. Phase 3 adds change
   detection to the same task; because the data is refreshed daily from
   phase 1, the first diff after phase 3 compares against yesterday, not
   against weeks-old state.
7. Existing stocks with a Spanish GTIN are linked by a management command run
   at deploy. It never notifies.

### 6. API

| Endpoint | Who | Purpose |
|----------|-----|---------|
| `StockSerializer.regulatory` (read-only, list and detail) | owner + guests | Compact summary via `select_related("presentation__medicine")` with `raw` deferred: `source`, `code`, `official_name`, `fetch_status`, `fetched_at`, `marketed`, `status`, `supply_severity`, `name_offer_pending` (owner only), `attribution` |
| `GET /api/stock/{id}/regulatory/` | owner + guests | Full detail: supply problems (active + past), safety notices, `agency_url`, events (phase 3) |
| `POST /api/stock/{id}/regulatory/refresh/` | owner | Enqueue a fetch (+ leaflet in phase 2), set the name offer; `202`. Skips the call if attempted under a minute ago |
| `POST /api/stock/{id}/regulatory/name-offer/` `{accept}` | owner | Atomically rename to the official name (accept) and clear the flag |
| `GET /api/stock/{id}/leaflet/` (phase 2) | owner + guests | Sanitised sections, or `source_url` when there are none |

- Owner-only actions are added to the `IsOwner` tuple in
  `StockViewSet.get_permissions` (today it only covers update / partial update
  / destroy; custom actions get `IsAuthenticated` + queryset visibility).
- The stock list stays at its query budget (`BUDGET_STOCK_LIST = 8`): joins
  only, thanks to `supply_severity` being denormalised; `raw` columns are
  deferred so the list payload does not carry CIMA JSON.

### 7. Frontend

- **Product page** (`StockDetailPage`): a "Medicine information" section after
  the header card, rendered only for stocks with a national code:
  official name · "Source: AEMPS (CIMA) · updated on …" · status chips (supply,
  marketing, authorisation) · active supply problem with its translated type,
  the verbatim note (with its `lang`), dates and link · past problems · safety
  notices · leaflet (phase 2) · **"Refresh info"** (owner, online-only like
  pin) · states for `pending` ("Consulting AEMPS…"), `not_found`, `error`.
- **Waiting for the fetch.** While `fetch_status` is `pending` the stock query
  polls (React Query `refetchInterval`, a few seconds, stopping after about a
  minute or when the status changes). Without it the user would not see the
  data — nor the name offer — until a manual reload. With fetching disabled
  (E2E) the poll gives up and the section stays in its pending state.
- **Name offer**: when `name_offer_pending`, owner, online and the fetch is
  `ok`, reuse `StockValuesConfirmModal` with a `name` field label and an intro
  prop of its own (today's copy talks about lots). Offline, the offer waits.
- **Stock form**: optional "CN" field (owner), `type="text" inputMode="numeric"`;
  shown derived and read-only when the GTIN is Spanish. Normalisation and
  validation happen in the backend; the form shows the serializer's error.
- **CN from the scan**: `parseGs1` already returns `nhrn: {ai, value}`. When
  `ai === '712'` and the GTIN is not an NTIN, `reconcileStockFromLot` treats
  the CN like the GTIN: a blank `national_code` is filled silently, a
  different one goes to `StockValuesConfirmModal` (field label "CN"). Compared
  on the 6 canonical digits, so `7285144` and `728514` are the same CN. The
  PATCH that writes it links the stock and raises the name offer, as any owner
  write does.
- **Leaflet (phase 2)**: accordion of the sections (existing pattern: button
  with `aria-expanded` + chevron), loaded on demand, persisted by the React
  Query cache so it reads offline; CIMA link.
- **Inventory (phase 3)**: `utils/stockAlerts.js` gains supply / not-marketed /
  suspended-revoked labels driven by `supply_severity`, `marketed`, `status`;
  `needsAttention` includes them. Safety notices stay out of the banner (news,
  not an ongoing state): push + product page.
- **Service worker**: notification click opens `/inventory/{id}` when
  `data.stock_id` is present (today it only understands `routine_id`).
- i18n keys in en / es / gl (flat dotted keys).

### 8. Leaflet sanitising (phase 2)

Server-side with `nh3` and a strict allowlist: text structure (`p`, `br`,
`strong`, `em`, `b`, `i`, `u`, `sub`, `sup`, lists, tables with
`colspan`/`rowspan`, headings), `img` only with `src` `data:image/*`, `a` only
with `http(s)` `href` (+ `rel="noopener noreferrer"`). **Every `style`, `class`,
`id`, event handler and unknown tag is dropped.** The sanitiser is
agency-neutral (`sanitize.py`). The frontend renders the stored HTML as-is;
tests assert `<script>`, `on*=`, `javascript:` and `style=` never survive, and
`csp.spec.js` covers the page. The leaflet is fetched when its medicine is new,
when it is older than 30 days (daily task), and by "Refresh info".

### 9. Change detection and digest (phase 3)

- **Diff** in `apply_presentation` (agency-neutral): compares stored state with
  the fetched data and emits `RegulatoryEvent`s:
  `supply_started`, `supply_changed` (type or expected end; **not** a
  note-text-only edit), `supply_resolved`, `safety_notice_added`,
  `marketing_stopped`, `marketing_resumed`, `authorization_suspended`,
  `authorization_revoked`, `authorization_reinstated`.
- **Baseline rule**: a presentation's first fetch never emits events.
  Deliveries are created at detection time for the owner + `shared_with` of
  every stock linked to the presentation — so linking a stock to an
  already-tracked presentation never replays its past events either.
- **Digest**: `check_notifications` (every 5 min) gains
  `_check_regulatory_digest`, reusing the daily-time window (extracted into a
  helper on this second use). Inside a transaction that locks the user's
  pending deliveries, it sends **one** push with them ("FIASP: supply problem",
  or "3 changes in your medicines"), counting a safety notice once even when it
  reached several presentations of the same medicine; `data.stock_id` when a
  single stock is involved; then stamps `delivered_at`.

## Scope

### What is included

- Phase 1 — `clients/aemps.py`, models, admin, `Stock` fields, linking from GTIN or
  typed CN, async fetch with retries, daily refresh (state only), summary and
  detail API, refresh and name-offer endpoints, product-page section with
  polling, name offer modal, CN form field, seed, backfill command, AEMPS
  terms-of-reuse check and attribution.
- Phase 2 — leaflet: `fetch_leaflet`, sanitiser, `MedicineLeaflet`, endpoint,
  accordion UI.
- Phase 3 — events, deliveries, change detection in the daily task, digest
  push, service-worker routing, inventory banner and "Attention" filter.

### What is NOT included

- Any source other than CIMA, and any code abstraction for one (registry,
  adapter interface). The data model is ready; the code is not meant to be.
- Holder, driving warning, prescription, ATC on screen (kept in `raw`; next iteration).
- Pack-size prefill parsed from the presentation name ("…, 5 cartuchos").
- Photos, prices / reimbursement (Nomenclátor).
- Using `registroCambios` (premature at this scale).
- A history-of-events view on the product page (the detail endpoint returns
  events; the UI for them is a later iteration).

## Affected layers

| Layer | Impact |
|-------|--------|
| Backend (Django/DRF) | New app `apps/regulatory` (models, services, `clients/{types,aemps}.py`, sanitiser); `Stock` fields + serializer summary; viewset hooks and actions; first outbound HTTP client |
| Frontend (React/Vite) | Product-page section with polling, leaflet accordion, name-offer modal reuse, CN form field, inventory alerts, service-worker click routing, i18n ×3 |
| Celery/Redis | `fetch_presentation` (first task with retries), daily `sync-regulatory-data` (first `crontab` entry), digest inside `check_notifications` |
| Infrastructure (Docker) | Backend needs outbound HTTPS to `cima.aemps.es`. `REGULATORY_FETCH_ENABLED=false` in CI/E2E |
| Database (PostgreSQL) | 4 tables in phase 1 (+1 in phase 2, +2 in phase 3), 4 columns on `Stock`; migrations only, no data migration (backfill is a command) |

## Implementation order

1. **Phase 1 — backend**: `clients/aemps.py` with recorded fixtures (FIASP with active
   supply problem, Hidroferol with notes, 204, a suspended and a revoked
   medicine) + terms of reuse → models, migrations, admin → `link_stock`,
   `fetch_presentation`, `apply_presentation` (state only), daily refresh →
   `Stock` fields, serializer summary, viewset hooks, refresh / name-offer
   actions, detail endpoint → backfill command → seed.
2. **Phase 1 — frontend**: CN field, CN from the scan and name offer → product-page section with
   polling → i18n → E2E run.
3. **Phase 2**: `fetch_leaflet` → sanitiser + tests → `MedicineLeaflet` +
   endpoint → accordion → CSP spec.
4. **Phase 3 — backend**: events + deliveries → diff in `apply_presentation` →
   digest in `check_notifications` + `_MSGS` ×3.
5. **Phase 3 — frontend**: service-worker routing → inventory alerts and
   "Attention" filter → E2E run.

## Critical files

| File | Changes |
|------|---------|
| `backend/apps/regulatory/` (new) | `clients/{types,aemps}.py`, `models.py`, `services.py` (link, apply/diff), `sanitize.py`, `tasks.py`, `admin.py`, `tests.py`, recorded CIMA fixtures, backfill command |
| `backend/apps/routines/models.py` | `Stock.national_code`, `national_code_source`, `presentation`, `name_offer_pending` |
| `backend/apps/routines/serializers.py` | `regulatory` summary; CN rules and GTIN agreement |
| `backend/apps/routines/views.py` | Link on create/update; `regulatory`, `regulatory/refresh`, `regulatory/name-offer`, `leaflet` actions; `IsOwner` tuple; `select_related` + `defer` |
| `backend/apps/routines/tests.py` | `QueryBudgetTests` must stay at 8 for the stock list |
| `backend/apps/notifications/{tasks,push}.py` | `_check_regulatory_digest`, window helper, `notify_regulatory_digest`, `_MSGS` en/es/gl |
| `backend/nudge/settings.py` | `INSTALLED_APPS`, `REGULATORY_FETCH_ENABLED`, `crontab` beat entry |
| `backend/requirements.txt` | Pin `requests` explicitly; add `nh3` |
| `backend/apps/core/management/commands/seed.py` | Catalogue rows created without network; fix the "Ibuprofen 600mg" stock that carries FIASP's GTIN |
| `frontend/src/pages/StockDetailPage.jsx` | Regulatory section, polling, name-offer flow |
| `frontend/src/hooks/useStock.js` | Conditional `refetchInterval` while the fetch is pending |
| `frontend/src/components/StockValuesConfirmModal.jsx` | `name` label, intro prop |
| `frontend/src/pages/StockFormPage.jsx` | CN field |
| `frontend/src/utils/stockScanReconcile.js` | CN from a scanned AI 712 |
| `frontend/src/utils/stockAlerts.js` | Regulatory alert labels, `needsAttention` |
| `frontend/src/sw.js` | `stock_id` click routing |
| `frontend/src/i18n/{en,es,gl}.json` | New keys |
| `frontend/src/test/mocks/handlers.js` | Default handlers for the new endpoints |
| `e2e/tests/helpers/stocks.js`, `e2e/screenshots.js` | Check locators against the new section and field |

## Risks and considerations

- **Notification storm on rollout.** Without the baseline rule every
  pre-existing problem (FIASP's dates from 2025) looks new. Mitigated by
  "first fetch never emits", deliveries created only at detection time, the
  backfill never notifying, and the daily refresh running from phase 1.
- **CIMA leaking outside `clients/aemps.py`.** The model is only generic if the rest
  of the code ignores CIMA. Review rule for every task: no CIMA field name or
  `raw` access outside `clients/aemps.py`; event payloads use model terms.
- **CIMA has no contract or SLA** (odd behaviours listed above). Tolerant
  parsing, `raw` kept, recorded-fixture tests, failures stored per
  presentation and logged; user flows never block on it.
- **Spurious 412s.** A background relink through `save()` would bump
  `Stock.updated_at` and reject queued offline edits; background writes use
  `QuerySet.update()`.
- **Concurrent fetches.** Refresh and daily task on the same presentation are
  serialised by the row lock in `apply_presentation`.
- **Heavy list payloads.** Leaflet in its own table and `raw` deferred keep the
  stock list as light as today.
- **Alert fatigue.** 921 active supply problems nationwide, many only saying
  "alternatives exist". The per-type severity keeps those as warnings; one
  push per day at most; a notice counted once per medicine.
- **XSS through the leaflet.** Third-party HTML via `dangerouslySetInnerHTML`.
  Strict server-side allowlist, adversarial tests, CSP as second barrier.
- **Wrong or foreign codes.** Non-Spanish GTINs give no CN; parapharmacy CNs
  return 204 → `not_found`, shown as such. The name offer doubles as a visual
  check that the code is the right product.
- **Medical / legal.** Always show source and date, link the original, label
  as informative. AEMPS reuse terms are checked in phase 1 before release.
- **Privacy.** Only the backend talks to CIMA, sending CNs, never user data —
  a reason, besides the CSP, not to call it from the browser.
- **Network in tests.** Celery runs eagerly in tests, so every `aemps` call is
  patched at its import site, and `REGULATORY_FETCH_ENABLED=false` in test
  settings makes an unpatched call fail loudly. `transaction.on_commit` does
  not fire inside `TestCase`: tests of the enqueueing use
  `captureOnCommitCallbacks(execute=True)` (first use in the repo).
- **Dev data drifts from the seed.** In dev the daily task refreshes the seeded
  CNs from the real CIMA (and, from phase 3, may emit events and dev pushes);
  E2E runs with fetching disabled for determinism.
- **E2E fragility.** `addLot` uses the first `input[type="number"]` on the
  product page (the new section must add none), `createStock` matches the name
  placeholder `/ibuprofen/i` (the CN placeholder must not), button names must
  not collide with `Create` / `Edit` / `Save` / `Delete stock`;
  `screenshots.js` captures the product page; `stockform-buttons-visual.spec.js`
  measures the form. Run the full E2E suite after phases 1 and 3.
- **Coverage gates**: backend `fail_under = 95`, frontend branches 93.
- **Query budget**: the summary must come from joins only; a prefetch on the
  stock list needs the T094-style justification.

## Open design decisions

None — all closed with the user (see the decisions table).
