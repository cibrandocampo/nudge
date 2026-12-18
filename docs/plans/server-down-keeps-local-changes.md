# Server down, network up: keep what the user changed

## Context

Nudge works offline: writes go to a queue (`hooks/useOfflineMutation.js`, `offline/queue.js`) with
an optimistic update of the TanStack Query cache, and reads come from that cache (persisted in
IndexedDB) or from the service worker's `NetworkFirst` copy of `/api/` GETs (`sw.js`).

TanStack Query pauses its fetches only when it believes it is offline, and it asks
`navigator.onLine`. With the phone on wifi and the server down (the real-life case: the user's NAS
off, a VPN down) `navigator.onLine` is true, so the app keeps fetching: after a queued action (its
`onSuccess` invalidates), when a page is opened again (stale queries refetch on mount), and on start
(`refreshRestoredCache` invalidates everything). The service worker cannot reach the server and
answers with its cached copy (`X-From-Cache: offline`), and that older snapshot replaces the
optimistic state. Seen on a real phone on 2026-12-18: a routine marked done stayed under Today,
red, until the sync (#244).

The end-to-end suite never sees it: its offline specs use Playwright's `setOffline`, which turns
`navigator.onLine` false, the one case TanStack Query already handles.

Two smaller fixes tried first and discarded are recorded in the #244 comment (2026-12-18).

Two sibling issues, also offline changes not reflected, join this plan: #241 (the Routines tab
badge stays on after logging the last due routine offline) and #242 (the predicted next due date of
an offline log ignores `interval_phases`).

## Decisions confirmed with the user

| Topic | Decision | Why |
|-------|----------|-----|
| Scope | A full plan, not a narrow fix | Blocking only the refetch after a queued action leaves page switches undoing changes |
| A screen with no saved data while the server is unreachable | The existing offline placeholder («Offline · This section requires an internet connection», back home), replaced as soon as the server answers | Today it can show a spinner or a misleading «not found» |
| #241 and #242 | In this plan | Same area: an offline change that the screen does not reflect |
| Dependency | Starts after PR #243 (routine status by the clock) is merged | #241 and #242 touch the same code (`useLogRoutine`, `Layout`), and the badge rule comes from #243 |

## Design

### 1. One signal for "connected": the server

`offline/reachability.js` already keeps the answer to "can we reach the server?" (the offline
banner reads it): false on a network error or a service-worker cached copy, back to true on any live
response or the health poll. TanStack Query's `onlineManager` follows that flag instead of
`navigator.onLine`: the default browser listener is replaced, and every change of the flag is passed
on. While the flag is false:

- queries in the default `networkMode: 'online'` do not fetch: an invalidation marks them stale, a
  mount does not refetch, a first fetch waits (`fetchStatus: 'paused'`);
- when the flag turns true, TanStack Query resumes the paused fetches and refetches stale queries
  (`refetchOnReconnect`), so the screens refresh on their own after the sync.

Mutations are not affected: `useOfflineMutation` and `useUpdateMe` already run in
`networkMode: 'always'` and queue on their own.

### 2. Read-only and boot queries keep asking

Some queries are never changed by an offline action and must keep working with the server down,
from the service worker's copy or with their own error handling. They use
`networkMode: 'offlineFirst'` (the fetch runs once even "offline"; retries pause):

- `['me']` in `AuthContext` (both the boot `fetchQuery` and the `useQuery`): a persisted `null` user
  is filled from the copy, as today. Pausing it was what broke boot in the first attempt.
- `['auth-config']`: the login copy.
- the leaflet (`useLeaflet`) and the regulatory detail (`useRegulatoryDetail`): reference data,
  with their own offline states.

Every other query (dashboard, routines, routine detail and entries, stock list, detail and groups,
entries, stock consumptions, contacts) is edited by offline actions and keeps the default.

### 3. Start: no refresh before the server is confirmed

On start the flag is `navigator.onLine` (true with wifi), so the restored cache would refetch at
once and, with the server down, the service worker's copy would replace persisted optimistic state
(a queued action, then the app reopened). TanStack Query starts offline (`onlineManager` false) until
the first answer about the server: the health probe that `reachability.js` runs today only while
the server is unreachable (`probeHealth`) also runs once at start (new), and the first live response
or a failed request settles it too. The persisted data paints at once
either way; only its refresh waits for that check.

### 4. No saved data and no server: the offline placeholder

A detail or form page whose query is paused with no data renders `OfflineLockedPlaceholder` instead
of a spinner or «not found». `QueryHandler` (used by the routine and stock detail and form pages) is
the one place: no data and the server unreachable → the placeholder. The dashboard and the inventory
show the same placeholder when they have nothing at all.

### 5. #241: the badge follows an offline log

The optimistic update of a routine log (`useLogRoutine`) also redates the routine in
`['routines']` (the list the Routines tab badge reads), and its rollback restores it, as it does for
`['dashboard']` and `['routine', id]`.

### 6. #242: the predicted next due date follows the phases

The routine serializer exposes `entry_count` (read-only; computed from the entries the list,
detail and dashboard querysets already prefetch, no extra query). A pure client function mirrors
`Routine.next_due_at`'s phase walk (`backend/apps/routines/models.py`): the optimistic log uses the
interval of the phase the new entry falls in, and adds one to `entry_count`, so a second offline log
moves on correctly.

```
             reachability flag ─────────────► OfflineBanner (as today)
  live response / health ──┘   │
  network error / SW copy ─────┤
                               ▼
                      onlineManager (TanStack Query)
                     online │            │ offline
             fetch, refetch ▼            ▼ paused: no SW copy over local changes
                                          (read-only / boot queries: offlineFirst)
```

## Scope

### Included

- `onlineManager` driven by `reachability.js`, started offline until the first check.
- `networkMode: 'offlineFirst'` for `['me']`, `['auth-config']`, the leaflet and the regulatory
  detail.
- The offline placeholder for pages with no data while the server is unreachable.
- #241 and #242 (with `entry_count` on the routine serializer).
- E2E specs with the network up and the server down.

### Not included

- Changing the service worker's caching (`NetworkFirst`, timeouts, which routes are cached).
- Retries, conflicts or the order of the offline queue.
- A visual change to the placeholder or the banner.

## Affected areas

| Area | Impact |
|------|--------|
| backend/ (Django/DRF) | `entry_count` on `RoutineSerializer` (#242); query-count tests unchanged |
| Celery / Redis | None |
| frontend/ (React, offline queue, Service Worker) | `offline/reachability.js`, `query/queryClient.js`, `AuthContext`, `useLeaflet`, `useRegulatoryDetail`, `QueryHandler`, dashboard and inventory empty states, `useLogRoutine` (#241, #242), a phase helper; unit-test setup resets reachability between tests |
| database (migrations) | None |
| e2e/ (specs, a11y scenes, screenshots) | A helper for "server down, network up" (`context.route` abort, already used in `offline-read.spec.js`) and specs for it |
| site/ | None |
| Docker / CI | None |

## Implementation order

1. Backend: `entry_count` on the routine serializer, with tests (field present, no extra queries).
2. Frontend foundation: `onlineManager` from reachability, start offline until the first check,
   `offlineFirst` on the read-only and boot queries, test setup resets reachability; existing
   suites green.
3. Frontend: the offline placeholder in `QueryHandler` and the dashboard and inventory.
4. Frontend: #241 and #242 in `useLogRoutine`, with the phase helper.
5. E2E: server down with the network up: a queued action stays on screen (also after switching
   pages and after reopening the app), the screens refresh after reconnecting, a page never loaded
   shows the placeholder, boot keeps the user. Docs and `MEMORY.md`.

## Testing strategy

- **Backend:** `entry_count` in the list, detail and dashboard payloads, within the existing query
  budgets.
- **Frontend unit:** the reachability flag drives `onlineManager` (both ways, and not the native
  `online` event); start offline until the check; a paused query is not answered by a cached copy
  (the cases from the discarded attempt: a queued stock rename and a routine delete in paginated
  lists, an infinite query, and a live response still replacing); `['me']` still loads from the copy
  with a persisted `null`; `QueryHandler` placeholder; the phase helper against the backend cases;
  #241 badge after an offline log.
- **E2E (new):** with `context.route` aborting `/api/` and the cache kept: mark a routine done →
  it stays in Upcoming after switching tabs and after a reload; reconnect → the queue drains and
  the screens refresh; open a never-loaded product → placeholder; reload → still signed in. The
  existing `setOffline` specs keep passing.
- **Real phone** (`docs/tasks/PHONE_QA_PENDING.md`): server down with wifi on, as in the report:
  mark done, switch tabs, reopen the app, reconnect.

## Refuting

- **Claims checked against the code:** `navigator.onLine` is TanStack Query's default signal and no
  code sets `onlineManager` (`grep onlineManager` finds nothing); `useOfflineMutation.js:104` and
  `useUpdateMe.js:26` run in `networkMode: 'always'`; `refreshRestoredCache` invalidates every query
  after the persisted cache is restored (`App.jsx:44`, `queryClient.js`); the sync invalidates the
  resource's keys after each replayed entry (`offline/sync.js:197`); the service worker serves
  `/api/` GETs with `NetworkFirst` and marks its cache fallbacks (`sw.js`, `swCacheFallback.js`);
  `QueryHandler` is used by `RoutineDetailPage`, `RoutineFormPage`, `StockDetailPage` and
  `StockFormPage`; the health probe runs only while unreachable today (`reachability.js:109`,
  `startPoll`); the routine querysets
  prefetch all entries into `_prefetched_entries` (`views.py:625`, `:909`), which
  `Routine.entry_count` reads; `interval_phases` is already serialized.
- **What the refuting changed:**
  - The first draft paused every query. The first attempt showed that breaks boot (`['me']` paused
    with a persisted `null`), so read-only and boot queries opt out (`offlineFirst`).
  - A paused query with no data reports `isLoading` false, so the detail pages would have shown
    «not found»: hence the placeholder in `QueryHandler`.
  - Without the start-up check the restored cache would refetch before the first failure and the
    copy would win on reopen, so TanStack Query starts offline.
- **Alternatives rejected:**
  - Blocking only the invalidations after a queued action: page switches still refetch.
  - Marking cached copies and keeping the cache's data over them: `structuralSharing` also runs on
    `setQueryData` and `fetchNextPage`, and the marks outlive the copy (#244 comment).
  - Removing the service worker's API cache: boot with a persisted `null` user and first reads
    after the persisted cache expired would break; a redesign of offline reads.
- **Cost:** most of the change is configuration on top of an existing signal. #242's backend field
  is the only API change.

## Risks

- **A false "unreachable"** (one network blip) pauses refetches until the health poll succeeds
  (every 20 s) or a mutation gets a live answer. The banner already shows in that case.
- **The start-up check delays the first refresh** by one health request; the persisted data shows
  meanwhile.
- **A query wrongly left in the default mode** shows the placeholder offline where it used to show
  a cached copy; the E2E specs cover the main screens.
- **Shared routines and stock:** another user's change is not seen until the server answers again,
  as today.
- **`entry_count`** is a new field in the routine payload; clients ignore unknown fields.
