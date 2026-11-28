# T099 — Actualización optimista al completar una rutina de «Próximas»

## Context

La serie T099–T103 permite completar rutinas deslizando la tarjeta del
dashboard, **también las de «Próximas»** (hoy solo las de «Hoy» tienen botón).
El backend ya lo admite: `POST /routines/{id}/log/` no comprueba `is_due`.

El hueco está en el frontend. La actualización optimista de `useLogRoutine`
(`frontend/src/hooks/mutations/useLogRoutine.js`, función `optimistic`) solo
busca la rutina en `dashboard.due`:

```js
const routine = due.find((r) => r.id === id)
if (!routine) return prev
```

Para una rutina que ya está en `upcoming` devuelve la caché sin tocar. La
tarjeta saldría de la pantalla con la animación y **volvería a aparecer en su
posición antigua** hasta que llegue el refetch — y sin conexión, hasta la
sincronización, que pueden ser horas.

Plan: `docs/plans/swipe-to-complete-routines.md` (sección «Risks and
considerations», primer punto).

**Dependencies**: None.

## Objective

Que completar una rutina de `upcoming` actualice la caché de `['dashboard']` al
momento, igual que hoy ocurre con una de `due`: nuevo `next_due_at`, nuevo
`last_entry_at`, y la lista `upcoming` reordenada.

## Step 1 — Rama optimista para `upcoming`

En `optimistic`, buscar la rutina primero en `due` y, si no está, en
`upcoming`. El resultado es el mismo en ambos casos: la rutina queda en
`upcoming` con

- `is_due: false`, `is_overdue: false`
- `last_entry_at` = el instante de completado (`now`, que ya respeta
  `clientCreatedAt`)
- `next_due_at` = `now + interval_hours`
- `hours_until_due: interval_hours`

y `upcoming` ordenada ascendente por `next_due_at`, como ya hace la rama de
`due`.

Diferencia: si venía de `upcoming`, se **sustituye** en la lista (no se
duplica) y `due` no cambia. Si no está en ninguna de las dos, se devuelve
`prev` como hoy.

Evitar duplicar la construcción del objeto `moved`: una sola ruta que localiza
la rutina, construye `moved` y recompone ambas listas filtrando por `id`.

La caché `['routine', id]` se actualiza exactamente igual que hoy, venga de
donde venga.

## Step 2 — Tests

En `frontend/src/hooks/__tests__/useRoutineHooks.test.jsx`, junto a los tests
existentes de `useLogRoutine`, añadir:

1. Rutina en `upcoming` → tras `mutate`, sigue en `upcoming` **una sola vez**,
   con `next_due_at` y `last_entry_at` nuevos, y `due` intacto.
2. Reordenación: dos rutinas en `upcoming`; completar la primera (intervalo
   largo) la mueve detrás de la segunda.
3. `clientCreatedAt` explícito también se respeta en la rama de `upcoming`.
4. Rutina que no está en ninguna lista → caché sin cambios (si no hay ya un test
   de esto, añadirlo).
5. Rollback: un error del servidor restaura `upcoming` a su estado original.

Los tests existentes de la rama `due` no se tocan y deben seguir verdes.

## DoD — Definition of Done

1. Los tests de hooks pasan:
   `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/hooks/__tests__/useRoutineHooks.test.jsx`
2. Suite completa del frontend con cobertura, gates verdes:
   `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage`
3. Lint y formato limpios:
   `docker compose --env-file .env -f dev/docker-compose.yml exec frontend sh -c "npm run lint && npm run format:check"`
4. `useLogRoutine.js` no contiene dos construcciones del objeto movido:
   `grep -c "hours_until_due" frontend/src/hooks/mutations/useLogRoutine.js` devuelve `1`.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests de hooks | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/hooks/__tests__/useRoutineHooks.test.jsx 2>&1` | `evidence/T099/hooks_tests.txt` | 0 failed; los 5 tests nuevos presentes |
| 2 | Suite + cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage 2>&1` | `evidence/T099/coverage.txt` | 0 failed; gates (95/93/95/95) superados |
| 3 | Lint + formato | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend sh -c "npm run lint && npm run format:check" 2>&1` | `evidence/T099/lint.txt` | exit 0 |
| 4 | Una sola construcción | `grep -c "hours_until_due" frontend/src/hooks/mutations/useLogRoutine.js` | `evidence/T099/single_path.txt` | `1` |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/hooks/mutations/useLogRoutine.js` | MODIFY |
| `frontend/src/hooks/__tests__/useRoutineHooks.test.jsx` | MODIFY |

## Execution evidence

**Date**: 2026-11-04
**Branch**: `feat/swipe-to-complete-routines` (from `main`)
**Modified files**:
- `frontend/src/hooks/mutations/useLogRoutine.js` — the optimistic looks the routine up in `due`, then `upcoming`; `upcoming` is rebuilt filtering by id before appending the moved routine, so an upcoming completion is replaced in place (single construction of `moved`).
- `frontend/src/hooks/__tests__/useRoutineHooks.test.jsx` — 5 new tests (re-date in place / `due` untouched, re-sort, explicit `clientCreatedAt`, routine in neither list, server rejection rollback).

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Hook tests (40, 5 new) | `docs/tasks/evidence/T099/hooks_tests.txt` | PASS |
| 2 | Full suite + coverage (1795 tests; 97.64 / 95.26 / 96.76 / 98.64) | `docs/tasks/evidence/T099/coverage.txt` | PASS |
| 3 | Lint + format | `docs/tasks/evidence/T099/lint.txt` | PASS |
| 4 | Single construction (`hours_until_due` count = 1) | `docs/tasks/evidence/T099/single_path.txt` | PASS |

### Design decisions

- Known gap, out of scope here: the offline-discard rollback `registerRollback('logRoutine')` assumes the routine came from `due` and puts it back there as overdue. For a queued completion of an *upcoming* routine that is later discarded, the routine would land in `due` until the next dashboard refetch. The rollback args are built after the optimistic ran, so the origin isn't recoverable from the cache; fixing it means passing the origin in the mutation vars. Flagged to the user for T102.

## Code Review — RETURNED

**Date**: 2026-11-04

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | Backend lint (ruff check) | `docs/tasks/evidence/T099/qa/ruff_check.txt` | PASS |
| 2 | Backend format | `docs/tasks/evidence/T099/qa/ruff_format.txt` | PASS |
| 3 | Frontend lint (eslint) | `docs/tasks/evidence/T099/qa/eslint.txt` | PASS |
| 4 | Frontend format (prettier) | `docs/tasks/evidence/T099/qa/prettier.txt` | PASS |
| 5 | Targeted unit tests (`useRoutineHooks.test.jsx`, 43 passed) | `docs/tasks/evidence/T099/qa/unit_useRoutineHooks.txt` | PASS |
| 6 | Coverage of `useLogRoutine.js` from its own test file | `docs/tasks/evidence/T099/qa/coverage_frontend.txt` | **FAIL** — `Uncovered Line #s: 131` |
| 7–13 | Full suites, E2E, functional DoD, scope, code review | — | Not run (coverage failure returns immediately) |

### Blockers

- **B1**: `frontend/src/hooks/mutations/useLogRoutine.js:131`, the `['routine', id]` cache update in `optimistic` (`return { ...prev, is_due: false, is_overdue: false, last_entry_at: ... }`), is not executed by `useRoutineHooks.test.jsx`. Step 1 of this task requires that "La caché `['routine', id]` se actualiza exactamente igual que hoy, venga de donde venga", but none of the 5 new tests seeds `['routine', id]`, so nothing proves it, for upcoming or for due. The line is only reached incidentally by page-level tests (whole-suite run: lines 100 %), which do not assert it. Expected: a hook test that seeds `['routine', id]`, completes the routine from `upcoming`, and asserts `is_due: false`, `is_overdue: false` and the new `last_entry_at` on that cache entry.

### Required action

Run `/dev-3-run T099` to fix the listed blockers.

## Execution evidence — re-run after QA (B1)

**Date**: 2026-11-04
**Modified files**:
- `frontend/src/hooks/__tests__/useRoutineHooks.test.jsx` — **B1**: new test "patches the routine detail cache when completing an upcoming routine" (seeds `['routine', 6]`, completes from `upcoming` with an explicit `clientCreatedAt`, asserts the exact patched object). Also closed the remaining uncovered branches of the file: the null-`next_due_at` sort test now has two dateless entries and asserts the exact order `[7, 8, 5]` (was a `.sort()`ed id check), plus "optimistic leaves a dashboard without lists unchanged" and "rollback from upcoming no-ops when the dashboard cache is empty".
- `frontend/src/hooks/mutations/useLogRoutine.js` — the duplicated next-due comparator (optimistic + T102 rollback) extracted to one `byNextDue` helper.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| B1 | `useLogRoutine.js` fully covered by its own test file (100 / 100 / 100 / 100, no uncovered lines) | `docs/tasks/evidence/T099/hook_file_coverage.txt` | PASS |
| 1 | Hook tests (46 passed) | `docs/tasks/evidence/T099/hooks_tests.txt` | PASS |
| 2 | Full suite + coverage (1832; 97.73 / 95.45 / 96.84 / 98.69) | `docs/tasks/evidence/T099/coverage.txt` | PASS |
| 3 | Lint + format | `docs/tasks/evidence/T099/lint.txt` | PASS |
| 4 | Single construction (`hours_until_due` count = 1) | `docs/tasks/evidence/T099/single_path.txt` | PASS |

## Code Review — APPROVED

**Date**: 2026-11-04 (second QA pass, after B1)

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | Backend lint | `docs/tasks/evidence/T099/qa/ruff_check.txt` — "All checks passed!" | PASS |
| 2 | Backend format | `docs/tasks/evidence/T099/qa/ruff_format.txt` — "89 files already formatted" | PASS |
| 3 | Frontend lint | `docs/tasks/evidence/T099/qa/eslint.txt` — exit code 0 | PASS |
| 4 | Frontend format | `docs/tasks/evidence/T099/qa/prettier.txt` — all files use Prettier style | PASS |
| 5 | Targeted unit tests | `docs/tasks/evidence/T099/qa/unit_useRoutineHooks.txt` — 46 passed | PASS |
| 6 | Coverage of the modified file from its own tests | `docs/tasks/evidence/T099/qa/coverage_frontend.txt` — `useLogRoutine.js` 100 / 100 / 100 / 100, no uncovered lines | PASS |
| 7 | Backend coverage | — | N/A (frontend-only task) |
| 8 | Backend full suite | `docs/tasks/evidence/T099/qa/backend_full.txt` — Ran 759, OK | PASS |
| 9 | Frontend full suite | `docs/tasks/evidence/T099/qa/frontend_full.txt` — 105 files, 1832 passed | PASS |
| 10 | E2E `chromium-dev`, `--retries=0` | `docs/tasks/evidence/T099/qa/e2e.txt` — 106 passed | PASS |
| 11 | DoD 4: single construction | `docs/tasks/evidence/T099/qa/dod_single_path.txt` — count 1 | PASS |
| 12 | Scope | Objective met: upcoming completion re-dates in place, no duplicate, `due` untouched, sorted, `['routine', id]` patched; all 5 Step 2 tests present plus B1's | PASS |
| 13 | Code review | See observations | PASS |

### Observations (non-blocking)

- **B1 fixed** with a precise assertion (exact patched object), and the review cycle also tightened a weak pre-existing test (the null-date sort now asserts the exact order instead of a sorted id list).
- `interval_hours` comes in the dashboard payload (`RoutineSerializer`), so the optimistic re-date is real, not `now + 0`. Phase-based routines get the same `interval_hours` approximation as the existing due branch; the post-success refetch corrects it.
- Three of the new tests (re-date in place, rejected upcoming completion, offline rollback args) print React "not wrapped in act(...)" warnings to stderr: state updates land after `mutateAsync` resolves. They pass deterministically; worth silencing when the file is next touched.
- The T114 docstring on `registerRollback('logRoutine')` still describes only the "back to `due`" path; the T102 upcoming branch is explained inline only. A one-line mention in the docstring would help.
- The file also carries T102's rollback-by-origin code (same file, same series); it is covered and reviewed here.

### Follow-up to the QA observations (2026-11-04)

- `act(...)` warnings: not specific to the new tests — a race (they moved between runs and also hit the pre-existing `useUpdateRoutine` test). React Query notifies observers in a `setTimeout(0)` batch that can land after `act` returns. `useRoutineHooks.test.jsx` now sets `notifyManager.setScheduler((cb) => cb())` in `beforeAll` and restores `defaultScheduler` in `afterAll`: 0 warnings over 5 runs, 46 passed.
- Rollback docstring in `useLogRoutine.js` rewritten to describe both shapes (from `due` / legacy, from `upcoming`).

**Superseded (2026-11-04):** the per-file `notifyManager.setScheduler` lines were removed; synchronous React Query notifications now live in `src/test/setup.js`, which also fails any test that updates state outside `act()` (suite-wide cleanup, /fix after T099 QA).
