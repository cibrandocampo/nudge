# T106 — Colores de la tarjeta y del detalle: tiempo por tiempo, stock en su línea, franja con el estado de tiempo en reposo

## Context

Plan: [docs/plans/mobile-routines-visual-polish.md](../plans/mobile-routines-visual-polish.md), secciones 1 («Status colours», «Left strip») y 2.

La tarjeta de rutina (`frontend/src/components/RoutineCard.jsx`, de la serie
T099–T103) mezcla señales de color:

- `statusTokens(routine, { stockDepleted })` pinta el **punto y el texto del
  tiempo en rojo** cuando el stock no cubre una toma, aunque la rutina no esté
  vencida: «Replace glucose sensor — En 10 días» en rojo se lee como «urgente»
  cuando el problema es el stock.
- El **icono del paquete** siempre lleva color: `iconClassForStock`
  (`frontend/src/utils/stockSeverity.js:51`) devuelve verde para `ok`.
- La **franja izquierda** de 4 px (la capa de acción asomando, en táctil) es
  verde en toda tarjeta completable y roja rayada en las bloqueadas: una rutina
  atrasada muestra punto rojo junto a borde verde.
- `RoutineDetailPage.jsx` copia la regla antigua: `routineStockDepleted` pinta
  el borde (`borderClass`) en rojo.

Decisiones del usuario (ver plan):

| Elemento | Regla nueva |
|----------|-------------|
| Punto + texto del tiempo | Solo el estado de tiempo: verde no vencida, ámbar toca hoy, rojo atrasada. El stock **nunca** los recolorea |
| Línea del stock, stock suficiente (`ok` o sin caché) | Icono gris (sin tinte), texto como hoy: `1 × Brita filter cartridges` |
| Línea del stock, stock bajo (`low`) | Icono ámbar, texto como hoy |
| Línea del stock, no cubre una toma (`stockDepleted`) | Icono rojo, **línea en rojo** con el motivo: `Sin stock · Insulin pump cannulas` |
| Franja izquierda en táctil, en reposo | **El estado de tiempo**, como el punto: verde no vencida, ámbar toca hoy, rojo atrasada; **gris** si el stock bloquea la toma. El color de acción (verde, o rojo rayado si está bloqueada) **solo mientras se arrastra** y durante la salida. *(Revisado 2026-11-06, decisión del usuario: la primera versión, gris en todas, quitaba la contradicción pero también toda señal; ver «Revisión 2026-11-06»)* |
| Franja de 44 px con ✓ en ratón (`hover: hover` y `pointer: fine`) | Sin cambios: es un botón real y conserva su color (verde, o rojo rayado con ✕ si está bloqueada) |
| Detalle de la rutina | Mismo criterio: borde y estado según el tiempo; el motivo de stock en la fila del stock |

`stockDepleted` no cambia de definición (disponible < `stock_usage`, del
payload de la rutina). El gesto, el bloqueo del gesto y el botón ✓ bloqueado
(`aria-disabled`, `title`, sacudida) no cambian.

**Dependencies**: ninguna tarea de esta serie. Requiere T099–T103 aprobadas y
con commit (la tarjeta de dos capas). T107 va después (mismos ficheros).

## Objective

Al terminar, en la tarjeta y en el detalle cada color tiene un solo
significado: el tiempo se lee en el punto y su texto, el stock en su línea, y
en táctil la franja en reposo repite el estado de tiempo (gris si el stock
bloquea) y solo muestra el color de acción cuando el usuario arrastra.

## Step 1 — Estado de tiempo sin el stock

En `RoutineCard.jsx`, `statusTokens` pierde el parámetro `stockDepleted` y su
rama: depende solo de `is_due` / `is_overdue`. Actualizar el comentario de la
función y el docstring del componente (párrafo «The status lives in the
dot…»), que hoy hablan del borde de color y de la escalada por stock.

## Step 2 — La línea del stock lleva el estado del stock

En `RoutineCard.jsx`, en el bloque `routine.stock_name && (…)`:

- `stockDepleted` → el icono y el texto de la línea en rojo (clases de peligro
  ya existentes en `cards.module.css`; no inventar colores) y el texto pasa a la
  clave nueva `card.stockDepletedLine` con interpolación del nombre:
  - es: `Sin stock · {{stock}}`
  - en: `Out of stock · {{stock}}`
  - gl: `Sen stock · {{stock}}`
- Si no, la línea como hoy (`{stock_usage} × {stock_name}`) con el tinte de
  `iconClassForStock`.

En `stockSeverity.js`, `iconClassForStock`: `ok` deja de devolver
`cards.iconSuccess` y cae en el neutro (`null`). Si `cards.iconSuccess` queda
sin uso en `src/`, borrarla de `cards.module.css`.

## Step 3 — Franja en reposo (táctil)

> **Revisado 2026-11-06** (ver «Revisión 2026-11-06» al final): en reposo la
> franja ya no es gris en todas, sino el color del estado de tiempo de la fila
> (`data-status` = `ok` / `due` / `overdue` → `--c-success` / `--c-warning` /
> `--c-danger`), y gris (`--c-border`) solo en las bloqueadas. El texto de
> abajo es el de la primera versión; lo que no cambia es todo lo que no sea
> el color en reposo: arrastre, salida, teclado, ratón y movimiento reducido.

En `RoutineCard.module.css`, fuera de `(hover: hover) and (pointer: fine)`:
mientras la tarjeta está en reposo y no se arrastra, la capa de acción se ve
gris neutro (token existente de borde/superficie, p. ej. `--c-border`), sea
`idle` o `blocked`. Cuando `data-dragging="true"`, o la fase no es `rest`
(`leaving` / `collapsing`), la capa toma su color actual (verde / verde fuerte
armada / rojo rayado bloqueada).

Casos que no deben romperse:

- **Teclado en táctil**: con el ✓ enfocado (`.row:has(.check:focus-visible)`
  ya ensancha la franja a 44 px) la capa se ve con su color, porque el ✓ es lo
  que el usuario está a punto de pulsar.
- **Ratón**: la franja de 44 px conserva su color en reposo.
- `prefers-reduced-motion`: el cambio de gris a color es instantáneo.

## Step 4 — Detalle de la rutina

En `RoutineDetailPage.jsx`:

- `borderClass` deja de mirar `routineStockDepleted`: solo `is_due` /
  `is_overdue`, igual que la tarjeta.
- La fila del stock, cuando `routineStockDepleted`, muestra el mismo motivo en
  rojo (`card.stockDepletedLine` o una clave de detalle equivalente si la fila
  tiene otra forma; reutilizar si el texto encaja). El punto de severidad de
  esa fila (`stockDotClass`) se queda como está.
- El botón «Marcar como hecha» bloqueado no cambia.
- Actualizar el comentario que dice «Mirrors RoutineCard.statusTokens».

## Step 5 — Tests unitarios

Consultar `test-discipline`. Un concepto por test; reescribir, no borrar sin
sustituir:

- `RoutineCard.test.jsx`:
  - «escalates the dot to red when stock is depleted…» pasa a: una rutina no
    vencida **sin stock** mantiene el punto verde;
  - nuevo: sin stock, la línea muestra `Out of stock · <nombre>` con la clase
    de peligro, y no muestra `1 × <nombre>`;
  - «tints the stock icon green when … ok» pasa a: con `ok` el icono no lleva
    tinte;
  - los tests de `low` y `critical` siguen igual.
- `stockSeverity.test.js`: `stock_severity=ok → null`.
- `RoutineDetailPage.test.jsx`: el borde de una rutina no vencida sin stock es
  el de «no vencida», y la fila del stock muestra el motivo.

jsdom no aplica media queries: la franja se verifica en el navegador
(DoD 6), no en unit tests.

## DoD — Definition of Done

1. Tests afectados pasan:
   `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/RoutineCard.test.jsx src/pages/__tests__/RoutineDetailPage.test.jsx src/utils/__tests__/stockSeverity.test.js src/pages/__tests__/DashboardPage.test.jsx`
2. `RoutineCard.jsx`, `RoutineDetailPage.jsx` y `stockSeverity.js` sin líneas
   descubiertas al ejecutar sus tests con `--coverage` (`RoutineCard.jsx` con
   `RoutineCard.test.jsx` solo).
3. Suite completa con cobertura, gates verdes.
4. Lint y formato limpios.
5. Paridad i18n y `card.stockDepletedLine` en los tres ficheros.
6. **Franja**, medida en el navegador con `getComputedStyle` de
   `[data-testid="routine-action-layer"]`:
   - táctil (Playwright `devices['Pixel 7']`), en reposo: el mismo color gris
     en una tarjeta normal y en una bloqueada;
     **(revisado 2026-11-06: en reposo, verde / ámbar / rojo según el
     `data-status` de la fila y gris en la bloqueada, aunque esté atrasada)**
   - táctil, a mitad de arrastre: verde en la normal, fondo rayado en la
     bloqueada;
   - ratón (escritorio), en reposo: verde en la normal, rayado en la bloqueada.
7. E2E verdes en `chromium-dev`, `--retries=0`, 3 ejecuciones (incluye
   `routine-swipe`, `dashboard`, `routine-completion`, specs de stock
   agotado).
8. Capturas a 375 px (táctil) y en escritorio del dashboard sembrado
   (`make seed`): una rutina vencida, una no vencida, una sin stock y una con
   stock bajo.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests afectados | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/RoutineCard.test.jsx src/pages/__tests__/RoutineDetailPage.test.jsx src/utils/__tests__/stockSeverity.test.js src/pages/__tests__/DashboardPage.test.jsx 2>&1` | `evidence/T106/unit.txt` | 0 failed |
| 2 | Cobertura de los ficheros tocados | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run --coverage --coverage.reportsDirectory=/tmp/coverage-t106 --coverage.include=src/components/RoutineCard.jsx src/components/__tests__/RoutineCard.test.jsx 2>&1` y lo mismo para `RoutineDetailPage.jsx` y `stockSeverity.js` con sus tests | `evidence/T106/coverage_files.txt` | `Uncovered Line #s` vacío en los tres |
| 3 | Suite + cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t106 2>&1` | `evidence/T106/coverage.txt` | gates superados, 0 failed |
| 4 | Lint + formato | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend sh -c "npm run lint && npm run format:check" 2>&1` | `evidence/T106/lint.txt` | exit 0 |
| 5 | Paridad i18n | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend node -e "const l=['en','es','gl'].map(x=>new Set(Object.keys(require('./src/i18n/'+x+'.json'))));console.log(l.map(s=>s.size), l.every(s=>[...l[0]].every(k=>s.has(k))), l.every(s=>s.has('card.stockDepletedLine')))"` | `evidence/T106/i18n.txt` | tamaños iguales, `true true` |
| 6 | Color de la franja | Script Playwright en `nudge-e2e` (`--network host`), táctil con CDP `Input.dispatchTouchEvent` como `docs/tasks/evidence/fix-auth-and-sync/android.mjs`, y escritorio | `evidence/T106/strip_colors.txt` | los seis casos del DoD 6 |
| 7 | E2E | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:15173 -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --project=chromium-dev --retries=0 2>&1` (×3) | `evidence/T106/e2e_run{1,2,3}.txt` | 0 failed en las tres |
| 8 | Capturas | Mismo script del #6 | `evidence/T106/visual/*.png` | táctil y escritorio, los cuatro casos visibles |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/RoutineCard.jsx` | MODIFY |
| `frontend/src/components/RoutineCard.module.css` | MODIFY |
| `frontend/src/utils/stockSeverity.js` | MODIFY |
| `frontend/src/styles/cards.module.css` | MODIFY (solo si `iconSuccess` queda sin uso) |
| `frontend/src/pages/RoutineDetailPage.jsx` | MODIFY |
| `frontend/src/i18n/en.json` | MODIFY |
| `frontend/src/i18n/es.json` | MODIFY |
| `frontend/src/i18n/gl.json` | MODIFY |
| `frontend/src/components/__tests__/RoutineCard.test.jsx` | MODIFY |
| `frontend/src/utils/__tests__/stockSeverity.test.js` | MODIFY |
| `frontend/src/pages/__tests__/RoutineDetailPage.test.jsx` | MODIFY |

## Execution evidence

**Date**: 2026-11-05
**Branch**: `feat/mobile-routines-visual-polish`
**Modified files**:
- `frontend/src/components/RoutineCard.jsx` — `statusTokens(routine)` reads only `is_due` / `is_overdue`; the stock line shows `card.stockDepletedLine` with `cards.stockDepletionDanger` + `cards.iconDanger` when `stockDepleted`, otherwise `{usage} × {name}` with `iconClassForStock`. `data-testid="stock-line"` added. Docstring rewritten (one meaning per colour).
- `frontend/src/components/RoutineCard.module.css` — under `(hover: none), (pointer: coarse), (pointer: none)` (the exact complement of the mouse query) a resting, undragged row without a keyboard-focused check paints the layer `--c-border` / `--c-text-3`.
- `frontend/src/utils/stockSeverity.js` — `iconClassForStock`: `ok` falls to `null`.
- `frontend/src/styles/cards.module.css` — `.iconSuccess` removed (no use left); comment notes there is no success tint.
- `frontend/src/pages/RoutineDetailPage.jsx` / `RoutineDetailPage.module.css` — border by time only; stock row shows the reason in red (`.metaValue.stockReason`) unless a completion is queued; comment updated.
- `frontend/src/i18n/{en,es,gl}.json` — `card.stockDepletedLine`.
- Tests: `RoutineCard.test.jsx`, `stockSeverity.test.js`, `RoutineDetailPage.test.jsx`.
- `e2e/tests/helpers/navigation.js` — `goToRoutineDetail` navigates client-side (see decisions).

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Affected tests | `docs/tasks/evidence/T106/unit.txt` | PASS (4 files, 165 tests) |
| 2 | Coverage of the three files | `docs/tasks/evidence/T106/coverage_files.txt` | PASS (100 / 100 / 100 / 100 each, column empty) |
| 3 | Full suite + gates ×3 | `docs/tasks/evidence/T106/coverage.txt`, `coverage_run{1,2,3}.txt` | PASS (1868/1868 ×3; 98.01 / 95.77 / 97.6 / 98.99) |
| 4 | Lint + format | `docs/tasks/evidence/T106/lint.txt` | PASS (exit 0, no warnings) |
| 5 | i18n parity | `docs/tasks/evidence/T106/i18n.txt` | PASS (`[528, 528, 528] true true`) |
| 6 | Strip colour | `docs/tasks/evidence/T106/strip_colors.txt`, script `visual/strip_check.mjs` | PASS — touch rest: normal and blocked both `rgb(228, 228, 231)`; touch mid-drag: normal `rgba(34, 197, 94, 0.22)`, blocked hatched; mouse rest: normal green, blocked hatched. Also: back to grey after release; keyboard-focused check on touch shows green |
| 6b | Detail row colour | `docs/tasks/evidence/T106/detail_color.txt`, `visual/detail_check.mjs`, `visual/detail_375_depleted_not_due.png` | PASS — "Out of stock · …" computed `rgb(239, 68, 68)`, border `cardBorderSuccess` |
| 7 | E2E `chromium-dev` ×3 | `docs/tasks/evidence/T106/e2e_run{1,2,3}.txt` | PASS (106/106 ×3; 0 reloads, 0 HTTP 412). First attempt (`e2e_attempt1_run{1,2,3}.txt`): run 3 failed `unshare.spec` — diagnosed and fixed, see decisions |
| 8 | Screenshots | `docs/tasks/evidence/T106/visual/touch_375_dashboard_{today,upcoming}.png`, `touch_375_mid_drag.png`, `desktop_dashboard.png` | PASS — `CASE` lines in `strip_colors.txt`: overdue (Take Vitamin D), not due (Descale), out of stock with green time (Replace glucose sensor), low stock amber icon (Take antihistamine) |

### Design decisions

- **Detail row colour: own class, not `cards.stockDepletionDanger`.** The unit test saw the class, but in the browser the row stayed `--c-text`: `.metaValue` (page stylesheet) and `.stockDepletionDanger` (cards stylesheet) are single classes setting `color`, and bundle order decided — the failure mode `cards.module.css` already documents. `.metaValue.stockReason` wins by specificity. On the card, `.cardStockBadge` and `.stockDepletionDanger` share a file, so order is stable (verified red in the screenshots).
- **Reason hidden while a completion is queued.** The queued log is what emptied the stock; the row keeps its pending look (clock, struck-through quantity) until it syncs. Tested.
- **Old tests that encoded the old rule were rewritten in place**, not deleted: "escalates the dot to red…" → keeps green; "danger border when stock is depleted (T173 follow-up)" → keeps the not-due border; the `critical` tint test now uses 2 units (it used 0, which made it depleted and would have passed through the depleted line instead of the tint).
- **Pre-existing uncovered lines in `RoutineDetailPage.jsx`** (edit button online/offline, delete-confirm Cancel) got tests; the file now mocks `useServerReachable` like `Layout` / `SettingsPage` tests (`setReachable(false)` starts the health poll).
- **Low-stock screenshot fixture.** The seed links no routine to a `low` stock; `strip_check.mjs` rewrites the stock list response so Ebastine reads `low` for the screenshots only. The seed is unchanged (specs and README screenshots depend on it).
- **Full-page screenshots on touch were wrong, not the app.** Chromium's `fullPage` capture re-applied the device metrics and caught every strip mid-transition (≈18 px, half-coloured) while measurements just before said grey 4 px. Replaced by two viewport shots, each preceded by a measurement.
- **E2E flake fixed (test layer, outside T106 code).** Attempt 1, run 3: `unshare.spec` timed out waiting for the form to navigate. Backend log: the unshare Save got `PATCH … 412`; no `GET /routines/<id>/` between the share Save and it. `goToRoutineDetail` started with `page.goto('/')`: a hard reload ~1 s after the share PATCH, inside the persister's throttle window, rehydrated the pre-share `updated_at` as fresh, so `If-Unmodified-Since` was stale. Runs 1–2 passed only because the persister had flushed in time. The helper now goes through the bottom bar (`goToDashboard`); three clean runs followed.

## Code Review — APPROVED

**Date**: 2026-11-06
**Tree**: `d1ce689` (T107 is on top of T106 in the same files; the checks below run against the series as it stands).

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | Backend lint | `docs/tasks/evidence/T106/qa/ruff_check.txt` | PASS |
| 2 | Backend format | `docs/tasks/evidence/T106/qa/ruff_format.txt` | PASS |
| 3 | Frontend lint | `docs/tasks/evidence/T106/qa/eslint.txt` | PASS |
| 4 | Frontend format | `docs/tasks/evidence/T106/qa/prettier.txt` | PASS |
| 5 | Affected tests (DoD 1) | `docs/tasks/evidence/T106/qa/unit_frontend.txt` | PASS (4 files, 173 tests) |
| 6 | Coverage (DoD 2) | `docs/tasks/evidence/T106/qa/coverage_frontend.txt` | PASS: `RoutineCard.jsx` (own test only), `RoutineDetailPage.jsx`, `stockSeverity.js` all 100 / 100 / 100 / 100, column empty |
| 7 | Backend coverage | — | N/A (no backend change) |
| 8 | Backend full suite | `docs/tasks/evidence/T106/qa/backend_full.txt` | PASS (Ran 763, OK) |
| 9 | Frontend full suite + gates (DoD 3) | `docs/tasks/evidence/T106/qa/frontend_full.txt` | PASS (1886/1886; 98.12 / 96.19 / 97.69 / 98.99) |
| 10 | E2E `chromium-dev` ×3, `--retries=0` (DoD 7) | `docs/tasks/evidence/T106/qa/e2e_run{1,2,3}.txt` | PASS (106/106 ×3; 0 backend reloads) |
| 11a | i18n parity (DoD 5) | `docs/tasks/evidence/T106/qa/dod_i18n.txt` | PASS (`[528, 528, 528] true true`) |
| 11b | `iconSuccess` gone | `docs/tasks/evidence/T106/qa/dod_iconSuccess_unused.txt` | PASS (grep exit 1) |
| 11c | Strip colour (DoD 6), fresh seed | `docs/tasks/evidence/T106/qa/dod_strip_check.txt` | PASS: touch rest normal and blocked both `rgb(228, 228, 231)`; touch drag normal `rgba(34, 197, 94, 0.22)`, blocked hatched; mouse rest normal green, blocked hatched. Also grey again after release, green with the check keyboard-focused |
| 11d | Detail row (Step 4), fresh seed | `docs/tasks/evidence/T106/qa/dod_detail_check.txt` | PASS: "Out of stock · Glucose monitor sensors" computed `rgb(239, 68, 68)` (= `--c-danger`), border `cardBorderSuccess` |
| 11e | Screenshots (DoD 8) | `docs/tasks/evidence/T106/qa/visual/` | PASS: overdue (Take Vitamin D, red), not due (Descale, green), out of stock with green time (Replace glucose sensor), low stock amber icon (Take antihistamine), on touch 375 and desktop |
| 12 | Scope | — | PASS: Steps 1–5 done; `RoutineDetailPage.module.css` and `e2e/tests/helpers/navigation.js` touched beyond the list, both justified in the execution decisions |
| 13 | Code review | — | PASS |

### Observations

- The touch rule's media query is the exact complement of the mouse one, so no device falls between them with neither layout.
- `.metaValue.stockReason` is the right fix for the cross-stylesheet race and is commented as such.
- `desktop_dashboard.png` is a full-page capture, so the fixed bottom bar appears mid-page — the known Chromium `fullPage` artifact, not the app.
- The detail page still uses a green severity dot for `ok` stock (`stockDotClass`), as Step 4 asked ("se queda como está"); the card's icon is neutral for `ok`. Intentional per the task, but the two now differ — worth a line in a future colour pass.

## Revisión 2026-11-06 — franja con el estado de tiempo

**Decisión del usuario**, después de ver la serie en el móvil: la franja gris
en todas las tarjetas quitó la contradicción (borde verde junto a punto rojo),
pero dejó la lista sin ninguna señal en el borde. En reposo la franja repite
el estado de tiempo, el mismo que el punto, así que ya no puede contradecirlo.
Las bloqueadas siguen en gris, el «no se puede usar» habitual; el motivo lo da
la línea del stock. El plan recoge el cambio en «Left strip»
(`docs/plans/mobile-routines-visual-polish.md`).

**Cambios** (sin commit en `feat/mobile-routines-visual-polish` a 2026-11-07):

- `frontend/src/components/RoutineCard.jsx`: `statusTokens` devuelve también
  `status` (`ok` / `due` / `overdue`), y la fila lo expone como `data-status`.
  Comentario y docstring actualizados.
- `frontend/src/components/RoutineCard.module.css`: bajo
  `(hover: none), (pointer: coarse), (pointer: none)`, en reposo y sin
  arrastre ni ✓ enfocado, la capa toma `--c-success` / `--c-warning` (`due`) /
  `--c-danger` (`overdue`), y `--c-border` / `--c-text-3` si
  `[data-state='blocked']`. Arrastre, salida, teclado y ratón como antes.
- `frontend/src/components/__tests__/RoutineCard.test.jsx`: `data-status` en
  los tres estados, y una fila bloqueada atrasada conserva `overdue` (el gris
  lo pone el CSS, no el estado).

**Lo que ya no vale de la evidencia anterior**: el caso «táctil en reposo:
gris en la normal y en la bloqueada» de `strip_colors.txt` y de
`qa/dod_strip_check.txt` refleja la primera versión. El resto de la
verificación (tiempo sin stock, línea del stock, detalle, i18n, arrastre,
ratón) no depende de este cambio.

**Verificación** (2026-11-07, árbol `d1ce689` + los tres ficheros de arriba;
evidencia en `docs/tasks/evidence/T106/revision/`):

| # | Comprobación | Evidencia | Resultado |
|---|--------------|-----------|-----------|
| R1 | `RoutineCard.test.jsx` + cobertura de `RoutineCard.jsx` | `r1_unit_coverage.txt` | PASS (47/47; 100 / 100 / 100 / 100, columna vacía) |
| R2 | Suite completa con cobertura, lint y formato | `r2_full_coverage.txt`, `r2_lint_format.txt` | PASS (1890/1890; 98.12 / 96.19 / 97.69 / 98.99; lint y prettier exit 0) |
| R3 | Franja en táctil (Pixel 7, toques CDP), seed nuevo | `r3_r4_strip.txt`, script `strip_revision.mjs` | PASS: franja visible de 4 px en reposo: `ok` `--c-success`, `due` `--c-warning`, `overdue` `--c-danger`, bloqueadas (hoy y no vencida) `--c-border`; bloqueada atrasada (respuesta de `/dashboard/` parcheada, el seed no tiene ninguna) `--c-border`. En arrastre: verde de acción en la normal, rayado en la bloqueada; al soltar vuelve al color de su estado; ✓ enfocado con teclado: verde de acción a 44 px |
| R4 | Ratón en reposo | `r3_r4_strip.txt` | PASS: verde de acción a 44 px en `ok`/`due`/`overdue`, rayado en la bloqueada |
| R5 | E2E `chromium-dev`, `--retries=0`, ×3 | `r5_e2e_run{1,2,3}.txt`, `r5_e2e_window.txt` | PASS (106/106 ×3; 0 recargas del backend) |
| R6 | Capturas a 375 px táctil | `touch_375_dashboard_{today,upcoming}.png`, `touch_375_mid_drag.png`, `touch_375_blocked_overdue_patched.png`, `desktop_dashboard.png` | PASS: se ven ámbar, gris, rojo y verde en reposo |

- Primer intento de R3/R4 (`r3_r4_strip_attempt1.txt`): 3 FAIL **del script**,
  que esperaba una capa de 44 px; la capa ocupa toda la fila detrás de la
  tarjeta (335 / 560 px). Se mide ahora lo visible (borde de la tarjeta menos
  borde de la fila): 4 px en táctil, 44 px con ratón.

**Defecto encontrado después (T108 QA, 2026-11-07, B1):** con la franja de
color, la capa de acción asoma por las esquinas redondeadas de la **derecha**
de la tarjeta (la capa ocupa la fila entera con esquinas rectas; la tarjeta
acaba a ras del borde derecho, radio 8 px). Con el gris no se notaba. R3/R6 no
lo detectaron: midieron el color de la capa y revisaron las capturas a escala
normal, no los píxeles de las esquinas. Evidencia:
`docs/tasks/evidence/T108/qa/visual/corner_check.txt` y `corner_*.png`.

**Corregido (2026-11-07, `/fix`, sin commit aún):** en táctil y en reposo, la
capa se recorta a su franja visible
(`clip-path: inset(0 calc(100% - var(--rest-offset)) 0 0)` en la regla de
reposo de `RoutineCard.module.css`). `background-color` no cambia (los scripts
que lo miden siguen valiendo); al arrastrar, al salir o con el ✓ enfocado la
regla deja de aplicarse y la capa se ve entera. Verificado en el navegador:
croma máximo de las esquinas derechas 3 (65–80 con el arreglo anulado), franja
de 4 px con su color, arrastre y teclado como antes —
`docs/tasks/evidence/T108/qa/fix_b1_corner_pixels.txt`.
