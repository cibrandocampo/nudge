# T100 — Hook `useSwipeAction`: el gesto de deslizar

## Context

La serie T099–T103 sustituye el botón «Hecho» de las tarjetas de rutina por un
gesto: **deslizar la tarjeta hacia la derecha la completa**, al estilo de Gmail
en el móvil. Esta tarea construye solo el gesto, como hook reutilizable y sin
UI. `RoutineCard` lo consume en T101.

No se añade ninguna librería: el repo usa hooks propios
(`useFieldDisclosure`, `useScannerAvailable`…) y para un único gesto horizontal
bastan Pointer Events.

El repo no tiene aún ningún manejo de `prefers-reduced-motion`; este hook lo
introduce.

Plan: `docs/plans/swipe-to-complete-routines.md` (secciones «The swipe, frame by
frame» y «Gesture mechanics»).

**Dependencies**: None.

## Objective

Un hook `useSwipeAction` en `frontend/src/hooks/useSwipeAction.js` que convierte
un arrastre horizontal en: un desplazamiento en vivo, un estado «umbral
cruzado» y un compromiso (commit) o un retorno al soltar. Debe distinguir
scroll vertical de arrastre, permitir el tap normal, y estar cubierto por tests
en todas sus ramas.

## Step 1 — Contrato del hook

```js
const swipe = useSwipeAction({
  enabled,        // false mientras hay una mutación en curso: no se mueve
  blocked,        // true si la rutina no tiene stock: resiste y vuelve
  onCommit,       // llamado al soltar pasado el umbral (no bloqueada)
  onBlockedAttempt, // opcional: llamado al soltar una bloqueada pasado su tope
})

swipe.handlers   // { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onClickCapture }
swipe.offset     // px actuales (>= 0 salvo la pequeña resistencia a la izquierda)
swipe.progress   // 0..1, distancia / umbral (para que la UI escale el ✓)
swipe.armed      // true mientras soltar ahora comprometería
swipe.dragging   // true durante el arrastre
swipe.reset()    // vuelve a reposo (p. ej. tras cancelar el modal de lotes)
```

El hook **no** anima la salida ni llama a la mutación por sí mismo: devuelve
estado y llama a `onCommit`. La animación de salida, la secuencia
«salir → registrar» y el modal de lotes son de T101/T102.

El ancho de referencia para el umbral se mide del elemento que recibe los
handlers (`event.currentTarget.getBoundingClientRect().width`) en
`pointerdown`.

## Step 2 — Mecánica

Todas las constantes, con nombre y comentario, al principio del fichero:

| Constante | Valor de partida | Uso |
|-----------|------------------|-----|
| `AXIS_LOCK_PX` | 10 | Movimiento antes de decidir eje |
| `THRESHOLD_RATIO` | 0.38 | Fracción del ancho que arma el commit |
| `FLICK_VELOCITY` | 0.6 px/ms | Velocidad hacia la derecha que compromete aunque no llegue al umbral |
| `LEFT_RESISTANCE` | 0.15 | Factor del desplazamiento hacia la izquierda |
| `LEFT_MAX_PX` | 16 | Tope hacia la izquierda |
| `BLOCKED_RESISTANCE` | 0.3 | Factor del desplazamiento de una bloqueada |
| `BLOCKED_MAX_RATIO` | 0.25 | Tope de una bloqueada, fracción del ancho |

Comportamiento:

1. **Bloqueo de eje.** Hasta `AXIS_LOCK_PX` no se mueve nada. Si el movimiento
   es mayoritariamente vertical, el gesto queda **ignorado hasta el
   `pointerup`** (es scroll). Si es horizontal, se captura el puntero
   (`setPointerCapture`) y empieza el arrastre.
2. **Derecha**: `offset` sigue al dedo 1:1. `progress = offset / umbral`,
   recortado a 1. `armed = offset >= umbral`. Volver por debajo del umbral
   desarma.
3. **Izquierda**: `offset` negativo amortiguado por `LEFT_RESISTANCE`, nunca
   más allá de `-LEFT_MAX_PX`. Nunca arma.
4. **Bloqueada** (`blocked`): hacia la derecha se amortigua con
   `BLOCKED_RESISTANCE` hasta `BLOCKED_MAX_RATIO` del ancho. Nunca arma.
5. **Soltar**:
   - armada, o velocidad ≥ `FLICK_VELOCITY` hacia la derecha (no bloqueada) →
     `onCommit()`. El `offset` se queda donde está; la UI decide la salida.
   - bloqueada y llegó a su tope → `onBlockedAttempt?.()` y vuelve a 0.
   - en cualquier otro caso → vuelve a 0.
6. **`pointercancel`** (gesto del sistema, el navegador toma el scroll) →
   vuelve a 0, **nunca** compromete.
7. **Tap vs arrastre**: si el puntero recorrió más de `AXIS_LOCK_PX` en
   horizontal, el siguiente `click` se anula en fase de captura
   (`onClickCapture` → `preventDefault` + `stopPropagation`). Un tap normal
   pasa intacto, para que la tarjeta siga abriendo el detalle.
8. **`enabled === false`**: los handlers no hacen nada.
9. **Movimiento reducido**: exponer `swipe.reducedMotion` (lectura de
   `matchMedia('(prefers-reduced-motion: reduce)')`, que se actualiza si cambia
   la preferencia). El hook no cambia su lógica con ello; la UI (T101) lo usa
   para quitar transiciones.

La velocidad se calcula con los últimos ~100 ms de movimiento, no desde el
`pointerdown`, para que un arrastre lento que acaba con un tirón rápido cuente
como flick.

## Step 3 — Tests

`frontend/src/hooks/__tests__/useSwipeAction.test.jsx`, montando el hook en un
componente de prueba con un `div` que recibe los handlers y un ancho simulado
(`getBoundingClientRect` mockeado a 300 px). Eventos con `fireEvent.pointerDown/
Move/Up/Cancel` y `clientX/clientY`; tiempo con `vi.useFakeTimers()` +
`vi.setSystemTime` para la velocidad.

Un test por concepto:

1. Movimiento menor que `AXIS_LOCK_PX` → offset 0, no hay arrastre.
2. Movimiento vertical → ignorado hasta `pointerup`, aunque después se mueva en
   horizontal.
3. Arrastre a la derecha por debajo del umbral → `progress` proporcional,
   `armed` false; al soltar vuelve a 0 y no llama `onCommit`.
4. Cruzar el umbral arma; volver por debajo desarma.
5. Soltar armado → `onCommit` una vez.
6. Flick rápido por debajo del umbral → `onCommit`.
7. Arrastre lento que acaba en tirón → `onCommit` (ventana de velocidad).
8. Arrastre a la izquierda → offset negativo acotado a `-LEFT_MAX_PX`, nunca
   `onCommit`.
9. Bloqueada → offset acotado, nunca arma, flick no compromete;
   `onBlockedAttempt` al soltar en el tope.
10. `pointercancel` armado → vuelve a 0, sin `onCommit`.
11. Tras un arrastre, el `click` siguiente se anula; tras un tap, el `click`
    llega al hijo.
12. `enabled: false` → nada se mueve.
13. `reset()` devuelve a reposo.
14. `reducedMotion` refleja `matchMedia` y reacciona a su `change`.

## DoD — Definition of Done

1. Tests del hook pasan:
   `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/hooks/__tests__/useSwipeAction.test.jsx`
2. Cobertura del fichero del hook: 100 % de líneas y ramas
   (`npx vitest run --coverage --coverage.include=src/hooks/useSwipeAction.js`).
3. Suite completa del frontend con cobertura, gates verdes:
   `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage`
4. Lint y formato limpios.
5. Sin dependencias nuevas: `git diff chore/deps-latest-in-major -- frontend/package.json frontend/package-lock.json`
   no muestra cambios. (La rama se apiló en T103 sobre `chore/deps-latest-in-major`;
   contra `main` el diff incluye la subida de dependencias de esa base, que no es
   de esta tarea. Cuando esa rama se fusione, la comparación vuelve a ser contra `main`.)

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests del hook | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/hooks/__tests__/useSwipeAction.test.jsx 2>&1` | `evidence/T100/hook_tests.txt` | 0 failed; al menos los 14 conceptos del Step 3 (18 tests tras el QA) |
| 2 | Cobertura del hook | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/hooks/__tests__/useSwipeAction.test.jsx --coverage --coverage.include=src/hooks/useSwipeAction.js 2>&1` | `evidence/T100/hook_coverage.txt` | 100 % lines y branches |
| 3 | Suite + cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage 2>&1` | `evidence/T100/coverage.txt` | gates superados |
| 4 | Lint + formato | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend sh -c "npm run lint && npm run format:check" 2>&1` | `evidence/T100/lint.txt` | exit 0 |
| 5 | Sin dependencias nuevas | `git diff chore/deps-latest-in-major -- frontend/package.json frontend/package-lock.json` | `evidence/T100/no_deps.txt` | salida vacía |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/hooks/useSwipeAction.js` | CREATE |
| `frontend/src/hooks/__tests__/useSwipeAction.test.jsx` | CREATE |

## Execution evidence

**Date**: 2026-11-04
**Branch**: `feat/swipe-to-complete-routines`
**Modified files**:
- `frontend/src/hooks/useSwipeAction.js` — CREATE. Pointer Events gesture: axis lock, 1:1 right drag, damped/capped left and blocked drags, threshold arming, flick velocity over the last 100 ms, `pointercancel` never commits, post-drag click suppression in capture phase, `reducedMotion` from `matchMedia` with live updates. Constants exported with comments.
- `frontend/src/hooks/__tests__/useSwipeAction.test.jsx` — CREATE. 17 tests: the 14 from Step 3 (the blocked case split into "attempt at cap" and "short of the cap") plus "second pointer ignored" and "release with no elapsed time is not a flick".

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Hook tests (17 passed; 3 consecutive runs green) | `docs/tasks/evidence/T100/hook_tests.txt` | PASS |
| 2 | Hook coverage 100 % stmts / branches / funcs / lines | `docs/tasks/evidence/T100/hook_coverage.txt` | PASS |
| 3 | Full suite + coverage (1812 tests; 97.69 / 95.33 / 96.79 / 98.67) | `docs/tasks/evidence/T100/coverage.txt` | PASS |
| 4 | Lint + format | `docs/tasks/evidence/T100/lint.txt` | PASS |
| 5 | No new dependencies (empty diff of `package.json`) | `docs/tasks/evidence/T100/no_deps.txt` | PASS |

### Design decisions

- A flick only commits with a positive offset: a fast move back to the right that still ends left of the origin is not a completion.
- Release velocity is guarded against zero elapsed time (otherwise `x / 0` = Infinity would commit any synthetic instant release).
- `setPointerCapture` is called directly (no optional chaining): every target browser supports it; tests stub it on `Element.prototype`.
- The test harness publishes the hook's return value from a `useEffect`, because assigning a module variable during render trips `react-hooks/globals`.
- If `enabled` flips to false mid-drag, the in-flight gesture is simply abandoned; T101 disables only while a mutation is in flight, after a commit.

**Amended in T101** (2026-11-04): `BLOCKED_RESISTANCE` 0.3 → 0.5 and `BLOCKED_MAX_RATIO` 0.25 → 0.4 after the visual review (the blocked label did not fit). Tests updated; `hook_coverage.txt` regenerated (17 passed, 100 %).

## Code Review — RETURNED

**Date**: 2026-11-04

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | Backend lint | `docs/tasks/evidence/T100/qa/ruff_check.txt` — "All checks passed!" | PASS |
| 2 | Backend format | `docs/tasks/evidence/T100/qa/ruff_format.txt` — "89 files already formatted" | PASS |
| 3 | Frontend lint | `docs/tasks/evidence/T100/qa/eslint.txt` — exit code 0 | PASS |
| 4 | Frontend format | `docs/tasks/evidence/T100/qa/prettier.txt` | PASS |
| 5 | Targeted unit tests | `docs/tasks/evidence/T100/qa/unit_useSwipeAction.txt` — 17 passed | PASS |
| 6 | Coverage of `useSwipeAction.js` | `docs/tasks/evidence/T100/qa/coverage_frontend.txt` — 100 / 100 / 100 / 100 | PASS |
| 7 | Backend coverage | — | N/A (frontend-only) |
| 8 | Backend full suite | `docs/tasks/evidence/T100/qa/backend_full.txt` — Ran 759, OK | PASS |
| 9 | Frontend full suite | `docs/tasks/evidence/T100/qa/frontend_full.txt` — 106 files, 1837 passed | PASS |
| 10 | E2E `chromium-dev`, `--retries=0` | `docs/tasks/evidence/T100/qa/e2e.txt` — 106 passed | PASS |
| 11 | DoD 5: no new dependencies | `docs/tasks/evidence/T100/qa/dod_no_deps.txt` — empty diff against the branch base `chore/deps-latest-in-major` (the literal `git diff main` now also shows that base's dependency bump, since the branch was stacked in T103) | PASS |
| 12 | Scope | Contract, constants, mechanics 1–9 and the 14 test concepts present | PASS |
| 13 | Code review | B1, B2 — reproduced in `docs/tasks/evidence/T100/qa/dod_probe_pointers.txt` | **FAIL** |

### Blockers

- **B1**: `frontend/src/hooks/useSwipeAction.js:84-96` — `onPointerDown` starts a new gesture for any pointer, replacing the one in progress. On a touch screen a second finger fires its own `pointerdown` first, takes over the drag and can commit (probe: second finger commits = 1). The existing test "ignores a second pointer while the first one drags" never sends the second pointer's `pointerdown`, so it does not cover what a real second touch does and its name overstates the guarantee. Expected: only the primary pointer (`event.isPrimary`) starts a gesture; a second touch neither replaces nor moves it; the test sends the second pointer's `pointerdown` too.
- **B2**: same function — a non-primary mouse button (right/middle, `event.button !== 0`) starts a gesture, so a right-button drag completes a routine (probe: right-button commits = 1). Expected: only the main button starts a gesture; a test proves a right-button drag does nothing.

### Required action

Run `/dev-3-run T100` to fix the listed blockers.

## Execution evidence — re-run after QA (B1, B2)

**Date**: 2026-11-04
**Modified files**:
- `frontend/src/hooks/useSwipeAction.js` — `onPointerDown` ignores a pointer that is not primary (`!event.isPrimary`: a second touch) or not the main button (`event.button !== 0`: right/middle mouse).
- `frontend/src/hooks/__tests__/useSwipeAction.test.jsx` — **B1**: "ignores a second finger that touches down while the first one drags" now sends the second pointer's `pointerdown` (non-primary), its move past the threshold and its lift, then proves the first finger still owns the drag and commits. **B2**: new "ignores a drag started with a non-primary mouse button". The `down` helper declares `isPrimary: true, button: 0` explicitly (jsdom defaults `isPrimary` to false).
- `frontend/src/components/__tests__/RoutineCard.test.jsx` — its `swipeRight` helper declares the primary pointer the same way.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| B1/B2 | Hook tests: 18 passed (both new behaviours listed), 3 consecutive runs | `docs/tasks/evidence/T100/hook_tests.txt` | PASS |
| 2 | Hook coverage 100 / 100 / 100 / 100 | `docs/tasks/evidence/T100/hook_coverage.txt` | PASS |
| 3 | Full suite + coverage: 1838 passed; 97.73 / 95.46 / 96.84 / 98.7 | `docs/tasks/evidence/T100/coverage.txt` | PASS |
| 4 | Lint + format | `docs/tasks/evidence/T100/lint.txt` | PASS |
| 5 | No new dependencies (diff against the branch base) | `docs/tasks/evidence/T100/no_deps.txt` | PASS |
| — | E2E: swipe, routine-completion, dashboard (Playwright's mouse is the primary pointer): 16 passed | `docs/tasks/evidence/T100/e2e_swipe.txt` | PASS |

### Notes

- The first full-coverage attempt failed with `ENOENT /app/coverage/.tmp/coverage-0.json` (all tests had passed): another session was running T099's QA in the same container and both coverage runs shared `/app/coverage`. Re-run with `--coverage.reportsDirectory=/tmp/coverage-t100`; not a code issue.
- QA note on DoD 5 (row 11 of the review) applied to the task itself: DoD 5 and evidence row 5 now compare against the branch base `chore/deps-latest-in-major` instead of `main`, with the reason; the literal command returns empty (`docs/tasks/evidence/T100/no_deps.txt`). Evidence row 1's condition now reads "at least the 14 Step 3 concepts" (18 tests after QA) instead of a fixed 14.

## Execution evidence — second QA pass findings (`docs/tasks/evidence/T100/qa/dod_review_probes*.txt`)

**Date**: 2026-11-04
The second QA run (all phases green: 1838 frontend, 759 backend, 106 E2E, lint, format, 100 % hook coverage) left two probes on the tests, now fixed in `frontend/src/hooks/__tests__/useSwipeAction.test.jsx`:

- **No test asserted `setPointerCapture`** (probe: `matches=0`). It was only stubbed, so removing the capture — the reason the card keeps following a finger that leaves it — passed every test. New test "captures the pointer once the drag is horizontal, never for a scroll": not called for a vertical gesture nor below the axis lock, called once with the pointer id after it. Mutation check: with the capture line removed from the hook, exactly this test fails (1 failed / 19 passed); hook restored.
- **"ignores a second finger…" opened with a stray `pointerCancel`** (probe: line 225), there only to reach the `!gesture` branch of `onPointerCancel` — a second concept inside one test. Removed from it and given its own test: "ignores a pointercancel that arrives with no gesture in progress" (nothing changes, and the next swipe still commits).

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Hook tests: 20 passed, 3 consecutive runs | `docs/tasks/evidence/T100/hook_tests.txt` | PASS |
| 2 | Hook coverage 100 / 100 / 100 / 100 | `docs/tasks/evidence/T100/hook_coverage.txt` | PASS |
| 3 | Full suite + coverage: 1840 passed; 97.73 / 95.46 / 96.84 / 98.7 | `docs/tasks/evidence/T100/coverage.txt` | PASS |
| 4 | Lint + format | `docs/tasks/evidence/T100/lint.txt` | PASS |

## Code Review — APPROVED

**Date**: 2026-11-04 (third QA pass, after the second pass's probes were fixed)

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | Backend lint | `docs/tasks/evidence/T100/qa/ruff_check.txt` — "All checks passed!", exit 0 | PASS |
| 2 | Backend format | `docs/tasks/evidence/T100/qa/ruff_format.txt` — "89 files already formatted", exit 0 | PASS |
| 3 | Frontend lint | `docs/tasks/evidence/T100/qa/eslint.txt` — exit 0 | PASS |
| 4 | Frontend format | `docs/tasks/evidence/T100/qa/prettier.txt` — all files use Prettier style | PASS |
| 5 | Hook tests (DoD 1), 3 consecutive runs | `docs/tasks/evidence/T100/qa/unit_useSwipeAction.txt` — 20 passed each run | PASS |
| 6 | Hook coverage (DoD 2) | `docs/tasks/evidence/T100/qa/coverage_frontend.txt` — `useSwipeAction.js` 100 / 100 / 100 / 100, no uncovered lines | PASS |
| 7 | Backend coverage | — | N/A (frontend-only task) |
| 8 | Backend full suite | `docs/tasks/evidence/T100/qa/backend_full.txt` — Ran 759, OK | PASS |
| 9 | Frontend full suite + gates (DoD 3) | `docs/tasks/evidence/T100/qa/frontend_full.txt` — 106 files, 1840 passed; 97.73 / 95.46 / 96.84 / 98.7 vs 95 / 93 / 95 / 95 | PASS |
| 10 | E2E `chromium-dev`, `--retries=0`, image rebuilt | `docs/tasks/evidence/T100/qa/e2e.txt` — 106 passed, including the 8 `routine-swipe.spec.js` tests | PASS |
| 11 | DoD 4: `npm run lint && npm run format:check` | `docs/tasks/evidence/T100/qa/dod_lint.txt` — exit 0 | PASS |
| 12 | DoD 5: no new dependencies | `docs/tasks/evidence/T100/qa/dod_no_deps.txt` — `chore/deps-latest-in-major` resolves to `dc82fed`; diff of `frontend/package.json` against it is empty | PASS |
| 13 | Capture test catches a removed capture (independent mutation check) | `docs/tasks/evidence/T100/qa/dod_mutation_capture.txt` — a temporary copy of the hook without the `setPointerCapture` line fails exactly "captures the pointer once the drag is horizontal, never for a scroll" (1 failed / 19 passed); copies deleted, real source untouched | PASS |
| 14 | Scope | Contract, constants, mechanics 1–9, the 14 Step 3 concepts, plus the second-touch, non-primary-button, zero-elapsed, stray-cancel and pointer-capture tests | PASS |
| 15 | Code review | Hook unchanged since the second pass (re-read after the dev-side mutation check: line 113 restored); both probe findings fixed, one concept per test | PASS |

### Observations (non-blocking)

- If the browser fires no click after a drag (common on touch), `suppressClickRef` stays set until the next `pointerdown`; a keyboard-triggered click in that window would be swallowed. Unlikely in practice.
- **Evidence loss caused by this QA pass:** it cleared `docs/tasks/evidence/T100/qa/` before re-running (the evidence folder is gitignored), which deleted three historical probe files cited above: `dod_probe_pointers.txt` (first pass, B1/B2) and `dod_review_probes.txt` / `dod_review_probes_rerun.txt` (second pass). They can't be regenerated as they were, because the code they probed is now fixed. Their findings survive in the blocker text of the first review and in the "second QA pass findings" section.
