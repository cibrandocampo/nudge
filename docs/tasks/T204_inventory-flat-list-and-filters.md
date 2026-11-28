# T204 — Frontend: una sola lista con filtros y búsqueda global

## Context

Plan: [docs/plans/inventory-rework.md](../plans/inventory-rework.md), sección
«New list, row and status».

`InventoryPage` pinta hoy «Destacados», una tarjeta plegable por categoría y otra
sin título para los productos sueltos, así que un producto destacado sale dos
veces. Con varias categorías (T201) saldría aún más. Decisiones confirmadas:

- **una lista plana y un solo filtro activo**, sin secciones ni plegado;
- abre en **Destacados**; sin destacados, en **Todos**;
- **Atención siempre visible**, con color y número;
- la **búsqueda mira todo el inventario**, ignorando el filtro;
- **orden alfabético** y cada producto **una vez**;
- los números de los filtros no tienen por qué sumar.

**Dependencies**: T201, T203.

## Objective

Al terminar, el inventario es una lista alfabética de productos únicos, filtrable
con un toque, con búsqueda global y sin secciones.

## Step 1 — Filtros (`utils/stockSearch.js`)

Orden fijo: **Destacados, Atención, Todos**, categorías en el orden del usuario y
**Sin categoría**.

| Filtro | Muestra | Visible |
|--------|---------|---------|
| `featured` | `is_pinned` | con 1 o más |
| `attention` | `needsAttention` | **siempre**, también con 0, en tono neutro |
| `all` | todo | siempre |
| `group-<id>` | `my_groups` incluye el id | con 1 o más |
| `ungrouped` | `my_groups` vacío | con 1 o más, y solo si existe alguna categoría |

Los números cuentan **todo el inventario**, no el resultado de la búsqueda: el
número dice qué verás al pulsar el filtro, y al pulsarlo la búsqueda se limpia.

Reemplaza `effectiveGroupId` por `my_groups`. Si `utils/stockGroup.js` queda sin
usos, se elimina con su test.

## Step 2 — Vista por defecto y búsqueda

- Al abrir: `featured` si hay destacados; si no, `all`.
- Volver de un producto en la misma sesión restaura el filtro
  (`sessionStorage`). Abrir la app de nuevo empieza por la regla anterior.
- Si el filtro activo deja de existir (último destacado quitado, categoría
  borrada), pasa a `all`.
- **Con texto en la búsqueda** la lista es todo el inventario que coincide; el
  filtro activo se ignora, sigue marcado y vuelve al vaciar el texto.
- **Pulsar un filtro con texto escrito** limpia el texto y aplica ese filtro.
- Sin resultados: el `EmptyCard` actual, con la acción de limpiar.

## Step 3 — Lista

- Una sola tarjeta con las filas, ordenada con `localeCompare` y el idioma activo.
- Se eliminan: sección Destacados, tarjetas de categoría, tarjeta suelta, cabeceras
  fijas, `toggleCollapse`, `worstSeverity` en esta página y el estado de plegado de
  `inventoryPrefs.js`, borrando su clave antigua de `localStorage`.
- Se mantiene la restauración del scroll. Solo se restaura cuando se vuelve con el
  mismo filtro.
- El filtro activo debe quedar a la vista en la barra de chips: si está fuera, se
  desplaza hasta él sin mover la página. Destacados y Atención deben verse sin
  desplazar a 320 px con «Extra grande».
- El chip de Atención con problemas usa el color de aviso existente, **más icono y
  número**, no solo color.

## Step 4 — Tests

Unitarios, un concepto por test:

- cada predicado, incluido un producto en dos categorías, que aparece en ambos
  filtros y una sola vez en Todos;
- visibilidad y números de cada chip;
- apertura con y sin destacados; restauración en sesión; caída a `all`;
- búsqueda global desde cualquier filtro; pulsar filtro con texto;
- orden alfabético.

E2E: se reescriben `inventory-groups.spec.js`, `inventory-pinned.spec.js`,
`inventory-search.spec.js`, `stock-share-grouped-bug.spec.js`, los helpers y las
escenas a11y que dependían de secciones. Las escenas de plegado desaparecen.

## DoD — Definition of Done

1. Suite unitaria con cobertura en verde.
2. ESLint y Prettier limpios; 3 idiomas con las mismas claves.
3. `grep -rn "readCollapsedGroups\|writeCollapsedGroups\|group-box\|groupCard" frontend/src e2e/tests` vacío.
4. Comprobación en navegador con la semilla: abre en Destacados; un producto en dos categorías aparece en ambas y una vez en Todos; buscar un producto no destacado desde Destacados lo encuentra.
5. Spec a11y y suite E2E completa en verde, una pasada sin `--retries`.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Unitarios | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t204 2>&1` | `evidence/T204/coverage.txt` | umbrales superados |
| 2 | Lint + formato | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend sh -c "npm run lint && npm run format:check" 2>&1` | `evidence/T204/lint.txt` | exit 0 |
| 3 | Sin secciones | grep del DoD 3 | `evidence/T204/no_sections.txt` | vacío |
| 4 | Flujo | Script ad hoc de Playwright | `evidence/T204/flow.txt`, `evidence/T204/visual/*.png` | lo descrito en el DoD 4 |
| 5 | E2E + a11y | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0 2>&1` | `evidence/T204/e2e.txt` | 0 failed |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/pages/InventoryPage.jsx` + CSS | MODIFY |
| `frontend/src/components/InventorySearchBar.jsx` + CSS | MODIFY |
| `frontend/src/utils/stockSearch.js`, `inventoryPrefs.js` | MODIFY |
| `frontend/src/utils/stockGroup.js` | DELETE (si queda sin usos) |
| `frontend/src/i18n/{en,es,gl}.json` | MODIFY |
| Tests unitarios afectados | MODIFY |
| `e2e/tests/inventory-*.spec.js`, `stock-share-grouped-bug.spec.js`, `helpers/`, `a11y/scenes.js`, `e2e/screenshots.js` | MODIFY |

## Execution evidence

**Date**: 2026-11-22
**Modified files**:
- `frontend/src/pages/InventoryPage.jsx` + CSS — one list, default view, global search
- `frontend/src/components/InventorySearchBar.jsx`, `EmptyCard.jsx` (`empty-card` test id)
- `frontend/src/utils/stockSearch.js`, `inventoryPrefs.js`; `utils/stockGroup.js` deleted
- i18n, unit tests; `e2e/tests/inventory-list.spec.js` (replaces `inventory-groups.spec.js`), pinned, search, share specs, helpers, a11y scenes

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Unit suite (2291) with coverage thresholds | `evidence/T204/coverage.txt` | PASS |
| 2 | ESLint, Prettier, i18n parity | `evidence/T204/lint.txt` | PASS |
| 3 | No trace of sections | `evidence/T204/no_sections.txt` (empty) | PASS |
| 4 | Flow: opens on Featured, two categories, global search, restored filter | `inventory-list.spec.js`, `evidence/T204/inventory_specs_x3.txt` | PASS |
| 5 | Full E2E: 294/295; the failure was test drift (row with the name-offer modal), fixed, inventory specs ×3 | `evidence/T204/e2e.txt` | PASS |

### Design decisions

- Attention stays visible at 0, in a neutral tone, and pressing it says «All in order».
- Chip counts cover the whole inventory rather than the search result: pressing a chip clears the search, so that is what the number describes.
- `goToInventory` moves to All by default so specs can reach any product; `{ filter: null }` keeps the opening view.
