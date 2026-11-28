# T152 — Menú «Más» (`OverflowMenu`) y cabeceras de Producto y Rutina

## Context

Plan: [docs/plans/ux-audit-roadmap.md](../plans/ux-audit-roadmap.md), fase 2,
«Detail headers». Hallazgos UX-018 («Las acciones frecuentes están fuera del
alcance del pulgar») y UX-034 («Las acciones de la cabecera son solo iconos»).

Decisión del usuario: en las pantallas de detalle la acción principal es un
**botón con texto**; las acciones raras van a un menú **«Más»** con texto; el
«+» de crear se queda arriba.

Hoy las cabeceras son filas de iconos (`btnAdd*` antes de T150):

- **Producto** (`frontend/src/pages/StockDetailPage.jsx`, ~líneas 320–480): fijar
  (`data-testid="pin-toggle"`), consumir uno (`data-testid="consume-one"`, icono
  compuesto caja + flecha), historial (enlace a
  `/history?type=consumptions&stock=<id>`, `aria-label` «View all»), borrar
  (solo propietario, `aria-label` `stockDetail.deleteStock`) y editar
  (`navigate('/inventory/<id>/edit')`). Todos respetan `reachable` con
  `aria-disabled` + toast `offline.pageUnavailable`.
- **Rutina** (`frontend/src/pages/RoutineDetailPage.jsx`, ~líneas 220–260):
  historial, activar/desactivar (`pause`/`play`), borrar y editar (`pencil`).

Selectores E2E que dependen de esto (comprobar con `grep` antes de cambiar):
`helpers/stocks.js` `deleteStock` (`getByRole('button', { name: 'Delete stock' })`
dos veces: cabecera y confirmación), `helpers/stocks.js:103` y
`helpers/routines.js:113,145` y `helpers/offline.js:156` (`name: 'Edit'`),
`helpers/routines.js:131` `deleteRoutine` (`name: 'Delete'`), `pin-toggle`,
`consume-one`, y `e2e/screenshots.js`. El icono `more-vertical` ya está en
`frontend/src/assets/icons.svg`.

**Dependencies**: T150 (variantes `.primary`, `.secondary`, `.text`, `.icon`).

## Objective

Un componente `OverflowMenu` accesible y las dos cabeceras rehechas: en Producto,
«Consumir 1» (`.primary`) y «Editar» (`.secondary`) con texto, fijar como icono
conmutador, y historial y borrar en «Más»; en Rutina, «Editar» con texto, e
historial, activar/desactivar y borrar en «Más». Mismo comportamiento sin
conexión que hoy.

## Step 1 — `OverflowMenu`

`frontend/src/components/OverflowMenu.jsx` (+ `.module.css`), patrón «menu
button» de WAI-ARIA APG:

- Botón disparador `.icon` con `more-vertical`, `aria-haspopup="menu"`,
  `aria-expanded`, `aria-controls`, `aria-label` traducido («Más acciones»).
- Lista `role="menu"` con `role="menuitem"` (botones o enlaces). Cada ítem:
  icono opcional + texto; variante `danger` para borrar.
- Teclado: Enter/Espacio/↓ abren y enfocan el primero; ↑ abre y enfoca el
  último; ↑/↓ recorren con vuelta; Inicio/Fin; Esc cierra y devuelve el foco al
  disparador; Tab cierra.
- Cierra al elegir un ítem, al pulsar fuera y al cambiar de ruta.
- Ítems deshabilitados: `aria-disabled="true"`, siguen enfocables, al
  activarlos llaman a su `onDisabledClick` (el toast sin conexión).
- Se posiciona dentro del viewport (no se sale por la derecha a 320 px) y por
  encima de la barra inferior (`--nav-h`, T151 si ya está; si no, `z-index`
  suficiente).
- i18n en los tres idiomas: `menu.more` y los textos de los ítems que no
  existan aún (reutilizar las claves de los `aria-label` actuales cuando el
  texto sirva).

## Step 2 — Cabecera de Producto

- «Consumir 1» (`.btn.primary`, conserva `data-testid="consume-one"` y el icono
  compuesto a la izquierda del texto); oculto a cero unidades como hoy.
- «Editar» (`.btn.secondary`, texto), sin conexión igual que hoy.
- Fijar: icono conmutador (`.icon`, `aria-pressed`), `data-testid="pin-toggle"`.
- «Más»: «Ver historial» (enlace) y, solo propietario, «Eliminar producto»
  (`danger`, abre el `ConfirmModal` actual).
- Orden visual y tamaño: cabe a 320 px con «Extra grande» sin desbordar (si no
  cabe, «Editar» puede pasar a «Más» por debajo de un ancho; documentarlo).

## Step 3 — Cabecera de Rutina

- «Editar» (`.btn.secondary` o `.primary` si es la única acción; decidir y
  justificar con la regla «la acción principal con texto»).
- «Más»: «Ver historial», «Desactivar»/«Activar», «Eliminar rutina» (`danger`).
- Los permisos actuales (propietario / compartida) se mantienen ítem a ítem.

## Step 4 — Tests y selectores

- `OverflowMenu.test.jsx`: un test por comportamiento de teclado y de cierre,
  ítem deshabilitado, roles y atributos ARIA.
- Tests de `StockDetailPage` y `RoutineDetailPage`: las acciones movidas se
  alcanzan abriendo «Más».
- E2E: actualizar `deleteStock`, `deleteRoutine` y cualquier helper o spec que
  pulse una acción movida para que abra «Más» primero (un helper
  `openMoreMenu(page)` en `helpers/navigation.js` o donde encaje). Los nombres
  accesibles nuevos, en inglés en los helpers (las sesiones de user2/user3 no
  son en inglés: usar `data-testid` en lo que esos specs toquen, ver memoria
  T148).
- `e2e/screenshots.js`: revisar que no pulsa ninguna acción movida.
- Escenas a11y: añadir «menú Más abierto» en Producto y en Rutina.

## Phone checks

Al terminar, añadir a `docs/tasks/PHONE_QA_PENDING.md` lo que solo se haya
verificado en Chromium emulado y deba probarse en el teléfono real.

## DoD — Definition of Done

1. `OverflowMenu` cumple el patrón APG: tests de teclado (↓, ↑, Inicio, Fin, Esc con foco devuelto, Tab) y de cierre en verde.
2. Producto muestra «Consumir 1» y «Editar» con texto y Fijar como icono; historial y borrar solo en «Más». Rutina muestra «Editar» con texto; historial, activar/desactivar y borrar solo en «Más».
3. Sin conexión: las acciones que hoy avisan siguen avisando igual, también dentro de «Más» (test).
4. Dos escenas a11y nuevas (menú abierto en Producto y en Rutina) y spec a11y en verde.
5. Captura a 320 px con «Extra grande» de las dos cabeceras sin desbordar.
6. Suite unitaria con cobertura, ESLint, Prettier y paridad i18n en verde.
7. Suite E2E completa en verde, una pasada sin `--retries`.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Unitarios | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t152 2>&1` + lint + format + paridad i18n | `evidence/T152/unit.txt` | 0 fallos, paridad `true` |
| 2 | Cobertura de `OverflowMenu` | `npx vitest run src/components/__tests__/OverflowMenu.test.jsx --coverage --coverage.include=src/components/OverflowMenu.jsx` | `evidence/T152/coverage_menu.txt` | sin líneas descubiertas |
| 3 | Capturas | script ad hoc (320 px Extra grande, 412 px, claro y oscuro, menú abierto) | `evidence/T152/headers_*.png` | revisadas |
| 4 | a11y | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test a11y.spec.js --retries=0 2>&1` | `evidence/T152/a11y.txt` | 0 failed |
| 5 | E2E completa | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0 2>&1` | `evidence/T152/e2e.txt` | 0 failed |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/OverflowMenu.jsx`, `OverflowMenu.module.css` | CREATE |
| `frontend/src/components/__tests__/OverflowMenu.test.jsx` | CREATE |
| `frontend/src/pages/StockDetailPage.jsx` (+ `.module.css`) | MODIFY |
| `frontend/src/pages/RoutineDetailPage.jsx` (+ `.module.css`) | MODIFY |
| `frontend/src/pages/__tests__/StockDetailPage.test.jsx`, `RoutineDetailPage.test.jsx` | MODIFY |
| `frontend/src/i18n/{en,es,gl}.json` | MODIFY |
| `e2e/tests/helpers/{stocks,routines,offline,navigation}.js`, specs afectados, `e2e/screenshots.js` | MODIFY |
| `e2e/tests/a11y/scenes.js` | MODIFY |

## Execution evidence

**Date**: 2026-11-21
**Branch**: `feat/ux-phase2-buttons` (rebased onto `main` with #112 before this task)
**Modified files**:
- `frontend/src/components/OverflowMenu.jsx` + `.module.css` (new) — APG menu button: `aria-haspopup="menu"`, `aria-expanded`, `aria-controls`, `role="menu"`/`menuitem`, roving focus; ↓/Enter/Space open on the first item, ↑ on the last; ↓/↑ wrap, Home/End; Esc closes and returns focus; Tab hands focus to the trigger and lets the browser move on; a pointer outside or a route change closes it; Space activates a link item; disabled items stay focusable (`aria-disabled`) and run `onDisabledSelect` (the offline toast). Items are 44 px tall; the danger item is red in text and icon.
- `frontend/src/pages/StockDetailPage.jsx` + `.module.css` — top bar: «Back» + «More» (View history; Delete stock for the owner, disabled offline). Card: a new actions row with «Consume 1» (`btn primary`, the box glyph inline via `buttons.consumeGlyph`, hidden at zero units, `data-testid="consume-one"` kept) and «Edit» (`btn secondary`, `data-testid="edit-stock"`); labels never break and «Edit» wraps to its own line when both do not fit. Pin stays an icon toggle. The unused `.topActions` rule removed.
- `frontend/src/pages/RoutineDetailPage.jsx` — top bar: «Back», «Edit» (`btn secondary`, owner only, `data-testid="edit-routine"`) and «More» (View history; Deactivate/Activate and Delete routine for the owner).
- `frontend/src/styles/buttons.module.css` — `.consumeGlyph` (the consume glyph inside a text button).
- `frontend/src/i18n/{en,es,gl}.json` — `menu.more`, `menu.viewHistory`, `inventory.consumeOne`, `routine.detail.deleteRoutine`; `stockDetail.viewAll` and `routine.detail.viewAll` removed (only these headers used them). 599 keys, parity.
- Tests: `OverflowMenu.test.jsx` (new, 20 tests); `StockDetailPage.test.jsx` and `RoutineDetailPage.test.jsx` reach the moved actions through a `menuItem(user, name)` helper, and the owner/recipient tests assert the exact menu items.
- E2E: `helpers/navigation.js` `chooseFromMoreMenu(page, testId)` (by test id, any session language); `deleteStock`, `deleteRoutine`, `inventory.spec` and `routines.spec` use it and confirm inside the dialog; `a11y/scenes.js` `global__confirm-modal` opens the delete through the menu and gains `product__more-menu` and `routine__more-menu`.
- `docs/tasks/PHONE_QA_PENDING.md` — T152 section.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | `OverflowMenu` keyboard / close / disabled tests; full coverage | `docs/tasks/evidence/T152/coverage_menu.txt` | PASS — 20 tests; 100 / 100 / 100 / 100 |
| 2 | Headers: text buttons + «More» as specified | `docs/tasks/evidence/T152/headers/*.png`; page tests in `unit.txt` | PASS — owner and recipient menus asserted item by item |
| 3 | Offline behaviour kept, also inside «More» | `unit.txt` (`offline: clicking Edit / Delete stock / …`) | PASS |
| 4 | Two new a11y scenes; a11y spec | `docs/tasks/evidence/T152/a11y.txt` | PASS — 132 passed |
| 5 | 320 px at Extra large, both headers, light and dark | `docs/tasks/evidence/T152/headers/*_320_*` (+ `hdrshots.mjs` clip check) | PASS — no document overflow, no control clipped by an `overflow` ancestor, menus inside the viewport (35–295 px at 320) |
| 6 | Unit + coverage, ESLint, Prettier, i18n parity | `docs/tasks/evidence/T152/unit.txt` | PASS — 2203 tests; 98.9 / 97.54 / 98.69 / 99.58; parity true |
| 7 | Full E2E (dev + preview, preview restarted, fresh seed) | `docs/tasks/evidence/T152/e2e.txt`, `backend_reloads.txt` | PASS — 282 passed; reloads 29 → 29 |

### Design decisions

- **«Consume 1» and «Edit» on the product card, not in the top bar**: next to the number they change and lower on the screen (thumb reach, UX-018), and the top bar then fits «Back» + ⋮ at 320 px at Extra large. In the routine page «Mark as done» is already the main action lower down, so «Edit» stays in the top bar as secondary.
- **Tab focuses the trigger before the menu unmounts.** The first test run showed that leaving focus on an item that disappears mid-event lets each browser pick where focus lands (jsdom went back to the trigger, Chrome to the removed node's position). Handing it to the trigger without cancelling the Tab makes «next control» deterministic.
- **A disabled item keeps the menu open** after its refusal toast: the user sees why and can pick another action; the buttons it replaces behaved the same.
- **Card actions wrap instead of shrinking**: the first capture at 320 px Extra large broke «Consume 1» into two lines and the card's `overflow: hidden` clipped «Edit» — a document-overflow probe cannot see that, so the capture script now also checks controls clipped by an `overflow` ancestor.
- **Recipients**: «More» keeps only «View history» for a shared routine (no Edit, no deactivate, no delete); the product page keeps «Edit» for recipients as before (they edit their own category there), with no delete in «More».
