# T138 — Accesibilidad en CI: axe en la E2E sobre los 42 estados

## Context

Plan: [docs/plans/a11y-ci.md](../plans/a11y-ci.md) (P7 de la auditoría UX).

La auditoría midió la app con axe-core en un contenedor desechable; nada en el
repositorio comprueba accesibilidad. Esta tarea mete axe en la E2E, **bloqueante**
(serious/critical rompen el test), sobre los mismos 42 estados que capturó la
auditoría, a 412 px (Pixel 7) y 1280 px. Es la herramienta con la que T139,
T140 y T141 miden sus arreglos, y la que el CI ejecutará desde T142.

Mientras no se cierren T139–T141 el test **fallará**: es lo esperado. Esta
tarea se da por buena cuando sus fallos coinciden con la tabla del plan.

**Dependencies**: None.

## Objective

`e2e/tests/a11y.spec.js` + `e2e/tests/a11y/scenes.js` en el repo, con
`@axe-core/playwright` como dependencia de la E2E, que llevan la app a cada
uno de los 42 estados y fallan con un mensaje legible ante cualquier violación
serious o critical de WCAG 2.2 A/AA.

## Step 1 — Dependencia

1. Añadir `@axe-core/playwright` a `e2e/package.json` (`devDependencies`),
   versión exacta 4.x publicada hace al menos dos semanas (la auditoría usó
   `@4`). Regenerar `e2e/package-lock.json` dentro de un contenedor (nunca npm
   en el host).
2. Reconstruir la imagen: `docker build -f e2e/Dockerfile -t nudge-e2e ./e2e`.

## Step 2 — Escenas

`e2e/tests/a11y/scenes.js`: una lista de escenas `{ id, user, widths?, run(page, ctx) }`,
portada de la lista de la auditoría (`docs/plans/frontend-ux-audit/tools/capture.mjs`,
fichero local ignorado por git; léelo, no lo importes). Los 42 estados:

- login: `email`, `password`, `error`
- today: `main`, `lot-selection`, `pending-sync`, `empty`
- routine: `detail`, `log-date-modal`, `new`, `edit-phases`, `share-modal`
- inventory: `main`, `search-results`, `search-empty`, `filter-active`, `empty`
- product: `detail`, `no-regulatory`, `lots-expanded`, `recipient`, `add-lot-entry`, `add-lot-form`, `scanner`, `consume-modal`, `delete-lot-confirm`
- stock-form: `new`, `edit`
- groups: `main`
- history: `main`, `date-range`, `notes-editor`
- settings: `main`, `change-password`
- global: `offline-banner`, `offline-locked`, `toast-success`, `toast-error`, `conflict-modal`, `confirm-modal`, `install-banner`, `install-sheet`

Reglas:
- Usar los helpers existentes de `e2e/tests/helpers/` (`loginAs`, `SEED`,
  navegación, `offline.js`) en vez de los del script de la auditoría. Datos por
  `SEED`, nunca por nombre literal suelto.
- Usuarios: `cibran` (user1) por defecto; `maria` para `product__recipient`;
  `laura` (sin datos) para los estados vacíos.
- Sin conexión: los ganchos de desarrollo `__NUDGE_REACHABILITY_SET__` /
  `__NUDGE_REACHABILITY_LOCK__` (como hace la auditoría). Botones con
  `aria-disabled` se pulsan con `{ force: true }`.
- Escáner: la cámara falsa de `e2e/screenshots.js` / `capture.mjs`.
- Instalación (`install-banner`, `install-sheet`): contexto con user agent
  móvil (perfil Galaxy S8 o Pixel 7); en `d1280` no existen por diseño →
  `widths: ['m412']`.
- Cada escena termina **comprobando que llegó a su estado** (un `expect` sobre
  el elemento clave). Un estado no alcanzado es un fallo del test, nunca un
  paso en verde.
- No resembrar dentro del spec: el `global-setup.js` ya deja la semilla limpia.
  Las escenas que mutan datos (pending-sync, conflict, toasts) deshacen o usan
  datos que no afectan a otras escenas; si no es posible, se ordenan al final.

## Step 3 — Spec

`e2e/tests/a11y.spec.js` (proyecto `chromium-dev`): un test por escena × ancho
(`m412` = `devices['Pixel 7']`, `d1280` = 1280×800), nombre
`a11y › <id> › <width>`.

```js
// patrón, no implementación final
const results = await new AxeBuilder({ page })
  .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
  .analyze()
const blocking = results.violations.filter((v) => ['serious', 'critical'].includes(v.impact))
await testInfo.attach('axe.json', { body: JSON.stringify(results.violations, null, 2), contentType: 'application/json' })
expect(blocking, formatViolations(blocking)).toEqual([])
```

`formatViolations` lista regla, impacto, nº de nodos y los 3 primeros
selectores con su resumen (`failureSummary`), para que un CI en rojo diga qué
arreglar sin abrir artefactos. `moderate`/`minor` solo van en el adjunto.

## Step 4 — Medir

Ejecutar el spec contra el entorno de desarrollo y guardar la salida. Agrupar
los fallos por regla y comparar con la tabla del plan (`color-contrast`,
`label`, `label-content-name-mismatch`, `target-size`, `select-name`,
`aria-prohibited-attr`). Toda diferencia (regla nueva, estado distinto) se
explica en la evidencia antes de cerrar la tarea.

## DoD — Definition of Done

1. `e2e/package.json` declara `@axe-core/playwright` con versión exacta y el lock está regenerado (`grep '"@axe-core/playwright"' e2e/package.json`).
2. `scenes.js` define 42 escenas con los ids del Step 2 (`node -e` contando ids dentro del contenedor = 42).
3. El spec genera 82 tests (42 × 2 − 2 de instalación en escritorio): `npx playwright test --project=chromium-dev tests/a11y.spec.js --list` → 82.
4. Ningún test falla por no alcanzar su estado: todos los fallos son de axe (grep en la salida: 0 errores que no sean el `expect(blocking)`).
5. Las reglas que fallan son exactamente las de la tabla del plan (agrupación en la evidencia).
6. El resto de la E2E sigue en verde (`--project=chromium-dev` sin `a11y.spec.js`).

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Dependencia | `grep -n axe e2e/package.json` | `evidence/T138/dependency.txt` | versión exacta |
| 2 | Recuento | `docker run … nudge-e2e npx playwright test --project=chromium-dev tests/a11y.spec.js --list` | `evidence/T138/list.txt` | 82 tests |
| 3 | Ejecución | `docker run --rm --network host -e … -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --project=chromium-dev tests/a11y.spec.js --retries=0` | `evidence/T138/a11y_run.txt` | solo fallos de axe |
| 4 | Reglas | agrupación de los fallos por regla | `evidence/T138/rules.txt` | = tabla del plan |
| 5 | Resto de la E2E | misma orden sin el spec | `evidence/T138/e2e_rest.txt` | 0 fallos |

## Files to create/modify

| File | Action |
|------|--------|
| `e2e/package.json` | MODIFY |
| `e2e/package-lock.json` | MODIFY |
| `e2e/tests/a11y.spec.js` | CREATE |
| `e2e/tests/a11y/scenes.js` | CREATE |

## Execution evidence

**Date**: 2026-11-18
**Branch**: `feat/a11y-ci` (on top of `fix/land-offline-and-inventory-ux`, PR #108, not yet merged)
**Modified files**:
- `e2e/package.json`, `e2e/package-lock.json` — `@axe-core/playwright` 4.14.0 (exact; published 2026-10-15, the newest 4.x and older than two weeks).
- `e2e/tests/a11y/scenes.js` — CREATED: the 42 audit states as scenes (`user`, `widths`, `camera`, `run` → optional cleanup), each ending with an assertion that it reached its state; `setReachable`, `lookupIds`, `settle` helpers.
- `e2e/tests/a11y.spec.js` — CREATED: one test per scene × width (Pixel 7 touch, 1280×800), WCAG 2.2 A/AA tags, fails on serious/critical with a readable message, attaches the full axe result, reseeds after the suite.
- `e2e/fakeCamera.js` — CREATED: the fake-camera builder and its Chromium flags, extracted from `screenshots.js` so the spec and the screenshots share it.
- `e2e/screenshots.js` — MODIFIED: imports the camera from `fakeCamera.js` (no behaviour change).

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Exact dependency + lock | `docs/tasks/evidence/T138/dependency.txt` | PASS (4.14.0) |
| 2 | 42 scenes, 82 tests | `docs/tasks/evidence/T138/list.txt` | PASS (42 unique ids; 82 tests) |
| 3 | No test fails before axe (state not reached) | `docs/tasks/evidence/T138/a11y_run.txt`, `rules.txt` | PASS (78 failures, all axe; 0 setup) |
| 4 | Failing rules = the plan's table | `docs/tasks/evidence/T138/rules.txt` | PASS with one explained difference (below) |
| 5 | Rest of the E2E green | `docs/tasks/evidence/T138/e2e_rest.txt` | PASS (114 passed, chromium-dev without a11y) |
| 6 | Screenshots still build after the camera extraction (extra) | `docs/tasks/evidence/T138/screenshots_refactor.txt` | PASS (scan-lot included; PNGs restored) |

### Design decisions

- **The suite fails today by design** (blocking from day one): 78 of 82 tests, all from axe. It ships together with T139–T142 in one PR.
- **Rules vs the plan**: `color-contrast` 78/1 107, `label` 16/22, `label-content-name-mismatch` 10/20, `aria-prohibited-attr` 2/8, `select-name` 4/4 — identical. `target-size` is 7 tests/46 nodes instead of 5/44: the two install states report the routine card's ✓ visible behind them (Today), not the banner; and `product__add-lot-entry` / `add-lot-form` at m412 report «Open the notice» partly obscured by the fixed bottom bar after scrolling to «Add batch». T141 was updated with both.
- **Launch flags are file-wide**: Playwright refuses `launchOptions` in a describe, so the fake-camera flags apply to the whole spec (harmless, as in `screenshots.js`); only the scanner scene gets the camera permission.
- **English UI**: the E2E runs in English (seed language), so the audit's Spanish selectors became test ids or English names.
- **Data**: the scenes mutate little (a note, a queued completion cleared in cleanup); `afterAll` reseeds so later specs start from the seed. `a11y.spec.js` sorts first, right after the global seed.
- **Cost**: 4.7 min for the spec alone (82 analyses, a login per test). Measured again in T142 on the full suite.
