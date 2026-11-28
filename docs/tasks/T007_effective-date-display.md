# T007 — Frontend: effective date display for history entries

## Context

The frontend currently uses `created_at` (server-assigned timestamp) to display
and sort history entries. For offline-first usage this is wrong: if a user logs
a routine at 08:15 but syncs two hours later, the history shows 10:15.

The backend serializers already expose `client_created_at` (set by the client
at action time). This task wires the frontend to use it.

Plan: `docs/plans/effective-date-display.md`

**Dependencies**: None.

## Objective

Every place in the frontend that reads an entry timestamp for display or sorting
must use `client_created_at` when present, falling back to `created_at`.
No backend changes are needed.

## Step 1 — Add `effectiveDate(entry)` utility to `historyGroups.js`

Add and export a one-liner:

```js
export function effectiveDate(entry) {
  return entry.client_created_at ?? entry.created_at
}
```

## Step 2 — Update `groupEntriesByDate` and `formatEntryTime`

- `groupEntriesByDate`: replace `new Date(e.created_at)` with `new Date(effectiveDate(e))`
- `formatEntryTime`: change signature to accept an entry object and use `effectiveDate` internally

New signature:
```js
export function formatEntryTime(entry) {
  return new Date(effectiveDate(entry)).toLocaleTimeString(getLocale(), {
    hour: '2-digit',
    minute: '2-digit',
  })
}
```

## Step 3 — Update `HistoryPage.jsx` — sorting in `mergedItems()`

Import `effectiveDate` from historyGroups. Update the sort comparator:

```js
import { groupEntriesByDate, effectiveDate } from '../utils/historyGroups'
// ...
return [...routineItems, ...consumptionItems].sort(
  (a, b) => new Date(effectiveDate(b)) - new Date(effectiveDate(a))
)
```

## Step 4 — Update `HistoryEntryCard.jsx` — time display

Change the two call sites from `formatEntryTime(entry.created_at)` to
`formatEntryTime(entry)` (compact mode line ~61 and full card line ~102).

## Step 5 — Create `historyGroups.test.js`

Create `frontend/src/utils/__tests__/historyGroups.test.js` with:
- `effectiveDate` returns `client_created_at` when present
- `effectiveDate` falls back to `created_at` when `client_created_at` is null/undefined
- `groupEntriesByDate` groups by the effective date (not `created_at`)
- `formatEntryTime` formats using the effective time

## Step 6 — Update test fixtures

- `HistoryPage.test.jsx`: add `client_created_at` to relevant fixtures; add a test
  that asserts the merged sort uses `client_created_at` when present
- `HistoryEntryCard.test.jsx`: add `client_created_at` to fixture helpers

## DoD — Definition of Done

1. Frontend tests pass (`docker compose -f dev/docker-compose.yml exec frontend npx vitest run 2>&1`)
2. `effectiveDate` is exported from `historyGroups.js`
3. `groupEntriesByDate` uses `effectiveDate` internally (no direct `created_at` access)
4. `formatEntryTime` accepts an entry object and uses `effectiveDate`
5. `mergedItems()` in `HistoryPage.jsx` uses `effectiveDate` for sorting
6. Both call sites in `HistoryEntryCard.jsx` pass `entry` to `formatEntryTime`
7. `historyGroups.test.js` exists with coverage for both precedence and fallback paths
8. Frontend lint passes (`docker compose -f dev/docker-compose.yml exec frontend npx eslint src/ 2>&1`)

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Frontend tests | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run 2>&1` | `frontend_tests.txt` | All pass, 0 failures |
| 2 | Frontend lint | `docker compose -f dev/docker-compose.yml exec frontend npx eslint src/ 2>&1` | `frontend_lint.txt` | No errors |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/utils/historyGroups.js` | MODIFY |
| `frontend/src/pages/HistoryPage.jsx` | MODIFY |
| `frontend/src/components/HistoryEntryCard.jsx` | MODIFY |
| `frontend/src/utils/__tests__/historyGroups.test.js` | CREATE |
| `frontend/src/pages/__tests__/HistoryPage.test.jsx` | MODIFY |
| `frontend/src/components/__tests__/HistoryEntryCard.test.jsx` | MODIFY |

## Execution evidence

**Date**: 2026-05-04
**Modified files**:
- `frontend/src/utils/historyGroups.js` — added `effectiveDate(entry)` export; updated `groupEntriesByDate` and `formatEntryTime` to use it (`formatEntryTime` now accepts an entry object)
- `frontend/src/pages/HistoryPage.jsx` — imported `effectiveDate`; updated `mergedItems()` sort comparator
- `frontend/src/components/HistoryEntryCard.jsx` — both `formatEntryTime(entry.created_at)` calls changed to `formatEntryTime(entry)`
- `frontend/src/utils/__tests__/historyGroups.test.js` — created with 8 tests covering `effectiveDate` precedence/fallback, `groupEntriesByDate`, and `formatEntryTime`
- `frontend/src/pages/__tests__/HistoryPage.test.jsx` — added `client_created_at: null` to fixtures; added sort test asserting `client_created_at` overrides `created_at`
- `frontend/src/components/__tests__/HistoryEntryCard.test.jsx` — added `client_created_at: null` to fixture helpers

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Frontend tests (71 files, 998 tests) | `docs/tasks/evidence/T007/frontend_tests.txt` | PASS |
| 2 | Frontend lint | `docs/tasks/evidence/T007/frontend_lint.txt` | PASS — no errors |

### Design decisions

- `formatEntryTime` signature changed from `(isoString)` to `(entry)` — callers already had the entry object, so this avoids requiring a separate `effectiveDate` import in `HistoryEntryCard.jsx`.
- `effectiveDate` is exported from `historyGroups.js` (not `utils/time.js`) because it is semantically about history entry objects, not a general date formatter.
