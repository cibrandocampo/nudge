# Offline without conflicts

**Status**: implemented on `feat/offline-without-conflicts` (T267–T274). Deviations are listed at the end.

## Context

Since #258 (PR #259), only two kinds of action queue offline: completing a routine (and its undo)
and consuming stock (a consumption, its undo, opening, emptying or setting a bottle's level).
Creating, editing and deleting are online-only.

The conflict machinery was built for queued edits: a replay answered with 412 marked the entry
`conflict`, `ConflictOrchestrator` opened `ConflictModal` with a per-field diff, and the user chose
"keep mine" (re-queue with the server's `updated_at`) or "discard". After #259 the only queued write
that can still reach it is a bottle's level, and there the diff compares the level against the whole
stock (the 412 carries the stock, not the bottle), so it would show something confusing.

This plan removes that machinery and gives the two remaining cases a clear rule:

- **A bottle's level**: the reading taken **latest wins**, by the time it was taken on the device,
  not by when it reached the server. A reading older than the bottle's current one is refused, and
  the pending panel says why.
- **Online edits of shared data** keep the server's optimistic locking (412), but the user gets a
  clear message and the screen reloads the server's version, instead of today's generic error with
  stale data that fails again on every retry.

The user's requirement: quality code, even if the refactor grows. There are no older app versions
in use, so nothing is kept for entries an older version queued.

## Decisions confirmed with the user

| Topic | Decision | Why |
|-------|----------|-----|
| Conflict dialog | Removed with everything around it | After #259 it can (almost) never show, and where it can it is confusing |
| Bottle level | Latest reading by event time wins; an older one is refused with a message in the pending panel | "If it is the same product, the later one counts: not the one that reaches the server later, the one whose event is later" |
| Online 412 on an edit | Clear message ("someone else changed it meanwhile; the current version is loaded, try again") and the screen reloads | Today: generic "Something went wrong" and stale data |
| Landing page and README | Updated to say how it works now | The third offline card and the FAQ advertise queued edits and the diff |
| Older app versions / queues | Not considered: none exist | User: "No hay apps antiguas, no pienses en eso" |
| #261 | Included | Same kind of leftover (unreachable `__queued` branches) |
| Quality over size | Remove every piece the change leaves unused | User requirement |

Assumed and accepted with the plan: the landing's third offline card is replaced by the
pending-actions panel ("See what's waiting", `docs/screenshots/pending-actions.png`), which is how
it works now.

## Design

### Bottle level: latest reading wins

- `OpenContainer` gains `level_set_at` (DateTimeField, nullable): when the level now shown was
  taken. Migration: existing rows get `updated_at`.
- `PATCH /api/stock/{id}/containers/{cid}/` with `level`: the reading's time is `client_created_at`
  (already sent; `now` if absent). If the bottle has a `level_set_at` later than that time, the
  reading is refused: **409 `{"code": "level_outdated"}`**, the same shape as `container_finished`.
  Otherwise the level and `level_set_at` are saved, and the `LevelReading` keeps using that time.
- The endpoint stops honouring `If-Unmodified-Since` (the header check and its tests go). Event time
  replaces it.
- Frontend: `useSetContainerLevel` stops sending `ifUnmodifiedSince` and drops the unused `label`
  and `updatedAt` parameters (`OpenContainers` never sends a label; it stops passing `updatedAt`).
- `level_outdated` gets an i18n message (en, es, gl) in `ERROR_CODE_I18N_KEYS`, so the pending
  panel (queue entry in `error`) and a toast (online) say it: "Not saved: a newer level was set for
  this bottle."

Online, the reading's time is "now", so it always wins (unless the device clock is far behind:
see Risks).

### The offline queue without conflicts

- `offline/sync.js`: the `ConflictError` branch and the `conflict` outcome go; a 412 can no longer
  come from a replay (nothing queued sends `If-Unmodified-Since`). The replay stops sending the
  header.
- `offline/queue.js`: status `conflict`, `markConflict`, `conflictCurrent` and `ifUnmodifiedSince`
  go from the entry schema.
- `useOfflineMutation`: still forwards `ifUnmodifiedSince` on the online request; it no longer
  stores it in queue entries.
- Removed: `ConflictModal` (+ CSS module), `ConflictOrchestrator` (and its mount in `App.jsx`),
  `utils/diffPayloads.js`, the `conflict.*` i18n keys, the `git-merge` icon state in `PendingBadge`
  and `SyncStatusBadge` (and the symbol in `assets/icons.svg` if nothing else uses it), the
  `framed` variant of `ModalFrame` and `.modalBoxFramed` (only `ConflictModal` used them), with
  their tests.
- The nine online-only hooks lose what #259 kept for older queues: their `registerRollback` calls
  (and the entries in `registerRollbackHooks.js` if any become unused) and their
  `offline.label.*` keys.
- #261: the unreachable `__queued` branches of `useCreateStock`, `useCreateStockGroup`,
  `useUpdateStockGroup`, `useCreateContact` go.

### Online 412: clear message and reload

- `ConflictError` stays: the API client still throws it on 412, and `useUpdateMe` uses it to retry
  settings with the server's version.
- `errorToastMessage` maps `ConflictError` to a new key, e.g. `errors.editedElsewhere`: "Someone
  else changed this meanwhile. The current version is loaded; try again."
- `useOfflineMutation` `onError`: on `ConflictError`, besides the optimistic rollback, invalidate the
  queries so the screen shows the server's current data (and the next save carries the fresh
  `updated_at`).
- Every caller of a mutation that sends `If-Unmodified-Since` already shows `errorToastMessage`
  (RoutineFormPage, RoutineDetailPage, StockFormPage, StockDetailPage, HistoryPage, OpenContainers);
  the task re-checks each one.

### Landing, README and docs

- `site/src/pages/index.astro`: the third offline card becomes the pending panel; the
  "Offline-first PWA" feature line and the FAQ answer say what queues (completions and
  consumptions) and that the rest needs the server.
- `README.md`: the offline line.
- `docs/screenshots/conflict-modal.png` and screenshot scene 13 (`e2e/screenshots.js`) go.
- `docs/ARCHITECTURE.md`: offline queue section (diagram, entry schema, sync steps, "Conflict
  resolution (412)" section rewritten as "Preconditions": online-only edits, 412 → message +
  reload; bottle level by event time).
- `.claude/skills/api-design` (412 "the client opens its conflict flow"; the bottle endpoint's
  `level_outdated`), `.claude/skills/dev-workflow` (conflict E2E helpers), `MEMORY.md`.

## Scope

### Included

Everything above.

### Not included

- Changing the optimistic locking of online edits on the server (stays as is).
- Any change to how completions and consumptions queue, order or retry.
- Regenerating every screenshot (only scene 13 is removed; `make screenshots` runs at release).
- #260 (a failed history note loses its text): separate fix.

## Affected areas

| Area | Impact |
|------|--------|
| backend/ (Django/DRF) | `OpenContainer.level_set_at`; container PATCH: event-time rule, 409 `level_outdated`, no `If-Unmodified-Since`; serializer exposes nothing new unless needed; tests |
| Celery / Redis | None |
| frontend/ (React, offline queue, Service Worker) | Queue without `conflict`; removed components, util, i18n, modal variant, icon; `useSetContainerLevel`; `useOfflineMutation` 412 handling; `errorToastMessage`; nine hooks and four #261 hooks cleaned; tests |
| database (migrations) | One migration: add `level_set_at`, backfill from `updated_at` |
| e2e/ (specs, a11y scenes, screenshots) | Remove the two ConflictModal tests in `offline-sync`, `openConflictOnRoutineRename` and `queueLegacyRoutineRename` (+ helpers smoke list), a11y scene `global__conflict-modal`, screenshot scene 13; add an E2E for the bottle rule and for the online 412 message |
| site/ | Third offline card, feature line and FAQ |
| Docker / CI | None |

## Implementation order

1. **Backend: bottle level by event time.** Field + migration + endpoint rule + 409 code; header
   check and its tests removed; new tests (older reading refused, later accepted, equal time
   accepted, no `client_created_at` = now, finished bottle still 409 `container_finished`).
2. **Frontend: bottle level.** `useSetContainerLevel` without precondition/label/updatedAt;
   `level_outdated` message; unit tests (queued older reading ends in `error` with the message).
3. **Frontend: online 412.** `errors.editedElsewhere`, `errorToastMessage`, invalidation in
   `useOfflineMutation`; unit tests.
4. **Frontend: remove the conflict machinery** (queue, sync, components, util, i18n, icon, modal
   variant, rollbacks and labels of the nine hooks, #261 branches) and its tests.
5. **E2E**: remove conflict specs, helpers, a11y scene, screenshot scene; add the bottle and online
   412 specs.
6. **Docs, README, site**: as listed above.

## Testing strategy

- Backend: the endpoint rule (older/newer/equal/absent time, finished bottle, shared bottle by
  another user), the migration backfill, coverage of `views.py` and `models.py` kept.
- Frontend unit: sync worker without the conflict branch; queue schema; `useSetContainerLevel`
  request; `level_outdated` in the panel and as a toast; `ConflictError` → message + invalidation;
  the nine hooks still roll back online failures; full suite with coverage, lint, build.
- E2E: two users on a shared bottle: user A sets a level offline at t1, user B sets one online at
  t2 > t1, A comes back → the pending panel shows "a newer level was set", B's level stays; the
  reverse (A's reading later) → A's wins. Online 412: two pages edit the same routine; the second
  save shows the message and the form reloads the current name. a11y passes and full E2E in CI.
- Phone (`docs/tasks/PHONE_QA_PENDING.md`): bottle level set offline, then online on another device,
  then reconnect: the message reads well at 320 px.

## Refuting

Checked against the code (main at a89ff5c):

- The modal only opens for queue replays: `ConflictOrchestrator` watches entries with
  `status === 'conflict'` (`components/ConflictOrchestrator.jsx:22`), set by `sync.js:227-229`.
- Queued hooks that send `If-Unmodified-Since`: only `useSetContainerLevel.js:35`; the other
  `ifUnmodifiedSince` senders are the nine online-only hooks and `useUpdateMe`.
- The bottle 412 carries the stock: `update_container` calls
  `_optimistic_lock_conflict_response(stock)` (`backend/apps/routines/views.py`, bottle PATCH).
- `client_created_at` is already sent by `useSetContainerLevel` and already used as the
  `LevelReading` time (`stock.record_level(request.user, data.get("client_created_at"))`).
- A later empty/level on a finished bottle is already a 409 `container_finished` (same view).
- `ModalFrame` `variant="framed"` is used only by `ConflictModal.jsx:38`; `labelledBy` is also used
  by `ConfirmModal.jsx:16`, so it stays.
- `git-merge` icon: used only by `PendingBadge.jsx:20` and `SyncStatusBadge.jsx:16` (conflict
  state); the task checks the sprite has no other user before removing the symbol.
- Online errors already go through `errorToastMessage` in every caller listed above; it has no
  `ConflictError` case today (`utils/errors.js:28-37`), hence the generic message.
- `OpenContainers` never sends `label` to `useSetContainerLevel` (only `level`, `updatedAt`):
  `components/OpenContainers.jsx:104`.
- `HEADER_NAME` / `parse_http_date` in `routines/views.py` are imported only for the bottle check
  (lines 16, 408-410): the import goes with it if nothing else uses them.

What the refuting changed: the first idea (drop the precondition and let the last write to arrive
win) did not meet the user's rule; replaced by the event-time comparison. The "stuck `conflict`
entries after the upgrade" migration step was dropped (no older versions in use). The `framed`
modal variant and the bottle-label parameter were added to the removal list.

Alternatives rejected:

- **Keep the modal for the bottle**: confusing diff, and a choice the user should not have to make
  for a level reading.
- **Last arrival wins** (no check): a reading taken earlier offline would overwrite a newer one.
- **Compare against `updated_at`**: it changes on any write (label, server-side updates), not only
  on level readings; a dedicated `level_set_at` says exactly what is compared.

## Risks

- **Device clocks**: the comparison uses each device's clock (`client_created_at`). A phone whose
  clock is far behind could have its reading refused. Phones sync time over the network; the same
  assumption already orders routine entries.
- **Online 412 invalidation**: invalidating queries on a conflict refetches the screen's data; the
  forms must show the reloaded values (RoutineFormPage binds the name to the fetched routine). The
  E2E covers it.
- **Removing the `framed` variant** must not change other modals' layout: covered by the a11y
  passes in CI.

## Additions agreed during implementation (2026-12-20)

Found while implementing T267–T268 and agreed with the user:

| Topic | Decision |
|-------|----------|
| `container_finished` has no message in the app (the pending panel shows the raw code) | Add a translated message (in T268) |
| The backend accepts renaming an open bottle, but no screen offers it | Add the feature: rename an open bottle from the product page, online-only like every edit (T274) |
| A device clock running ahead stores future times (consumptions, entries, opening a bottle) | The server caps every `client_created_at` at its now (`validate_client_created_at`), so no record is ever dated in the future; the bottle's own cap (`_reading_time`) folds into it (T273) |
| Correcting an existing lot: the hook `useUpdateStockLot` and `PATCH /api/stock/{id}/lots/{lot}/` exist, no screen uses them | Removed: "a lot is deleted, not edited". The hook and its tests go, and the lot endpoint stops accepting PATCH (T270) |

## Deviations from this plan

- **Landing card**: `pending-actions.png` turned out to be the set-up notice («pending actions»
  to make reminders work on the device), not the offline pending list. A new screenshot scene,
  `offline-queue` (the pending list open after a routine is marked done offline), feeds the third
  offline card, titled «Nothing lost in silence».
- **Wider cleanup** (agreed with the user while implementing): 19 unused `offline.label.*` keys (not
  only the nine hooks'), the 15 `field.*` keys only the diff used, and the discard fallback narrowed
  to the undos' resources.
