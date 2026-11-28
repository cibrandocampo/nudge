# T101 — `RoutineCard` de dos capas: el fondo de acción

## Context

Hoy `RoutineCard` (`frontend/src/components/RoutineCard.jsx`) muestra un botón
✓ de 32 px en `cardActions` solo cuando `routine.is_due`, y colorea el
`border-left` de la tarjeta según el **estado** (verde al día, ámbar toca, rojo
vencida o sin stock) mediante `cards.cardBorderSuccess/Warning/Danger`.

El diseño nuevo (plan `docs/plans/swipe-to-complete-routines.md`, «Anatomy of a
card» y «The swipe, frame by frame»):

- Debajo de la tarjeta hay una **capa de acción** verde (o roja con rayas si no
  hay stock) con un `<button>` ✓ en su borde izquierdo.
- La tarjeta está **desplazada en reposo**: ~4 px en táctil (la franja que hace
  de borde) y ~44 px con ratón (franja + botón clicable). El borde izquierdo ya
  no indica el estado sino **la acción**; el estado sigue en el punto de color y
  el texto de tiempo.
- Al arrastrar (hook `useSwipeAction`, T100) la capa responde: verde pálido y ✓
  creciendo bajo el umbral; verde saturado, «pop» del ✓, texto «Hecho» y
  vibración al cruzarlo.

Esta tarea construye la tarjeta y su feedback visual. **No** cambia qué rutinas
se pueden completar (sigue siendo solo `is_due`, como hoy) ni la secuencia de
registro en el dashboard: eso es T102.

**Dependencies**: T100.

## Objective

Una `RoutineCard` con capa de acción, botón ✓ accesible en todos los
dispositivos, desplazamiento en reposo según el tipo de puntero, estados de
arrastre, estado bloqueado con rayas, animación de salida, y con los textos
nuevos en los tres idiomas. El botón de `cardActions` desaparece.

## Step 1 — Estructura

```
<div wrapper data-testid="routine-card">          ← position: relative; overflow: hidden
  <div actionLayer data-state="idle|armed|blocked">
    <button check aria-label={t('card.markDone')}>✓</button>
    <span label>{t('card.swipeDone') | t('card.noStockAvailable')}</span>
  </div>
  <Link card to=/routines/:id style=translateX(offset)>  ← contenido actual
    …cardHeader sin el doneButton…
  </Link>
</div>
```

- `data-testid="routine-card"` se queda en el **wrapper** (los helpers e2e lo
  filtran por texto; el texto sigue dentro).
- La tarjeta pasa a ser siempre un `<Link>` (hoy, si `is_due`, es un `<div
  onClick={navigate}>` que no se alcanza con teclado). El `onClickCapture` del
  hook evita que un arrastre navegue.
- El botón ✓ va **antes** que el link en el DOM: primer foco con Tab.
- Capa de acción y botón solo se renderizan cuando `routine.is_due` (paridad
  con hoy). Si no, la tarjeta se pinta sin capa ni desplazamiento. T102 retira
  esa condición.
- Eliminar `doneButton` de `cardActions` y los `tokens.border` del card. El
  punto y el texto de estado (`tokens.dot`, `tokens.text`) se quedan.
  `cards.cardBorder*` **no** se borran de `cards.module.css`:
  `RoutineDetailPage` los sigue usando.

## Step 2 — Comportamiento

- `useSwipeAction({ enabled: !completing, blocked: stockDepleted, onCommit, onBlockedAttempt })`.
- **`onCommit`** y el clic en ✓ hacen lo mismo: poner la tarjeta en estado
  `leaving` (sale hacia la derecha, el ✓ dibuja su trazo, la fila colapsa su
  altura) y, **al terminar la animación** (`transitionend`/`animationend` de
  la fila, o inmediatamente con movimiento reducido), llamar
  `onMarkDone(routine.id, { revert })`. `revert` es una función que devuelve la
  tarjeta a reposo; T102 la usa para la rama de lotes y para errores. En esta
  tarea `DashboardPage` sigue recibiendo `onMarkDone(id)` y puede ignorar el
  segundo argumento.
- **Bloqueada** (`stockDepleted`): capa roja con rayas diagonales
  (`repeating-linear-gradient`), icono ✕ y texto `card.noStockAvailable`. El
  botón lleva `aria-disabled="true"` (no `disabled`, para que el clic llegue) y
  `title` con el mismo texto; su clic produce un pequeño tirón (keyframe) y no
  llama a `onMarkDone`. El arrastre resiste (lo hace el hook).
- **`completing`**: botón `aria-disabled`, sin arrastre.
- **Vibración**: al pasar de `armed=false` a `armed=true`, `navigator.vibrate?.(10)`.
  Sin vibración al desarmar.

## Step 3 — CSS

En `RoutineCard.module.css`, con tokens existentes (`--c-success`,
`--c-danger`, `--c-border-success`, `--c-border-danger`, superficies) para que
el modo oscuro salga solo:

- Desplazamiento en reposo: variable `--rest-offset` = `4px`;
  `@media (hover: hover) and (pointer: fine)` → `44px`. La tarjeta se dibuja en
  `translateX(calc(var(--rest-offset) + offset))`.
- Hover del ✓ con ratón: +6 px de desplazamiento.
- Estados de la capa por `data-state`: `idle` (verde pálido, ✓ con
  `opacity`/`scale` desde `--progress`), `armed` (verde saturado, ✓ con «pop»,
  texto visible), `blocked` (rojo con rayas, ✕).
- `leaving`: salida a `translateX(110%)`, trazo del ✔ (`stroke-dashoffset`),
  colapso de altura de la fila.
- Transiciones solo fuera del arrastre (mientras `dragging`, sin transición).
- `@media (prefers-reduced-motion: reduce)`: sin muelle, sin pop, sin trazo,
  sin colapso animado.

El ✓ de 44 px con ratón cumple WCAG 2.5.8 (≥ 24 px).

## Step 4 — Textos (en, es, gl)

Claves planas con puntos, en los tres ficheros:

| Key | en | es | gl |
|-----|----|----|----|
| `card.markDone` | Mark as done | Marcar como hecha | Marcar como feita |
| `card.swipeDone` | Done | Hecho | Feito |

Borrar `card.done` de los tres ficheros si no queda ningún uso
(`grep -rn "card.done'" frontend/src` vacío salvo tests que se actualizan).
`card.noStockAvailable` ya existe.

## Step 5 — Tests

`frontend/src/components/__tests__/RoutineCard.test.jsx`, reescrito alrededor
del botón y las capas. Un test por concepto:

1. Rutina due → botón «Mark as done» presente y primero en el orden de foco.
2. Rutina no due → sin capa ni botón (paridad hasta T102).
3. Clic en ✓ → estado `leaving`; tras el fin de la transición, `onMarkDone`
   llamado con el id.
4. Movimiento reducido → `onMarkDone` sin esperar transición.
5. Arrastre pasado el umbral → misma secuencia que el clic.
6. Bloqueada → capa `data-state="blocked"`, `aria-disabled`, `title` correcto;
   clic no llama `onMarkDone`.
7. `completing` → `aria-disabled`, el clic no hace nada.
8. Tap sobre la tarjeta → navega al detalle; arrastre → no navega.
9. Cruce de umbral → `navigator.vibrate` llamado una vez.
10. Badge de compartido, punto de estado y badge de stock se siguen pintando.
11. `revert()` devuelve la tarjeta a reposo.

Los tests de `DashboardPage` que pulsan `getByRole('button', { name: /done/i })`
siguen funcionando con «Mark as done»; si alguno falla por la secuencia
asíncrona de salida, ajustarlo a esperar la llamada (`await waitFor`), sin
relajar lo que se afirma.

## DoD — Definition of Done

1. Tests de la tarjeta y del dashboard pasan:
   `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/RoutineCard.test.jsx src/pages/__tests__/DashboardPage.test.jsx`
2. Suite completa del frontend con cobertura, gates verdes (`npm run test:coverage`).
3. Lint y formato limpios.
4. Paridad i18n: los tres ficheros tienen el mismo conjunto de claves, y
   `card.markDone`/`card.swipeDone` existen en los tres.
5. El botón antiguo ha desaparecido: `grep -n "btnIconDone" frontend/src/components/RoutineCard.jsx` vacío.
6. `cards.cardBorder*` siguen definidos y usados por `RoutineDetailPage`.
7. Las specs e2e de rutinas siguen verdes con el cambio de forma de la tarjeta:
   `dashboard`, `routine-completion` (vía helpers) y los que pulsan el botón
   directamente: `offline-mutations`, `offline-read`, `offline-sync` y
   `pendingbadge-mobile-visual`, en `chromium-dev`.
8. Revisión visual en el navegador a 375 px (táctil emulado) y en escritorio:
   franja de 4 px, franja + ✓ de 44 px, hover, arrastre, umbral, bloqueada,
   salida. Capturas en la evidencia.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests tarjeta + dashboard | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/RoutineCard.test.jsx src/pages/__tests__/DashboardPage.test.jsx 2>&1` | `evidence/T101/unit.txt` | 0 failed |
| 2 | Suite + cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage 2>&1` | `evidence/T101/coverage.txt` | gates superados |
| 3 | Lint + formato | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend sh -c "npm run lint && npm run format:check" 2>&1` | `evidence/T101/lint.txt` | exit 0 |
| 4 | Paridad i18n | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend node -e "const l=['en','es','gl'].map(x=>new Set(Object.keys(require('./src/i18n/'+x+'.json'))));console.log(l.map(s=>s.size), l.every(s=>[...l[0]].every(k=>s.has(k))), l.every(s=>s.has('card.markDone')&&s.has('card.swipeDone')))"` | `evidence/T101/i18n.txt` | tamaños iguales, `true true` |
| 5 | Botón antiguo retirado | `grep -n "btnIconDone" frontend/src/components/RoutineCard.jsx` | `evidence/T101/no_old_button.txt` | salida vacía |
| 6 | Bordes de estado conservados | `grep -n "cardBorder" frontend/src/pages/RoutineDetailPage.jsx frontend/src/styles/cards.module.css` | `evidence/T101/borders_kept.txt` | presentes en ambos |
| 7 | E2E de rutinas | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:15173 -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --project=chromium-dev --retries=0 tests/dashboard.spec.js tests/routine-completion.spec.js tests/offline-mutations.spec.js tests/offline-read.spec.js tests/offline-sync.spec.js tests/pendingbadge-mobile-visual.spec.js 2>&1` | `evidence/T101/e2e_routines.txt` | 0 failed |
| 8 | Revisión visual | Navegador, dev en `http://localhost:15173` | `evidence/T101/visual/*.png` | 7 capturas: reposo táctil, reposo ratón, hover, arrastre, umbral, bloqueada, salida |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/RoutineCard.jsx` | MODIFY |
| `frontend/src/components/RoutineCard.module.css` | MODIFY |
| `frontend/src/components/__tests__/RoutineCard.test.jsx` | MODIFY |
| `frontend/src/pages/__tests__/DashboardPage.test.jsx` | MODIFY (solo si la secuencia asíncrona lo exige) |
| `frontend/src/i18n/en.json` | MODIFY |
| `frontend/src/i18n/es.json` | MODIFY |
| `frontend/src/i18n/gl.json` | MODIFY |

## Execution evidence

**Date**: 2026-11-04
**Branch**: `feat/swipe-to-complete-routines`
**Modified files**:
- `frontend/src/components/RoutineCard.jsx` — two-layer row: action layer (check `<button>` + label) behind a `<Link>` card driven by `useSwipeAction`; exit sequence `rest → leaving → collapsing → onMarkDone(id, { revert })` on timers (`EXIT_MS` 180, `COLLAPSE_MS` 140, exported); blocked state with `aria-disabled` + `title` and a nudge; `completing` makes the check inert; vibration on arming; pending completion fires on unmount; status `border-left` tokens removed (dot/text kept). Old `doneButton` gone.
- `frontend/src/components/RoutineCard.module.css` — row/clip/card/layer styles, resting offset 4px touch / 44px `(hover: hover) and (pointer: fine)` (as `margin-left`, so the card narrows instead of being clipped), hover nudge, armed/blocked/leaving states, pop + stroke draw, height collapse via `grid-template-rows`, `prefers-reduced-motion` block, focus-visible reveal of the check on touch layouts.
- `frontend/src/components/__tests__/RoutineCard.test.jsx` — rewritten around the layers (11 concepts from Step 5 + unmount mid-exit + T165 available-vs-total + dot status tests replacing the border-class tests). 32 tests.
- `frontend/src/pages/DashboardPage.jsx` — `markDone(routineId, { revert })` calls `revert()` before opening the lot picker (see decisions).
- `frontend/src/hooks/useSwipeAction.js` + its test — `BLOCKED_RESISTANCE` 0.3 → 0.5, `BLOCKED_MAX_RATIO` 0.25 → 0.4 (see decisions).
- `frontend/src/i18n/{en,es,gl}.json` — `card.markDone`, `card.swipeDone` added; `card.done` removed (525 keys each).
- `e2e/tests/helpers/routines.js` — `markRoutineDone` waits for the log POST response (see decisions); header comment describes the check.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Card + dashboard unit tests (50) | `docs/tasks/evidence/T101/unit.txt` | PASS |
| 2 | Full suite + coverage (1818; 97.71 / 95.37 / 96.82 / 98.69) | `docs/tasks/evidence/T101/coverage.txt` | PASS |
| 3 | Lint + format | `docs/tasks/evidence/T101/lint.txt` | PASS |
| 4 | i18n parity (525 × 3, both keys present) | `docs/tasks/evidence/T101/i18n.txt` | PASS |
| 5 | Old button gone (`btnIconDone` grep empty) | `docs/tasks/evidence/T101/no_old_button.txt` | PASS |
| 6 | `cardBorder*` kept and used by RoutineDetailPage | `docs/tasks/evidence/T101/borders_kept.txt` | PASS |
| 7 | Routine E2E specs + helpers.smoke, 3 runs × 13 passed, `--retries=0` | `docs/tasks/evidence/T101/e2e_routines.txt` | PASS |
| 8 | Visual review: touch rest, mouse rest, hover, drag, threshold, blocked drag/rest, exit | `docs/tasks/evidence/T101/visual/*.png` | PASS |

### Design decisions

- **Timers, not `transitionend`**, drive the exit: a medication log must never hang on an event the browser can skip. Durations live in JS and reach the CSS as custom properties. Total 320 ms keeps `offline-mutations`' 500 ms "leaves Today" budget without touching the spec.
- **E2E failures diagnosed (2, both from this change):** (a) test drift — `routine-completion` reloaded right after the click, before the delayed POST was sent; `markRoutineDone` now waits for the log response (same pattern `offline-mutations` already used). (b) My bug — the blocked check's accessible name had become "No stock available"; restored to `card.markDone` with the reason in `title`, as the task specified.
- **Lot picker revert pulled forward from T102**: without it, a lot-selection routine would stay collapsed while the picker is open and after a cancel. One line in `markDone`; T102 adds its dedicated tests. The online error path needs no revert: the optimistic move unmounts the card and the rollback mounts a fresh one at rest.
- **Blocked constants retuned** after the visual review: at 25 % the label read "No stock ava…". 40 % cap with 0.5 resistance (reached at 80 % of the width) and a wrapping label fit "No stock / available". T100 tests updated accordingly (still 17 passing, 100 % coverage).
- Resting offset is a `margin-left`, the drag a `transform`: a translated card would have its chevron clipped by the row's `overflow: hidden`.

## Code Review — RETURNED

**Date**: 2026-11-05

Reviewed on the current working tree, which also carries T102/T103 changes to the same files.

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | Backend lint | `docs/tasks/evidence/T101/qa/ruff_check.txt` — "All checks passed!", exit 0 | PASS |
| 2 | Backend format | `docs/tasks/evidence/T101/qa/ruff_format.txt` — "89 files already formatted", exit 0 | PASS |
| 3 | Frontend lint | `docs/tasks/evidence/T101/qa/eslint.txt` — exit 0 | PASS |
| 4 | Frontend format | `docs/tasks/evidence/T101/qa/prettier.txt` — all files use Prettier style | PASS |
| 5 | Card + dashboard tests (DoD 1), 3 consecutive runs | `docs/tasks/evidence/T101/qa/unit_card_dashboard.txt` — 58 passed each run | PASS |
| 6 | Coverage of `RoutineCard.jsx` from its affected test files | `docs/tasks/evidence/T101/qa/coverage_frontend.txt` (card tests alone: branches 92.75 %, uncovered `92,114,208,237-240`, below the 93 % gate) and `docs/tasks/evidence/T101/qa/coverage_frontend_with_dashboard.txt` (card + dashboard tests: branches 95.65 %, uncovered `92,114,208`) | **FAIL** |
| 7–15 | Backend coverage, full suites, E2E, functional DoD 4–8, scope, code review | — | Not run (a coverage failure returns immediately) |

### Blockers

- **B1**: `frontend/src/components/RoutineCard.jsx` has three uncovered branches, all unreachable from the API (`docs/tasks/evidence/T101/qa/dod_uncovered_branches_origin.txt`):
  - `:92` — `routine.owner_display_name ?? ''`. The serializer always sends `owner_display_name` from `User.display_name`, which returns the full name or, failing that, the email: never null.
  - `:114` — `Number(routine.stock_usage ?? 1)`.
  - `:208` — `{routine.stock_usage ?? 1} × …`. `Routine.stock_usage` is a non-null `PositiveIntegerField(default=1)` and the dashboard serializer always includes it.

  All three were already on `main` (lines 52, 74 and 117 there), so T101 did not introduce them, but T101 rewrote this file and the rule covers the whole modified file. Expected: remove the dead `??` fallbacks rather than test impossible inputs. Then `RoutineCard.jsx` should report no uncovered lines when run with `RoutineCard.test.jsx` + `DashboardPage.test.jsx`. `RoutineDetailPage.jsx:160` has the same `stock_usage ?? 1` and can be cleaned in the same pass, though it is outside this task's files.

### Observations (non-blocking, for the next pass)

- `RoutineCard.test.jsx` alone leaves the `highlighted` branches (`:237-240`, added in T102) uncovered; only `DashboardPage.test.jsx` reaches them. A card-level test of the `highlighted` prop would keep the card's own tests self-sufficient. That belongs to T102's review.

### Required action

Run `/dev-3-run T101` to fix the listed blockers.

## Execution evidence — B1 fix

**Date**: 2026-11-05
**Modified files**:
- `frontend/src/components/RoutineCard.jsx` — removed the three dead fallbacks: `owner_display_name ?? ''` (`User.display_name` falls back to the email, never null), and both `stock_usage ?? 1` (`PositiveIntegerField(default=1)`, always serialized). No client code builds routine objects: `useCreateRoutine` has no optimistic insert and `useUpdateRoutine` only merges patches into server objects.
- `frontend/src/pages/RoutineDetailPage.jsx` — same `stock_usage ?? 1` removed (outside the task's files; named by the review).
- `frontend/src/components/__tests__/RoutineCard.test.jsx` — `baseRoutine` now carries `stock_usage: 1` like every API payload; new test "flags the row as highlighted only while the prop is set" (the review's observation), so the card's own tests cover it without `DashboardPage.test.jsx`.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | `RoutineCard.jsx` coverage from `RoutineCard.test.jsx` alone: 100 / 100 / 100 / 100, no uncovered lines | `docs/tasks/evidence/T101/fix_coverage_card_only.txt` | PASS |
| 2 | Card + dashboard + detail tests, 3 runs: 129 passed each | `docs/tasks/evidence/T101/fix_unit_3runs.txt` | PASS |
| 3 | Lint + format | `docs/tasks/evidence/T101/fix_lint.txt` | PASS |
| 4 | Full suite + coverage gates: 1841 passed, 97.73 / 95.57 / 96.84 / 98.7 | `docs/tasks/evidence/T101/fix_coverage_full.txt` | PASS |

### Not changed

- `StockRow.jsx:49` has the same `owner_display_name ?? ''`. It belongs to the inventory series, not to this task. It is left for that area's review.

## Code Review — APPROVED

**Date**: 2026-11-05

Second QA pass, after the B1 fix. Every check was re-run from scratch on the current working tree, which also carries T102/T103 changes to the same files.

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | Backend lint | `docs/tasks/evidence/T101/qa/ruff_check.txt` — "All checks passed!", exit 0 | PASS |
| 2 | Backend format | `docs/tasks/evidence/T101/qa/ruff_format.txt` — "89 files already formatted", exit 0 | PASS |
| 3 | Frontend lint (DoD 3) | `docs/tasks/evidence/T101/qa/eslint.txt` — exit 0 | PASS |
| 4 | Frontend format (DoD 3) | `docs/tasks/evidence/T101/qa/prettier.txt` — all files use Prettier style | PASS |
| 5 | Card + dashboard + detail tests (DoD 1), 3 back-to-back runs | `docs/tasks/evidence/T101/qa/unit_card_dashboard.txt` — 129 passed each run, exit 0 | PASS |
| 6 | Coverage of `RoutineCard.jsx` from `RoutineCard.test.jsx` alone | `docs/tasks/evidence/T101/qa/coverage_frontend.txt` — 100 / 100 / 100 / 100, no uncovered lines | PASS |
| 6b | Coverage of the one changed line in `RoutineDetailPage.jsx` (:159) | `docs/tasks/evidence/T101/qa/coverage_frontend_detail.txt` — uncovered `249-253,486` only, both unchanged from `main` (main :251, :488); :159 is covered | PASS |
| 7 | Backend coverage | — | N/A (no backend changes) |
| 8 | Backend full suite | `docs/tasks/evidence/T101/qa/backend_full.txt` — "Ran 759 tests", OK | PASS |
| 9 | Frontend full suite + coverage gates (DoD 2) | `docs/tasks/evidence/T101/qa/frontend_full.txt` — 106 files, 1841 passed; 97.73 / 95.57 / 96.84 / 98.7; `RoutineCard.jsx` 100 across the board | PASS |
| 10 | E2E, full `chromium-dev` suite, `--retries=0` (DoD 7 and more) | `docs/tasks/evidence/T101/qa/e2e.txt` — 106 passed, exit 0 | PASS |
| 11a | i18n parity (DoD 4) | `docs/tasks/evidence/T101/qa/dod_i18n.txt` — `[ 526, 526, 526 ] true true` | PASS |
| 11b | Old button gone (DoD 5) | `docs/tasks/evidence/T101/qa/dod_no_old_button.txt` — grep exit 1, no match | PASS |
| 11c | `cardBorder*` kept and used (DoD 6) | `docs/tasks/evidence/T101/qa/dod_borders_kept.txt` — 3 definitions in `cards.module.css`, 4 uses in `RoutineDetailPage.jsx` | PASS |
| 11d | Visual review (DoD 8), captured independently | `docs/tasks/evidence/T101/qa/dod_visual.txt` (3 passed) and `docs/tasks/evidence/T101/qa/visual/*.png`, produced by `visual/qa-t101-visual.spec.js`: touch rest at 375 px (4 px strip), mouse rest (44 px strip + check), hover on the check (6 px nudge), drag, armed threshold ("Done", solid green), blocked rest and blocked drag (hatched red, capped, "No stock available" fits), exit | PASS |
| 12 | Scope | All files in "Files to create/modify" changed; the B1 fix removed exactly the three fallbacks plus the `RoutineDetailPage` one the review named | PASS |
| 13 | Code review | See below | PASS |

### Observations

- B1 is fixed properly. The dead fallbacks were deleted, not tested around. The fixture now carries `stock_usage: 1` like every API payload, and the new `highlighted` test makes the card's own tests self-sufficient (100 % from `RoutineCard.test.jsx` alone).
- `RoutineCard.jsx` reads well. The exit runs on timers, a pending completion still fires on unmount, `revert` clears both timers and the pending call, and the blocked check stays focusable through `aria-disabled`, with its reason in `title`.
- Non-blocking, outside this task:
  - `DashboardPage.jsx:93` (the toast's Undo `onClick`) and `:155` (offline "new routine" button) are uncovered in the full run. Neither line was changed on this branch. The Undo one is worth a dashboard test when T102 is reviewed.
  - `StockRow.jsx:49` still has `owner_display_name ?? ''`, as the fix notes.
