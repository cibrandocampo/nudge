# Backdate routine completion (assign the real "done" time)

## Context

A routine that is done at one moment but logged later records the **wrong
functional time**. Example: a medication taken every 48 h is actually taken at
09:00, but the user forgets to log it and only presses "Mark as done" at 18:00.
Today the completion is stamped at 18:00, which also shifts the next-due
calculation (next dose would be computed from 18:00 instead of 09:00).

The goal is to let the user **manually assign the real "done" date/time** while
keeping the audit timestamp (`created_at`) untouched at the server's real
"logged at" moment.

This is almost entirely a frontend change: the backend data model and the
`/log/` endpoint already separate functional time from audit time.

## Decisions confirmed with user

| Topic | Decision |
|-------|----------|
| Icon for the small button | 🕐 clock |
| Picker presentation | Modal with a native `datetime-local` input, following the `ConfirmModal` / `ModalFrame` pattern |
| Button scope | **Both** primary buttons on the detail page: "Mark as done" (`is_due`) **and** "Do it now" / advance (not due) |
| Backend skew policy | **No backend change.** Rely on `OFFLINE_MAX_CLIENT_TIMESTAMP_SKEW_SECONDS` being unset (no limit) by default |
| Audit vs functional time | `created_at` stays the server's real logged-at time; the chosen time is stored only in `client_created_at` |

## Design proposal

### Data model (already in place — no change)

`RoutineEntry` already distinguishes two timestamps:

- `created_at` — audit-only, defaults to server `timezone.now()`.
- `client_created_at` — **functional time**: "the moment the user actually marked
  the routine done". All due-date logic (`last_entry`, `next_due_at`, `is_due`)
  is computed from `client_created_at`.

The `POST /api/routines/{id}/log/` endpoint already accepts an optional
`client_created_at` in the request body (built for offline sync) and uses it when
creating the entry. Backdating is therefore just "send a user-chosen
`client_created_at` instead of `now()`".

The history already renders `effectiveDate(entry) = client_created_at ?? created_at`
(`utils/historyGroups.js`), so the backdated time shows correctly in the detail
page's "Recent history" list with **no extra work**.

### Data flow

1. User taps the small 🕐 button next to the primary action.
2. `LogDateModal` opens with a `datetime-local` input defaulted to **now** and
   `max = now` (a completion cannot be in the future).
3. On confirm, the local value is converted to an ISO/UTC string.
4. `markDone(clientCreatedAt)` runs the normal log flow (including lot selection
   if the routine requires it) and passes `clientCreatedAt` through to the
   `useLogRoutine` mutation, which sends it as `client_created_at`.
5. The primary button (no clock) keeps its current behaviour: logs at `now`.

### UI layout

The current full-width `.primaryAction` button is wrapped in a flex row:

```
[      Mark as done  (flex: 1)      ][ 🕐 ]
```

- Primary button: `flex: 1`, current text and behaviour.
- Icon button: fixed narrow width, `aria-label` for accessibility, opens the modal.
- Same visual treatment applied to both the `is_due` ("Mark as done") and the
  not-due ("Do it now" / advance) rows.

### Interaction details

- **Stock-depleted state**: the clock button mirrors the primary button — if the
  routine's stock is depleted, tapping it shows the same "no stock" toast and does
  not open the modal.
- **Lot selection**: if the routine `requires_lot_selection`, the chosen timestamp
  must survive the detour through `LotSelectionModal`. It is carried in the
  `lotModal` state and forwarded to `runLog` on confirm.
- **Advance (not-due) row**: the current flow shows an "ahead of schedule"
  confirmation before logging. When the user reaches the log via the **clock
  button**, the explicit date selection already signals intent, so the modal
  confirm replaces the separate advance confirmation (the plain primary button
  keeps showing the advance confirm as today).
- **Optimistic update**: `useLogRoutine`'s optimistic cache update currently bases
  `next_due_at` / `last_entry_at` on `Date.now()`. It must base them on the chosen
  timestamp so the offline approximation is correct until sync corrects it online.

## Scope

### What is included

- New `LogDateModal` component (`datetime-local` input, Cancel / Confirm).
- Parametrise `useLogRoutine` to accept an optional `clientCreatedAt` (default:
  `now`) for both the request body and the optimistic update.
- Split both primary buttons in `RoutineDetailPage` into a flex row with a small
  🕐 button; thread the chosen timestamp through `markDone` → `runLog` →
  `mutateAsync`, including the lot-selection detour.
- i18n keys in `en.json`, `es.json`, `gl.json`.
- CSS for the button row and the modal.
- Unit tests (`RoutineDetailPage`, `useLogRoutine`, `LogDateModal`) and, if
  warranted, an E2E happy-path.

### What is NOT included

- Any backend change (model, serializer, endpoint, migration).
- Changing the audit `created_at` semantics.
- Editing the timestamp of an already-created entry from the history list (this
  feature is about the moment of logging, not retroactive edits of past entries).
- Any skew-limit handling — relies on the default (unset) configuration.
- Backdating stock consumptions (out of scope; routines only).

## Affected layers

| Layer | Impact |
|-------|--------|
| Backend (Django/DRF) | **None** — model + `/log/` endpoint already support `client_created_at` |
| Frontend (React/Vite) | New modal, `useLogRoutine` param, `RoutineDetailPage` button split, i18n, CSS, tests |
| Celery/Redis | None |
| Infrastructure (Docker) | None |
| Database (PostgreSQL) | None |

## Implementation order

1. `useLogRoutine.js` — accept optional `clientCreatedAt`; use it in the request
   body (`client_created_at`) and in the optimistic update basis.
2. `LogDateModal.jsx` + CSS module — `datetime-local` input, default now, `max = now`.
3. `RoutineDetailPage.jsx` — split both buttons into a flex row + 🕐 button; add
   modal state; thread `clientCreatedAt` through `markDone` / `runLog` and the
   `lotModal` detour; handle the advance-row confirm interaction.
4. CSS in `RoutineDetailPage.module.css` — button row + small icon button.
5. i18n keys (en/es/gl).
6. Tests: `useLogRoutine` (timestamp forwarding + optimistic basis),
   `LogDateModal` (default/max/confirm), `RoutineDetailPage` (button opens modal,
   confirm logs with chosen time, lot-selection carry-through), optional E2E.

## Critical files

| File | Changes |
|------|---------|
| `frontend/src/hooks/mutations/useLogRoutine.js` | Optional `clientCreatedAt` param → `client_created_at` in body; optimistic `now` derived from it |
| `frontend/src/components/LogDateModal.jsx` | New: `ModalFrame` + `datetime-local` input, default now, `max = now` |
| `frontend/src/components/LogDateModal.module.css` | New: hint, input, actions |
| `frontend/src/pages/RoutineDetailPage.jsx` | Split both primary buttons; 🕐 button; modal state; thread timestamp incl. lot detour |
| `frontend/src/pages/RoutineDetailPage.module.css` | Button-row flex layout + small icon button |
| `frontend/src/i18n/{en,es,gl}.json` | New `routine.detail.*` keys (button aria, modal title/hint/confirm) |
| `frontend/src/pages/__tests__/RoutineDetailPage.test.jsx` | Cover modal open + backdated log + lot carry-through |
| `frontend/src/hooks/__tests__/*` | Cover `clientCreatedAt` forwarding + optimistic basis |

## Risks and considerations

- **Skew config drift**: with `OFFLINE_MAX_CLIENT_TIMESTAMP_SKEW_SECONDS` unset,
  backdating works. If a tight skew is ever configured in prod, manual backdates
  beyond the window would be silently rejected. Documented as a known constraint
  (decision: no backend change now).
- **Timezone conversion**: `datetime-local` yields a local wall-clock string;
  convert with `new Date(localValue).toISOString()` so the server stores UTC. The
  detail history already formats back to local via `effectiveDate`, so round-trip
  should read correctly.
- **iOS input rendering**: reuse the existing `-webkit-appearance: none` treatment
  (see `shared.module.css` time-input note) to avoid the oversized iOS control.
- **Lot-selection detour**: easy to lose the chosen timestamp when routing through
  `LotSelectionModal`; must be carried in state and asserted in a test.
- **Optimistic correctness**: if the optimistic update keeps using `Date.now()`,
  an offline backdated log would show a wrong next-due until sync. Fix in step 1.
- **CSS tokens**: `--c-radius-md` is NOT defined in this project — use the real
  tokens (`--c-surface`, `--c-border`, `--c-text-2`, existing radius vars).

## Open design decisions

None. Ready for task breakdown.
