# Effective date display for history entries

## Context

The frontend currently uses `created_at` (server-assigned timestamp) to display
and sort routine entries and stock consumption entries. This is incorrect for
offline-first usage: if a user logs a routine at 08:15 but syncs two hours later,
the history shows 10:15 — the sync time, not the action time.

The backend already handles this correctly via the `effective_created_at` property
(`client_created_at or created_at`) on both `RoutineEntry` and `StockConsumption`,
and both serializers already expose `client_created_at` as a read-only field.
The fix is entirely in the frontend.

## Decisions confirmed with user

| Topic | Decision |
|-------|----------|
| Scope | Both `RoutineEntry` and `StockConsumption` (consistent behaviour across the app) |
| Backend changes | None needed — serializer already exposes `client_created_at` |

## Design proposal

Introduce a small utility function `effectiveDate(entry)` that returns
`entry.client_created_at ?? entry.created_at`. Every place in the frontend
that reads an entry date for display or sorting calls this function instead
of accessing `entry.created_at` directly.

No new API field is added. No backend change is needed. `created_at` is kept
in the payload for audit purposes (and remains available to the frontend if ever
needed), but is never shown to the user.

## Scope

### What is included

- New utility `effectiveDate(entry)` (can live in `historyGroups.js` or a
  shared `utils/dates.js`)
- Update `historyGroups.js`: `groupEntriesByDate` and `formatEntryTime` use
  `effectiveDate`
- Update `HistoryPage.jsx`: sorting in `mergedItems()` uses `effectiveDate`
- Update `HistoryEntryCard.jsx`: time display uses `effectiveDate`
- Update test fixtures that use `created_at` to also include `client_created_at`
  where the distinction matters

### What is NOT included

- Backend changes (serializer already correct)
- `RoutineCard.jsx` / `RoutineDetailPage.jsx` lines that read `routine.created_at`
  — those refer to the *routine* creation date ("since"), not an entry timestamp.
  Out of scope.
- Any migration or data backfill

## Affected layers

| Layer | Impact |
|-------|--------|
| Backend (Django/DRF) | None |
| Frontend (React/Vite) | `historyGroups.js`, `HistoryPage.jsx`, `HistoryEntryCard.jsx`, tests |
| Celery/Redis | None |
| Infrastructure (Docker) | None |
| Database (PostgreSQL) | None |

## Implementation order

1. Add `effectiveDate(entry)` utility (one-liner, testable in isolation).
2. Update `historyGroups.js` — grouping and time formatting.
3. Update `HistoryPage.jsx` — sorting in `mergedItems()`.
4. Update `HistoryEntryCard.jsx` — time display in compact and full modes.
5. Update affected tests to cover both `client_created_at` and fallback paths.

## Critical files

| File | Changes |
|------|---------|
| `frontend/src/utils/historyGroups.js` | Add `effectiveDate`; use it in `groupEntriesByDate` and `formatEntryTime` |
| `frontend/src/pages/HistoryPage.jsx` | `mergedItems()` sort uses `effectiveDate` |
| `frontend/src/components/HistoryEntryCard.jsx` | Time display uses `effectiveDate` |
| `frontend/src/pages/__tests__/HistoryPage.test.jsx` | Update fixtures |
| `frontend/src/utils/__tests__/historyGroups.test.js` | Add coverage for `client_created_at` precedence (if file exists) |

## Risks and considerations

- `client_created_at` is `null` for entries created before the field was
  introduced (T021). The `?? created_at` fallback handles this correctly.
- Stock consumptions also have `client_created_at` (confirmed in serializer and
  `useConsumeStock.js`). The same utility works for both types.
- The merged sort in `HistoryPage` mixes routine entries and consumptions — both
  must use `effectiveDate` consistently to avoid ordering anomalies.

## Open design decisions

None. Ready for task breakdown.
