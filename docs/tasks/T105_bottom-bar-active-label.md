# T105 — Barra inferior: texto solo en la pestaña activa, mismo alto, iconos nuevos

## Context

Plan: [docs/plans/mobile-routines-visual-polish.md](../plans/mobile-routines-visual-polish.md), sección 4.

En móvil la barra inferior (`frontend/src/components/Layout.jsx`,
`Layout.module.css`) muestra solo iconos: `.navLabel` está a `display: none`
por debajo de 600 px. Dos iconos no se entienden solos:

- **Rutinas** usa `badge` / `badge-alert` (una roseta con «!» cuando hay
  rutinas pendientes). El «!» no dice «rutinas»; además el estado pendiente ya
  lo marca un punto de marca (`cards.dotBrand`, `s.badge`).
- **Historial** usa `nav-history`, que es un **calendario** (sugiere agenda).

Poner texto en las cuatro pestañas engordaría la barra, que el usuario no
quiere. Medida en un Pixel 7, la barra mide ≈ 46 px más el `safe-area-inset`:
`.nav` 0.35rem arriba y abajo, `.link` 0.35rem arriba y abajo, icono `lg`.

Decisiones del usuario (ver plan):

- **Móvil (< 600 px)**: solo la pestaña **activa** muestra su texto. Su icono
  se encoge (24 → 20 px) y el texto (10 px) aparece debajo, de modo que la
  barra **mantiene su alto actual**. Las inactivas: solo icono, 24 px.
- **Pantalla ancha (≥ 600 px)**: texto en las cuatro, como hoy.
- Iconos: Rutinas → icono de lista con checks (`list-checks`, nuevo en el
  sprite); el punto de pendientes se mantiene. Historial → el símbolo
  `history` que ya existe (reloj con flecha).

**Dependencies**: ninguna tarea de esta serie (la serie va sobre T099–T103 con
commit).

## Objective

Al terminar, en un móvil la barra inferior tiene el mismo alto que antes (±1
px), la pestaña activa se identifica por icono más texto, y Rutinas e
Historial tienen iconos que se entienden. En pantalla ancha nada cambia salvo
los dos iconos.

## Step 1 — Medir la línea base

Antes de tocar nada, medir en el navegador (dev, viewport 375 × 812, y
412 × 915) el alto de `nav` con `getBoundingClientRect().height` y guardarlo
en la evidencia. Es la referencia del DoD 6.

## Step 2 — Icono `list-checks`

Añadir a `frontend/src/assets/icons.svg` el símbolo `i-list-checks` copiado de
Lucide (licencia ISC, la misma colección que el resto: mismo `viewBox="0 0 24
24"`, solo `path`, sin `stroke`/`fill` propios — el sprite los hereda igual
que los demás símbolos). Revisar si `badge`, `badge-alert` y `nav-history`
quedan sin uso en `src/` tras el Step 3; si es así, borrarlos del sprite.

## Step 3 — Iconos de la barra

En `Layout.jsx`:

- Rutinas: `icon: 'list-checks'` siempre (deja de alternar entre `badge` y
  `badge-alert`). El punto `hasPendingRoutines` se mantiene tal cual.
- Historial: `icon: 'history'`.

## Step 4 — Texto de la pestaña activa con el mismo alto

En `Layout.module.css`, por debajo de 600 px:

- `.navLabel` de las inactivas sigue oculto, pero **sin `display: none`**
  (para poder animarlo): fuera del flujo o con alto 0 y `opacity: 0`.
- En la activa (`.linkActive`): icono a 20 px, hueco 2 px, texto 10 px
  (`0.625rem`), peso 500, una línea, sin cortar.
- Ajustar los rellenos de `.nav` / `.link` para que **el alto total no
  cambie**: contenido de la activa ≈ 20 + 2 + 12 = 34 px frente a 24 px de las
  inactivas. El alto de la barra lo fija la activa; reparte los 10 px extra
  quitándolos del relleno. Todas las pestañas comparten alto (centradas en
  vertical).
- Transición ~150 ms (tamaño del icono, opacidad y posición del texto). Bajo
  `prefers-reduced-motion: reduce`, sin transición.
- El punto de pendientes (`.badge`, absoluto respecto a `linkInner`) debe
  seguir pegado a la esquina del icono tanto a 24 px como a 20 px.

Por encima de 600 px, el comportamiento actual (texto en las cuatro) no
cambia; comprobar que los nuevos estilos móviles no se filtran.

El `aria-label` de cada pestaña no cambia: el lector de pantalla anuncia lo
mismo que antes.

## Step 5 — Tests unitarios

Consultar `test-discipline`. En `Layout.test.jsx`:

- Rutinas usa el icono `list-checks` con y sin rutinas pendientes (el test del
  punto de pendientes existente sigue pasando).
- Historial usa el icono `history`.
- En `/`, el texto «Routines» está en el DOM dentro de la pestaña activa y la
  pestaña marca su estado activo; al navegar a `/inventory` la activa pasa a
  ser Inventario.

jsdom no aplica CSS Modules ni media queries: **no** afirmar tamaños en unit
tests; el alto se verifica en el navegador (DoD 6).

## DoD — Definition of Done

1. Tests de `Layout` pasan:
   `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/Layout.test.jsx`
2. `Layout.jsx` sin líneas descubiertas al ejecutar su test con `--coverage`.
3. Suite completa con cobertura, gates verdes.
4. Lint y formato limpios.
5. Los iconos sin uso se han borrado del sprite: para cada uno de `badge`,
   `badge-alert`, `nav-history`, o `grep -rn "'<id>'\|\"<id>\"" frontend/src
   --include=*.jsx --include=*.js` tiene resultados, o el símbolo ya no está en
   `icons.svg`.
6. **Alto igual**: en el navegador, a 375 × 812 y 412 × 915, el alto de `nav`
   difiere en ≤ 1 px de la línea base del Step 1, en las cuatro rutas
   (`/`, `/inventory`, `/history`, `/settings`).
7. **El texto cabe**: a 375 px, en es, en y gl, el texto de la pestaña activa
   no se corta (`scrollWidth <= clientWidth` del `.navLabel`) en las cuatro
   pestañas.
8. A ≥ 600 px las cuatro pestañas muestran texto, como antes.
9. E2E verdes en `chromium-dev` y `chromium-preview`, `--retries=0`, 3
   ejecuciones (la barra la recorren muchos helpers de navegación).
10. Capturas a 375 px de la barra en cada pestaña activa y una a ≥ 600 px.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests de Layout | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/Layout.test.jsx 2>&1` | `evidence/T105/unit.txt` | 0 failed |
| 2 | Cobertura de Layout | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run --coverage --coverage.reportsDirectory=/tmp/coverage-t105 --coverage.include=src/components/Layout.jsx src/components/__tests__/Layout.test.jsx 2>&1` | `evidence/T105/coverage_layout.txt` | `Uncovered Line #s` vacío |
| 3 | Suite + cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t105 2>&1` | `evidence/T105/coverage.txt` | gates superados, 0 failed |
| 4 | Lint + formato | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend sh -c "npm run lint && npm run format:check" 2>&1` | `evidence/T105/lint.txt` | exit 0 |
| 5 | Iconos sin uso | `for i in badge badge-alert nav-history; do echo "== $i"; grep -rn "'$i'\|\"$i\"" frontend/src --include=*.jsx --include=*.js; grep -c "id=\"i-$i\"" frontend/src/assets/icons.svg; done` | `evidence/T105/icons.txt` | por icono: con usos, o símbolo con cuenta 0 |
| 6 | Alto de la barra antes/después | Script Playwright (`nudge-e2e`, `--network host`) que mide `nav.getBoundingClientRect().height` en las 4 rutas y 2 viewports | `evidence/T105/nav_height_before.txt`, `nav_height_after.txt` | diferencia ≤ 1 px en cada caso |
| 7 | Texto sin cortar | Mismo script, en es/en/gl, `scrollWidth <= clientWidth` del texto activo | `evidence/T105/labels_fit.txt` | `true` en los 12 casos |
| 8 | E2E | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0 2>&1` (×3) | `evidence/T105/e2e_run{1,2,3}.txt` | 0 failed en las tres |
| 9 | Capturas | Mismo script | `evidence/T105/visual/*.png` | 4 pestañas activas a 375 px + 1 a ≥ 600 px |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/Layout.jsx` | MODIFY |
| `frontend/src/components/Layout.module.css` | MODIFY |
| `frontend/src/assets/icons.svg` | MODIFY |
| `frontend/src/components/__tests__/Layout.test.jsx` | MODIFY |

## Execution evidence

**Date**: 2026-11-05
**Branch**: `feat/mobile-routines-visual-polish`
**Modified files**:
- `frontend/src/assets/icons.svg` — `i-list-checks` added (paths copied from the installed Lucide 1.68 `list-checks`); `i-badge-alert` and `i-nav-history` removed (no use left). `i-badge` stays: `HistoryEntryCard` uses it.
- `frontend/src/components/Layout.jsx` — Routines always `list-checks` (pending state stays the brand dot), History `history`. Icon and dots wrapped in `iconWrap`.
- `frontend/src/components/Layout.module.css` — `.iconWrap` anchors the dots; a `max-width: 599.98px` block fixes every tab to the old content box and shows only the active label (16 px icon, 2 px gap, 10 px label), with 150 ms transitions dropped under `prefers-reduced-motion`. Wide rules untouched.
- `frontend/src/components/__tests__/Layout.test.jsx` — icon tests (Routines with/without pending, History), active tab label + navigation, push-banner click.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Layout tests | `docs/tasks/evidence/T105/unit.txt` | PASS (22 passed; stable ×3) |
| 2 | Layout coverage | `docs/tasks/evidence/T105/coverage_layout.txt` | PASS (100 / 100 / 100 / 100, column empty) |
| 3 | Full suite + gates, ×3 | `docs/tasks/evidence/T105/coverage.txt`, `coverage_run{1,2,3}.txt` | PASS (1862/1862 ×3; 97.9 / 95.63 / 97.43 / 98.86) |
| 4 | Lint + format | `docs/tasks/evidence/T105/lint.txt` | PASS (exit 0, no warnings) |
| 5 | Unused icons | `docs/tasks/evidence/T105/icons.txt` | PASS: `badge` used (`HistoryEntryCard`), `badge-alert` 0 symbols, `nav-history` 0 symbols (remaining matches are text labels of a fake NavBar in `AutoUpdater.test.jsx`, not the sprite) |
| 6 | Bar height before/after | `docs/tasks/evidence/T105/nav_height_before.txt`, `nav_height_after.txt` | PASS: 43.38 px in all 8 cases before and after (Δ 0) |
| 7 | Active label fits (en/es/gl × 4 tabs, 375 px) | `docs/tasks/evidence/T105/labels_fit.txt` | PASS (12/12 visible and `scrollWidth <= clientWidth`) |
| 8 | ≥ 600 px shows every label | `docs/tasks/evidence/T105/nav_height_after.txt` (`WIDE 768`) | PASS (4/4 visible) |
| 9 | E2E dev + preview ×3, `--retries=0` | `docs/tasks/evidence/T105/e2e_run{1,2,3}.txt`, `preview_bundle.txt` | PASS (124/124 ×3: 106 dev + 18 preview; preview rebuilt, bundle has `i-list-checks`; 0 dev-server reloads) |
| 10 | Screenshots | `docs/tasks/evidence/T105/visual/nav_375_{routines,inventory,history,settings}.png`, `nav_768_routines.png`; script `visual/nav_check.mjs` | PASS |

### Design decisions

- **Real sizes, plan's proportions.** The plan assumed 24 px bar icons; the baseline measured 20 px (`icon-lg`). Inactive tabs keep 20 px; the active icon drops by the same 4 px, to 16 px (the app's default icon size). Active content 16 + 2 + 12 = 30 px.
- **Height held by a fixed tab box, not by recomputed paddings.** Under 600 px every `.link` is `height: calc(20px + 0.7rem)` with no padding — the old content (20 px icon + 0.35rem above and below), so 30 px of active content centres inside it and the bar measures exactly what it did (43.38 px), whichever tab is active.
- **Dots anchored to the icon (`iconWrap`).** With the label in the flow, `linkInner` takes the label's width and the dot (absolute to it) drifted to the label's corner. It now hangs off the icon at 20 or 16 px. Side effect at ≥ 600 px: the dot moves from the label's corner to the icon's — the placement the task describes.
- **Inactive labels collapsed (`max-height: 0`, `opacity: 0`), not `display: none`**, so the switch animates; `aria-label`s unchanged.
- **Test-layer fix during the work.** The first History-icon test was synchronous and ended before Layout's routines query landed, tripping the `act()` guard; the "without pending" variant could also pass before data arrived. Both now wait for `['routines']` to resolve before asserting.
- **Uncovered line 69 (push-banner `onClick`)** predated the task; covered by a test that clicks the banner and lands on Settings.

## Code Review — APPROVED

**Date**: 2026-11-06
**Tree**: `2eb28a1` + the uncommitted T104 B1 fix (`SettingsPage.jsx` and its test; unrelated to T105). Preview rebuilt before the E2E runs.

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | Backend lint | `docs/tasks/evidence/T105/qa/ruff_check.txt` | PASS |
| 2 | Backend format | `docs/tasks/evidence/T105/qa/ruff_format.txt` | PASS |
| 3 | Frontend lint | `docs/tasks/evidence/T105/qa/eslint.txt` | PASS |
| 4 | Frontend format | `docs/tasks/evidence/T105/qa/prettier.txt` | PASS |
| 5 | Layout tests (DoD 1) | `docs/tasks/evidence/T105/qa/unit_layout.txt` | PASS (22 tests) |
| 6 | Layout coverage (DoD 2) | `docs/tasks/evidence/T105/qa/coverage_frontend.txt` | PASS (100 / 100 / 100 / 100, column empty) |
| 7 | Backend coverage | — | N/A (no backend change) |
| 8 | Backend full suite | `docs/tasks/evidence/T105/qa/backend_full.txt` | PASS (Ran 763, OK) |
| 9 | Frontend full suite + gates (DoD 3) | `docs/tasks/evidence/T105/qa/frontend_full.txt` | PASS (1886/1886; 98.12 / 96.19 / 97.69 / 98.99) |
| 10 | E2E dev + preview ×3, `--retries=0` (DoD 9) | `docs/tasks/evidence/T105/qa/e2e_run{1,2,3}.txt` | PASS (124/124 ×3; 0 backend reloads) |
| 11a | Unused icons (DoD 5) | `docs/tasks/evidence/T105/qa/dod_icons.txt` | PASS: `badge` used by `HistoryEntryCard`; `badge-alert` and `nav-history` have 0 symbols (the `nav-history` hits are text of a fake NavBar in `AutoUpdater.test.jsx`) |
| 11b | Bar height (DoD 6) | `docs/tasks/evidence/T105/qa/dod_nav_height_before.txt`, `dod_nav_after.txt` | PASS: baseline re-measured independently by checking out the three pre-T105 files (`aa118c7^`), then restored to HEAD (clean): 43.38 px in all 8 cases before and after, Δ 0 |
| 11c | Labels fit (DoD 7) | `docs/tasks/evidence/T105/qa/dod_nav_after.txt` | PASS (12/12 visible, fits) |
| 11d | ≥ 600 px labels (DoD 8) | `docs/tasks/evidence/T105/qa/dod_nav_after.txt` (`WIDE 768`) | PASS (4/4 visible) |
| 11e | Screenshots (DoD 10) | `docs/tasks/evidence/T105/qa/visual/nav_375_{routines,inventory,history,settings}.png`, `nav_768_routines.png` | PASS: 16 px active icon + label, dots on the icon corner, list-checks and clock-with-arrow icons |
| 12 | Scope | — | PASS: Steps 1–5 done; the four listed files changed |
| 13 | Code review | — | PASS |

### Observations

- The fixed tab box (`height: calc(20px + 0.7rem)`, no padding) is a simpler and more robust way to hold the height than redistributing paddings; the deviation from the plan's 24 → 20 px is documented (real icons were 20 px, so 20 → 16).
- `.navLabel` keeps `display: none` as the base rule and the phone block overrides it; the two blocks (`min-width: 600px` / `max-width: 599.98px`) do not overlap.
