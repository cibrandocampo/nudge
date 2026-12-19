# Server down, network up: keep what the user changed

**Status:** implemented (T262–T266). Deviations from the first design are recorded in Refuting
("During T263") and below ("During T265–T266").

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
on. When the flag turns true, TanStack Query resumes paused fetches and refetches stale queries
(`refetchOnReconnect`), so the screens refresh on their own after the sync.

Mutations are never paused (`networkMode: 'always'` by default): queueable actions go through
`useOfflineMutation`, and the others (pin, groups, offers, regulatory refresh) keep failing and
saying so, as today.

### 2. A query's network mode follows what it holds

The app's `QueryClient` (`NudgeQueryClient` in `query/queryClient.js`) decides each query's network
mode when it computes its options (`defaultQueryOptions`):

- **with data → `online`**: while the server is unreachable it does not fetch (an invalidation marks
  it stale, a mount does not refetch). This is what keeps a queued change on screen;
- **with no data → `always`**: it asks anyway, and the service worker's copy, if there is one, is
  shown (a screen the persister had not saved yet, a product opened for the first time this
  session). With no copy it fails, and the page shows the offline placeholder (§4);
- a query that sets its own `networkMode` keeps it: only `['me']` in `AuthContext` (`always`, the
  boot must never wait for the server; pausing it was what broke boot in the first attempt).

`refetchOnReconnect` is set to true for every query (TanStack turns it off for `always`), so a query
that asked with no data refreshes when the server is back. It replaces the leaflet's own "fetch it
when back online" effect.

### 3. Start: no refresh before the server is confirmed

On start the flag is `navigator.onLine` (true with wifi), so the restored cache would refetch at
once and, with the server down, the service worker's copy would replace persisted optimistic state
(a queued action, then the app reopened). `startReachability()` (called from `main.jsx`) sets
TanStack Query offline until the first answer about the server: a health probe at start (new), or
the first live response or failed request. A failed start probe starts the health poll (a page that
loads with the browser offline would otherwise never ask again), and the native `online` event asks
the server at once. After the persisted cache is restored, its queries are only marked stale while
the server has not answered (`refreshRestoredCache` with `refetchType: 'none'`): they refetch when it
does. The persisted data paints at once either way.

### 4. No data and no server: the offline placeholder

A detail or form page with no data while the server is unreachable (its query failed with no copy,
or is waiting) renders `OfflineLockedPlaceholder` instead of a spinner, an error or «not found».
`QueryHandler` (used by the routine and stock detail and form pages) is the one place. The dashboard
and the inventory show the same placeholder when they have nothing at all.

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
             fetch, refetch ▼            ▼ with data: paused, no SW copy over local changes
                                          with none: asks, shows the SW copy if any
```

## Scope

### Included

- `onlineManager` driven by `reachability.js`, started offline until the first check.
- Each query's network mode from what it holds (`NudgeQueryClient`); `['me']` always asks.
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
| frontend/ (React, offline queue, Service Worker) | `offline/reachability.js` (+ `main.jsx` starts it), `query/queryClient.js` (`NudgeQueryClient`), `AuthContext` (`['me']`), `LeafletAccordion` (its manual reconnect refetch goes), `QueryHandler`, dashboard and inventory empty states, `useLogRoutine` (#241, #242), a phase helper; the test setup resets TanStack's online state and the shared test helpers use `NudgeQueryClient` |
| database (migrations) | None |
| e2e/ (specs, a11y scenes, screenshots) | A helper for "server down, network up" (`context.route` abort, already used in `offline-read.spec.js`) and specs for it |
| site/ | None |
| Docker / CI | None |

## Implementation order

1. Backend: `entry_count` on the routine serializer, with tests (field present, no extra queries).
2. Frontend foundation: `onlineManager` from reachability, start offline until the first check,
   network mode by what a query holds, `['me']` always asks, test setup resets the online state;
   existing suites green.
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
    with a persisted `null`), so read-only and boot queries were to opt out (`offlineFirst`; replaced
    during T263, below).
  - A paused query with no data reports `isLoading` false, so the detail pages would have shown
    «not found»: hence the placeholder in `QueryHandler`.
  - **During T263** (implementation): an `offlineFirst` opt-out for read-only queries would pause
    their retries, so a boot with no copy of the user would hang; and pausing every query left a
    reload with an unsaved screen empty (`offline-read` E2E: the persister writes once a second,
    TanStack used to fetch the service worker copy because it starts online). The rule became
    "the network mode follows what the query holds" (§2), which also covers the leaflet, the
    regulatory detail and `['auth-config']` with no explicit mode. A refetch right after the
    restore would use options computed before it (no data, `always`), hence the restore only marks
    queries stale until the server answers (§3).
  - **During T265–T266:** the phase helper went into `utils/interval.js` (same domain) instead of a
    new file, and a log also invalidates `['routines']` once the server answers. A product cannot be
    edited offline, so the E2E queues a consumption instead of a rename. A reload within the
    persister's 1 s window restores the snapshot from before the change and, with the server down,
    nothing heals it until it answers: the E2E waits for the saved snapshot, follow-up #245.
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
