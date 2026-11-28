# Dynamic interval phases

## Context

Some treatments follow a multi-phase schedule where the interval between sessions
changes over time. The canonical example is IPL (Intense Pulsed Light) treatments:
4 sessions every 15 days (2 months), then monthly indefinitely. The current
`interval_hours` field is a fixed integer, so there is no way to express this
progression without manually editing the routine after each phase completes.

This feature adds an optional `interval_phases` field that lets users define an
ordered list of phases, each with an interval and an optional repetition count.
The model computes the correct next-due date automatically based on how many
entries the routine has accumulated.

## Decisions confirmed with user

| Topic | Decision |
|-------|----------|
| Backward compatibility | Existing routines with `interval_phases = null` behave exactly as before |
| Last phase | Always repeats indefinitely (no `count` field) |
| IPL preset | Out of scope — user creates the routine manually with phase config |
| UI entry point | Toggle "Intervalo dinámico" in the routine form (expands phase editor) |

## Design proposal

### Data model

A new nullable `interval_phases` JSONField is added to `Routine`.
When `null`, the routine behaves exactly as today (uses `interval_hours`).
When set, it is an ordered list of phase objects:

```json
[
  { "count": 4, "interval_hours": 360 },
  { "interval_hours": 720 }
]
```

Rules:
- All phases except the last **must** have a `count` (≥ 1).
- The last phase **must not** have a `count` (repeats forever).
- Minimum 2 phases when `interval_phases` is set (otherwise use `interval_hours`).
- `interval_hours` on each phase follows the same minimum (≥ 1) as today.

### next_due_at() logic

When phases are active, the method counts total entries for the routine and
walks the phase list, subtracting each phase's `count` from the running total
until the remaining count falls within a phase (or we reach the last phase).
The interval of that phase is used.

```
entry_count = total entries logged
remaining = entry_count
for phase in interval_phases[:-1]:
    if remaining < phase.count:
        break
    remaining -= phase.count
else:
    phase = interval_phases[-1]   # last phase, indefinite
use phase.interval_hours
```

The last entry's `effective_created_at` + `phase.interval_hours` is the due time,
same as today.

### Entry count caching

The dashboard already prefetches entries via `_prefetched_entries`. We add a
`_entry_count_cache` attribute populated from `len(_prefetched_entries)` when
available, falling back to a `COUNT(*)` query — same pattern as `last_entry()`.

### Serializer

- `interval_phases` added as a writable field (nullable list of dicts).
- Validation: correct structure, last phase has no `count`, earlier phases do.
- `interval_hours` remains writable for simple mode.
- Sending `interval_phases` overrides `interval_hours` for scheduling purposes.
- Read response always includes both fields (`interval_phases` is null when not phased).

### Frontend

The `RoutineFormPage` gains a toggle below the existing `IntervalPicker`:

```
[ Intervalo ]  [ 15 días ]

  + Intervalo dinámico ▸
  ┌──────────────────────────────────────────┐
  │ Fase 1: [IntervalPicker] × [4] veces    │
  │ Fase 2: [IntervalPicker]  indefinido    │
  │ + Añadir fase              [× Eliminar] │
  └──────────────────────────────────────────┘
```

- When the toggle is collapsed, the form behaves exactly as today.
- When expanded, the phase list replaces the top-level `IntervalPicker` in the
  payload (the top-level picker is hidden).
- The last phase always shows "indefinido" instead of a count field.
- Adding a phase inserts a new row before the last (indefinite) phase.
- Removing a phase is only allowed if there are ≥ 2 phases remaining.
- On submit with phases active: payload includes `interval_phases` and omits
  `interval_hours`.

### Display (routine cards / detail)

When a routine has phases, the interval shown uses the current effective interval
(derived from entry count, returned by the serializer). No additional UI changes
to cards in this scope.

## Scope

### What is included
- `interval_phases` JSONField on `Routine`, nullable
- Migration
- `next_due_at()` updated to use phases when present
- `is_due()` / `is_overdue()` unchanged (they delegate to `next_due_at()`)
- Entry count caching (`_entry_count_cache`)
- Serializer: read + write + validation
- Backend tests for phased `next_due_at()` logic and serializer validation
- Frontend toggle + phase list editor in `RoutineFormPage`
- `IntervalPicker` reused per phase (no new component needed)
- i18n keys for phase UI (en, es, gl)
- Frontend tests for `RoutineFormPage` with phases

### What is NOT included
- IPL preset/template selector
- "Fase N/N" display indicator on cards
- Phase progression notifications ("you've moved to phase 2")
- Manual override of current phase

## Affected layers

| Layer | Impact |
|-------|--------|
| Backend (Django/DRF) | Add field, update `next_due_at()`, add serializer validation |
| Frontend (React/Vite) | Phase list UI in `RoutineFormPage`, payload changes, i18n |
| Database (PostgreSQL) | One nullable JSONField migration, no data migration needed |
| Celery/Redis | None — scheduling reads `next_due_at()` which is already updated |
| Infrastructure (Docker) | None |

## Implementation order

1. **Backend model** — add `interval_phases` JSONField + migration
2. **Backend logic** — update `next_due_at()` + entry count caching
3. **Backend serializer** — expose + validate `interval_phases`
4. **Backend tests** — phased `next_due_at()` unit tests + serializer validation tests
5. **Frontend form** — toggle + phase list editor in `RoutineFormPage`
6. **Frontend i18n** — add keys to en.json, es.json, gl.json
7. **Frontend tests** — `RoutineFormPage` with phase config

## Critical files

| File | Changes |
|------|---------|
| `backend/apps/routines/models.py` | Add `interval_phases`, update `next_due_at()`, add `_entry_count_cache` |
| `backend/apps/routines/serializers.py` | Add `interval_phases` field + validation |
| `backend/apps/routines/tests.py` | New test class for phased routines |
| `frontend/src/pages/RoutineFormPage.jsx` | Phase toggle + phase list state + payload |
| `frontend/src/locales/en.json` | New keys for phase UI |
| `frontend/src/locales/es.json` | New keys for phase UI |
| `frontend/src/locales/gl.json` | New keys for phase UI |
| `frontend/src/pages/RoutineFormPage.test.jsx` | Tests for phase configuration |

## Risks and considerations

- **Entry count query**: counting all entries per routine on every `next_due_at()`
  call adds a DB query. Mitigated by the `_entry_count_cache` pattern. The
  dashboard view currently only prefetches the latest entry — it needs updating
  to prefetch all entries (or use a `Count` annotation) when phases are present.
- **Phase editor UX**: keeping it behind a toggle minimises surface area for
  users who don't need it.
- **Validation edge cases**: must reject single-phase lists, last phase with
  `count`, any non-last phase without `count`, `interval_hours` < 1 per phase.

## Open design decisions

All decisions closed.
