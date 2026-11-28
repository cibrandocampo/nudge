# T102 — `DashboardPage`: flujo completo de completar deslizando

## Context

Tras T101, `RoutineCard` tiene la capa de acción y llama
`onMarkDone(routine.id, { revert })` **después** de su animación de salida,
pero solo para rutinas `is_due` y con `DashboardPage` tratándolo como el
antiguo botón. Tras T099, `useLogRoutine` ya actualiza al momento una rutina
completada desde `upcoming`.

Esta tarea conecta todo en el dashboard (plan
`docs/plans/swipe-to-complete-routines.md`, «After the exit» y «Special
cases»):

- Las rutinas de **«Próximas»** pasan a poder completarse (decisión del
  usuario). El backend ya lo acepta.
- **Lotes**: si la rutina tiene `requires_lot_selection`, al soltar la tarjeta
  vuelve a reposo (con `revert`) y se abre `LotConsumeModal`. Confirmar → la
  tarjeta sale y se registra; cancelar → se queda.
- **Sin conexión**: el toast dice «Hecho — se guardará al recuperar la
  conexión», sin «Deshacer» (no hay entrada en el servidor todavía). Hoy no se
  muestra nada en ese caso.
- **Dónde ha ido**: la rutina reaparece en «Próximas» y se ilumina un momento,
  para que no parezca borrada.

Código actual relevante (`frontend/src/pages/DashboardPage.jsx`): `markDone`
(abre el modal de lotes o llama `runLog`), `runLog` (mutación + toast con Undo
solo si `result.id`), `handleLotConfirm`, y `Section`, que pasa `onMarkDone` a
las dos secciones.

**Dependencies**: T099, T101.

## Objective

Desde el dashboard se completa cualquier rutina (Hoy o Próximas) deslizando o
con el ✓; la secuencia salida → registro → toast es correcta en línea, sin
conexión, con lotes y con error; y la tarjeta movida se ve en su nuevo sitio.

## Step 1 — Rutinas de «Próximas» completables

En `RoutineCard`, retirar la condición `routine.is_due` que T101 dejó para
pintar la capa de acción y el ✓: toda tarjeta del dashboard lleva capa. La
regla de bloqueo por stock no cambia.

`expectRoutineState(page, key, 'upcoming')` en
`e2e/tests/helpers/assertions.js` afirma hoy «sin botón Done». Deja de ser
cierto: cambiarlo para que distinga por **sección** (la tarjeta está dentro de
la sección «Upcoming»/«Próximas» y su ✓ está habilitado), y actualizar el
comentario de la cabecera. Localizar la sección por su encabezado
(`getByRole('heading', { name: 'Upcoming' })`) o añadir un `data-testid` a
cada `<section>` de `Section` (`dashboard-due`, `dashboard-upcoming`) si el
encabezado no basta.

## Step 2 — Secuencia y lotes

- `markDone(routineId, { revert } = {})`:
  - `requires_lot_selection` → `revert?.()` y abrir el modal como hoy. Guardar
    en `lotModal` lo necesario para que, al confirmar, la tarjeta salga antes de
    registrar. La forma más simple: al confirmar, registrar directamente (la
    tarjeta ya está en reposo y el optimista la moverá); la salida animada en
    este caso es opcional y **no** debe bloquear el registro.
  - sin lotes → `runLog(routineId)`.
- `runLog` en error: además del toast de error que ya existe, llamar `revert?.()`
  para que la tarjeta vuelva. (El optimista ya se revierte solo.)
- `handleLotConfirm`/`onCancel` del modal no cambian salvo lo anterior.

## Step 2b — Rollback offline según el origen (hueco detectado en T099)

`registerRollback('logRoutine')` en `useLogRoutine.js` deshace un registro en
cola descartado moviendo la rutina de `upcoming` a `due` como vencida. Es
correcto para una rutina que venía de «Hoy», pero no para una de «Próximas»:
quedaría en «Hoy» como vencida hasta el siguiente refetch. Los args del
rollback se construyen **después** del optimista, así que el origen ya no se
puede leer de la caché.

- `DashboardPage` pasa en las vars de la mutación el origen y los campos
  previos de la rutina: `from: 'due' | 'upcoming'` y, si es `upcoming`,
  `previous: { next_due_at, last_entry_at, hours_until_due }`.
- La fábrica `rollback` de `useLogRoutine` los incluye en `args`.
- El rollback registrado: `from === 'upcoming'` → deja la rutina en
  `upcoming` restaurando `previous` (y reordena por `next_due_at`); `from`
  ausente o `'due'` → comportamiento actual (compatibilidad con entradas ya
  encoladas sin `from`).
- Tests en `frontend/src/hooks/__tests__/useRoutineHooks.test.jsx` (bloque
  «rollback edge cases»): rollback con `from: 'upcoming'` restaura los campos
  y no toca `due`; sin `from` mantiene el comportamiento actual; y un test de
  `useLogRoutine` offline que comprueba que la entrada encolada lleva `from`
  y `previous` en `rollbackArgs`.

## Step 3 — Toast sin conexión

En `runLog`, si `result.__queued`, mostrar
`showToast({ type: 'info', message: t('card.markedDoneQueued') })` sin acción.

| Key | en | es | gl |
|-----|----|----|----|
| `card.markedDoneQueued` | Done — will be saved when you're back online | Hecho — se guardará al recuperar la conexión | Feito — gardarase ao recuperar a conexión |

## Step 4 — Iluminación en «Próximas»

Tras un registro (en línea o en cola), marcar `highlightId = routineId`;
`Section` pasa `highlighted={r.id === highlightId}` a `RoutineCard`, que añade
una clase con un keyframe breve (fondo `--c-success` suave que se desvanece en
~1,2 s; patrón de `sectionFlash` en `SettingsPage.module.css`) y
`data-highlighted="true"`. Limpiar `highlightId` al acabar (`animationend` o
timeout de la misma duración). Con `prefers-reduced-motion`, sin animación:
cambio de fondo estático durante el mismo tiempo.

## Step 5 — Tests

`frontend/src/pages/__tests__/DashboardPage.test.jsx`, un test por concepto:

1. Rutina de «Próximas» → tiene ✓; completarla llama a la API y la deja en
   «Próximas» con su nueva fecha (optimista de T099).
2. En línea → toast «Marcado como hecho» con «Deshacer» (existente; debe seguir
   pasando).
3. Sin conexión (`__queued`) → toast `card.markedDoneQueued`, sin acción.
4. `requires_lot_selection` → `revert` llamado, modal abierto, sin llamada a la
   API; confirmar → API con `lot_selections`; cancelar → sin API.
5. Error de API → toast de error y `revert` llamado.
6. Tras completar → la tarjeta en «Próximas» lleva `data-highlighted="true"` y
   lo pierde después.
7. Rutina bloqueada por stock en «Próximas» → ✓ con `aria-disabled`.

`RoutineCard.test.jsx`: sustituir el test «no due → sin capa» de T101 por «no
due → con capa y ✓».

## DoD — Definition of Done

0. Tests de hooks pasan, con los del rollback según origen:
   `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/hooks/__tests__/useRoutineHooks.test.jsx`
1. Tests del dashboard y la tarjeta pasan:
   `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/pages/__tests__/DashboardPage.test.jsx src/components/__tests__/RoutineCard.test.jsx`
2. Suite completa del frontend con cobertura, gates verdes.
3. Lint y formato limpios; paridad i18n con `card.markedDoneQueued` en los tres
   ficheros.
4. Specs e2e afectados verdes en `chromium-dev`, sin reintentos:
   `dashboard`, `routine-completion`, `offline-mutations`, `offline-read`,
   `offline-sync`, `pendingbadge-mobile-visual`, `helpers.smoke`.
5. Comprobación manual en el navegador: completar una rutina de «Próximas»,
   una con lotes (confirmar y cancelar), una sin conexión (DevTools offline), y
   ver la iluminación. Capturas en la evidencia.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests dashboard + tarjeta | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/pages/__tests__/DashboardPage.test.jsx src/components/__tests__/RoutineCard.test.jsx 2>&1` | `evidence/T102/unit.txt` | 0 failed; los 7 tests nuevos presentes |
| 2 | Suite + cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage 2>&1` | `evidence/T102/coverage.txt` | gates superados |
| 3 | Lint + formato + i18n | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend sh -c "npm run lint && npm run format:check && node -e \"const l=['en','es','gl'].map(x=>new Set(Object.keys(require('./src/i18n/'+x+'.json'))));console.log(l.map(s=>s.size), l.every(s=>s.has('card.markedDoneQueued')))\"" 2>&1` | `evidence/T102/lint_i18n.txt` | exit 0; tamaños iguales; `true` |
| 4 | E2E afectados | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:15173 -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --project=chromium-dev --retries=0 tests/dashboard.spec.js tests/routine-completion.spec.js tests/offline-mutations.spec.js tests/offline-read.spec.js tests/offline-sync.spec.js tests/pendingbadge-mobile-visual.spec.js tests/helpers.smoke.spec.js 2>&1` | `evidence/T102/e2e.txt` | 0 failed |
| 5 | Revisión manual | Navegador, `http://localhost:15173` | `evidence/T102/manual/*.png` | 4 capturas: próxima completada, modal de lotes, toast sin conexión, iluminación |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/pages/DashboardPage.jsx` | MODIFY |
| `frontend/src/pages/DashboardPage.module.css` | MODIFY (solo si `Section` necesita `data-testid` o estilos) |
| `frontend/src/components/RoutineCard.jsx` | MODIFY |
| `frontend/src/components/RoutineCard.module.css` | MODIFY |
| `frontend/src/pages/__tests__/DashboardPage.test.jsx` | MODIFY |
| `frontend/src/components/__tests__/RoutineCard.test.jsx` | MODIFY |
| `frontend/src/hooks/mutations/useLogRoutine.js` | MODIFY (rollback según origen) |
| `frontend/src/hooks/__tests__/useRoutineHooks.test.jsx` | MODIFY |
| `frontend/src/i18n/en.json` | MODIFY |
| `frontend/src/i18n/es.json` | MODIFY |
| `frontend/src/i18n/gl.json` | MODIFY |
| `e2e/tests/helpers/assertions.js` | MODIFY |

## Execution evidence

**Date**: 2026-11-04
**Branch**: `feat/swipe-to-complete-routines`
**Modified files**:
- `frontend/src/components/RoutineCard.jsx` — `is_due` gate removed (every card gets the layer); `highlighted` prop → `.highlighted` class + `data-highlighted="true"`; the drag offset is reset on commit; a card whose dates change (`next_due_at|last_entry_at`) returns to `rest` — state adjusted during render, so an upcoming card re-dated in place does not stay collapsed.
- `frontend/src/components/RoutineCard.module.css` — `.static` removed; `flash` keyframe (soft green → surface, 1200 ms) and its reduced-motion static tint.
- `frontend/src/pages/DashboardPage.jsx` — `runLog(id, { lotSelections, revert })`: passes `from` / `previous` to the mutation, highlights the routine (`HIGHLIGHT_MS` = 1200, exported), info toast `card.markedDoneQueued` when queued, `revert()` + highlight cleared on error; `markDone` forwards `revert`; `Section` passes `highlighted`.
- `frontend/src/hooks/mutations/useLogRoutine.js` — Step 2b: rollback factory carries `from` / `previous`; the registered rollback restores an upcoming routine's previous dates in place (re-sorted, `due` untouched); entries without `from` keep the old behaviour.
- `frontend/src/i18n/{en,es,gl}.json` — `card.markedDoneQueued` (526 keys each).
- Tests: `DashboardPage.test.jsx` (new block, 7 tests), `RoutineCard.test.jsx` ("not due → layer and check" replaces T101's parity test, plus "re-dated in place → rest"), `useRoutineHooks.test.jsx` (3 rollback-by-origin tests).
- `e2e/tests/helpers/assertions.js` — `expectRoutineState` checks the section (Today / Upcoming) and an enabled check for both; header comment updated.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 0 | Hook tests incl. rollback by origin (43) | `docs/tasks/evidence/T102/hooks_tests.txt` | PASS |
| 1 | Dashboard + card tests (58; the 7 new ones listed) | `docs/tasks/evidence/T102/unit.txt` | PASS |
| 2 | Full suite + coverage (1829; 97.73 / 95.32 / 96.84 / 98.69) | `docs/tasks/evidence/T102/coverage.txt` | PASS |
| 3 | Lint + format + i18n (526 × 3, key present) | `docs/tasks/evidence/T102/lint_i18n.txt` | PASS |
| 4 | Affected E2E specs, 3 runs × 13 passed, `--retries=0` | `docs/tasks/evidence/T102/e2e.txt` | PASS |
| 5 | Manual review: upcoming completed + highlight, lot modal + cancel, offline toast | `docs/tasks/evidence/T102/manual/*.png` | PASS |

### Design decisions

- **Re-dated card returns to rest by prop change, not by a callback.** An upcoming routine completed from Upcoming keeps its React key and stays mounted, so after the exit it would remain collapsed. Watching its dates covers the optimistic re-date, the rollback and a refetch alike.
- **Highlight set before awaiting the mutation**: the optimistic move happens in `onMutate`, so the flash starts as the card appears in Upcoming, not after the server answers. Cleared on error.
- **Unit test drift fixed during the run (2, in the new tests only):** the toast always has a "Dismiss" button, so the queued-toast test asserts "no Undo"; and static MSW dashboard handlers refetched the pre-completion state after `onSuccess` invalidated, so the handlers became stateful (server answers with the re-dated routine), matching the existing "marks a routine done" test.
- The lot-picker revert was already wired in T101; T102 adds its test (card at `rest` while the picker is open, nothing logged).

### Follow-up: act warnings in the new tests (2026-11-04)

Found while cleaning T099's QA observations: the "completing routines" block warned intermittently (late React Query notifications, the page's background fetches, and `SyncStatusBadge` re-reading IndexedDB after the offline test ended). The block now notifies synchronously (`notifyManager.setScheduler`, restored in `afterAll`), waits in `afterEach` until the client has no fetch or mutation in flight, and the offline test awaits the pending `sync-status-badge` (which also asserts the entry was queued). 0 warnings from the series' files over 2 full-suite runs and 5 file runs; 1832 passed.

**Superseded (2026-11-04):** the per-file `notifyManager.setScheduler` lines were removed; synchronous React Query notifications now live in `src/test/setup.js`, which also fails any test that updates state outside `act()` (suite-wide cleanup, /fix after T099 QA).

## Code Review — RETURNED

**Date**: 2026-11-05

Reviewed on the current working tree, which also carries T101 (approved) and T103 changes.

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | Backend lint | `docs/tasks/evidence/T102/qa/ruff_check.txt` — "All checks passed!", exit 0 | PASS |
| 2 | Backend format | `docs/tasks/evidence/T102/qa/ruff_format.txt` — "89 files already formatted", exit 0 | PASS |
| 3 | Frontend lint | `docs/tasks/evidence/T102/qa/eslint.txt` — exit 0 | PASS |
| 4 | Frontend format | `docs/tasks/evidence/T102/qa/prettier.txt` — all files use Prettier style | PASS |
| 5 | Hook + dashboard + card tests (DoD 0, 1), 3 back-to-back runs | `docs/tasks/evidence/T102/qa/unit_hooks_dashboard_card.txt` — 105 passed each run, exit 0 | PASS |
| 6 | Coverage of the modified source files from their test files | `docs/tasks/evidence/T102/qa/coverage_frontend.txt` — `RoutineCard.jsx` 100 %, `useLogRoutine.js` 100 %, `DashboardPage.jsx` uncovered `93,155` | **FAIL** |
| 7–15 | Backend coverage, full suites, E2E, functional DoD 3–5, scope, code review | — | Not run (a coverage failure returns immediately) |

### Blockers

- **B1**: `frontend/src/pages/DashboardPage.jsx` has two uncovered lines (`docs/tasks/evidence/T102/qa/dod_uncovered_origin.txt`). Both are reachable, so the fix is tests, not deletion:
  - `:93` — the Undo action of the "Marked as done" toast (`undoLogMutation.mutate({ entryId, routineName })`). The existing tests assert the Undo button is present (`DashboardPage.test.jsx:590`), but none clicks it. Expected: a test that clicks Undo and asserts the undo request is sent (and the routine returns to its section), with a stateful MSW handler (see MEMORY: post-mutation cache assertions).
  - `:155` — `onClick` of the disabled "+ new routine" button while offline (`showToast(... 'offline.pageUnavailable')`). Expected: a test that renders the dashboard offline, clicks the button and asserts the error toast.

  Both lines were already on `main` (main :68 and :123), so T102 did not introduce them. The rule still covers the whole modified file, and `runLog`, where `:93` lives, is the function this task rewrote.

### Required action

Run `/dev-3-run T102` to fix the listed blockers.

## Execution evidence — B1 fix

**Date**: 2026-11-05
**Modified files**:
- `frontend/src/pages/__tests__/DashboardPage.test.jsx` — two tests for the reachable lines the review named:
  - "Undo on the Marked as done toast deletes the entry and brings the routine back to Today" (`DashboardPage.jsx:93`). It uses stateful MSW handlers: the POST flips `logged` and the DELETE flips it back. It asserts the DELETE hits `/entries/77/` exactly once and the card returns to Today after the refetch.
  - "explains with a toast that the new-routine page is unavailable when clicked offline" (`:155`). The button's `title` carries the same sentence, so the text match only finds the toast.

No app code changed: both lines were reachable and only missing tests.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | `DashboardPage.jsx`, `RoutineCard.jsx` and `useLogRoutine.js` at 100 / 100 / 100 / 100 from their test files | `docs/tasks/evidence/T102/fix_coverage.txt` | PASS |
| 2 | Dashboard + card + hook tests, 3 runs: 107 passed each, no act warnings | `docs/tasks/evidence/T102/fix_unit_3runs.txt` | PASS |
| 3 | Lint + format | `docs/tasks/evidence/T102/fix_lint.txt` | PASS |
| 4 | Full suite + coverage gates: 1843 passed, 97.78 / 95.57 / 97.01 / 98.75 | `docs/tasks/evidence/T102/fix_coverage_full.txt` | PASS |

## Code Review — APPROVED

**Date**: 2026-11-05

Second QA pass, after the B1 fix. Every check was re-run from scratch on the current working tree, which also carries T101 (approved) and T103 changes.

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | Backend lint | `docs/tasks/evidence/T102/qa/ruff_check.txt` — "All checks passed!", exit 0 | PASS |
| 2 | Backend format | `docs/tasks/evidence/T102/qa/ruff_format.txt` — "89 files already formatted", exit 0 | PASS |
| 3 | Frontend lint (DoD 3) | `docs/tasks/evidence/T102/qa/eslint.txt` — exit 0 | PASS |
| 4 | Frontend format (DoD 3) | `docs/tasks/evidence/T102/qa/prettier.txt` — all files use Prettier style | PASS |
| 5 | Hook + dashboard + card tests (DoD 0, 1), 3 back-to-back runs | `docs/tasks/evidence/T102/qa/unit_hooks_dashboard_card.txt` — 107 passed each run, exit 0 | PASS |
| 6 | Coverage of `DashboardPage.jsx`, `RoutineCard.jsx` and `useLogRoutine.js` from their test files | `docs/tasks/evidence/T102/qa/coverage_frontend.txt` — 100 / 100 / 100 / 100 for all three, no uncovered lines | PASS |
| 7 | Backend coverage | — | N/A (no backend changes) |
| 8 | Backend full suite | `docs/tasks/evidence/T102/qa/backend_full.txt` — "Ran 759 tests", OK | PASS |
| 9 | Frontend full suite + coverage gates (DoD 2) | `docs/tasks/evidence/T102/qa/frontend_full.txt` — 106 files, 1843 passed; 97.78 / 95.57 / 97.01 / 98.75 | PASS |
| 10 | E2E, full `chromium-dev` suite, `--retries=0` (DoD 4) | `docs/tasks/evidence/T102/qa/e2e.txt` — 106 passed, exit 0; the 13 tests of the 7 specs DoD 4 names all passed (`dod_e2e_affected_count.txt`) | PASS |
| 11a | i18n parity with `card.markedDoneQueued` (DoD 3) | `docs/tasks/evidence/T102/qa/dod_i18n.txt` — `[ 526, 526, 526 ] true true` | PASS |
| 11b | Manual review (DoD 5), captured independently | `docs/tasks/evidence/T102/qa/dod_manual.txt` (3 passed) and `docs/tasks/evidence/T102/qa/manual/*.png`, produced by `manual/qa-t102-manual.spec.js`. Upcoming routine swiped: stays in Upcoming, re-dated "In 60 days" → "In 90 days", highlighted, then the highlight clears with the card at rest. Lot routine: modal open with the card at rest; cancel sends no log POST; confirm logs (201) and the card moves to Upcoming, highlighted. Offline: toast "Done — will be saved when you're back online" with no Undo, card moved to Upcoming with its pending badge | PASS |
| 12 | Scope | Steps 1–5 delivered: the layer on every card, sequencing with lots and `revert`, rollback by origin (Step 2b), the queued toast, the highlight; `expectRoutineState` checks the section. `DashboardPage.module.css` unchanged (section located by heading, as the task allows) | PASS |
| 13 | Code review | See below | PASS |

### Observations

- The B1 fix added two real behaviour tests, Undo sending the DELETE and the offline "+" toast, with stateful handlers. No app code was touched.
- The rollback by origin is compatible with older entries: queued entries without `from` keep the T114 behaviour, and an upcoming rollback leaves `due` untouched and re-sorts.
- Non-blocking: the `DashboardPage.jsx:24` comment says the flash duration comes from `--highlight-ms`, but nothing sets that property. The CSS falls back to its literal `1200ms` (`RoutineCard.module.css:83`). The two values agree today but could drift apart. Pass `--highlight-ms: ${HIGHLIGHT_MS}ms` from the card's style, as `EXIT_MS` already is, or reword the comment.
