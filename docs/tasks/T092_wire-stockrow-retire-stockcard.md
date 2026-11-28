# T092 — Cablear `StockRow` y retirar `StockCard`

## Context

T091 dejó `StockRow` construido y probado pero sin llamante, y `StockCard`
sigue pintando la lista. Esta tarea hace el cambio y borra la tarjeta.

Es la tarea con todo el radio de impacto en e2e de la serie: `product-card` es
el localizador sobre el que están construidos **los dos helpers** de e2e y
cuatro specs. Es la misma forma que la regresión de T049, donde un cambio en
la estructura de un formulario rompió `helpers/stocks.js` en silencio porque
la DoD no pedía pasada de e2e.

Plan: `docs/plans/inventory-at-scale.md`, fase 2.

**Dependencies**: T090, T091.

## Objective

`InventoryPage` renderiza `StockRow`; `StockCard` y su CSS y sus tests
desaparecen del árbol; los dos helpers de e2e y las cuatro specs que dependen
de `product-card` quedan actualizados y en verde.

## Step 1 — Cambiar el llamante

En `InventoryPage.jsx`:

- Cambia el import de `StockCard` por `StockRow` y `renderStockCard` por
  `renderStockRow` (o el nombre que corresponda).
- Las filas de un mismo grupo se agrupan en un contenedor de lista con
  separadores entre filas, no una tarjeta suelta por producto. La sección de
  grupo (`cards.group`, `group-box`) se mantiene: hay una spec e2e encima.
- Mantén el testid `product-card` **en la fila**. No lo renombres. Renombrarlo
  obligaría a tocar los dos helpers y las cuatro specs sin ganar nada; el
  nombre sigue describiendo lo que es (el elemento que representa un producto
  en la lista).

## Step 2 — Retirar `StockCard`

- Borra `StockCard.jsx`, `StockCard.module.css` y
  `__tests__/StockCard.test.jsx`.
- Su único importador era `InventoryPage.jsx:9` (verificado). Quedan dos
  **comentarios** que lo mencionan y hay que actualizar para que no apunten a
  un fichero inexistente:
  - `RoutineCard.jsx:45` — «Mirrors the pattern used on StockCard».
  - `StockDetailPage.jsx:325` — «mirrors where `StockCard` puts…».
- Si `StockCard.module.css` tenía clases que `StockRow` necesita
  (`stockQtyFlash`, `sharedBadge`, `compactHeader`, `lotsBlock`), muévelas
  conscientemente: mover clases entre módulos es el cambio que los tests
  unitarios no detectan, y para eso está el guard de T044.

## Step 3 — Actualizar e2e

Radio real, verificado por grep sobre `e2e/tests`:

| Testid | Ficheros |
|--------|----------|
| `product-card` | `helpers/locators.js`, `helpers/stocks.js`, `inventory.spec.js`, `sharing.spec.js`, `share-couples-stock.spec.js`, `stock-share-grouped-bug.spec.js` |
| `shared-badge` | `sharing.spec.js`, `stock-share-grouped-bug.spec.js` |
| `group-box` | `stock-share-grouped-bug.spec.js` |

- Si conservas `product-card` y `shared-badge` (paso 1), la mayoría de los
  asserts sobreviven sin tocar. Lo que **sí** cambia es cualquier assert que
  espere ver filas de lote dentro de la tarjeta: ese desglose ya no está en la
  lista.
- Revisa `helpers/stocks.js` línea a línea: es el helper que T049 rompió.
- Los testids `card-lot-row`, `consumption-row` y `depletion-date` **no**
  aparecen en e2e (verificado); solo hay que atenderlos en los tests
  unitarios.

Para ejecutar las specs editadas sin reconstruir la imagen, móntalas:
`-v "$PWD/e2e/tests":/e2e/tests`.

## Step 4 — Actualizar tests unitarios

- `pages/__tests__/InventoryPage.test.jsx`: la lista ahora son filas. Ajusta
  los asserts que buscaban estructura de tarjeta.
- Comprueba `DashboardPage.test.jsx` y `StockDetailPage.test.jsx`: aparecían
  en el grep de testids compartidos. Si lo que usan es `consumption-row` o
  `depletion-date` de **sus propios** componentes (`RoutineCard`,
  `StockDetailPage`), no toques nada — verifica antes de editar.

## Step 5 — Verificación en la app real

Levanta el stack y recorre `http://localhost:15173/inventory` con la seed
cargada: comprueba que un producto sin ritmo de consumo pinta una sola línea,
que uno con ritmo pinta dos, y que el botón −1 abre el `LotPickerModal` sin
disparar la navegación al detalle.

## DoD — Definition of Done

1. `rg -c "StockCard" frontend/src` devuelve 0 (incluidos los dos comentarios) y los tres ficheros no existen.
2. `InventoryPage` renderiza `StockRow`; el testid `product-card` sigue presente en la fila.
3. Guard `cssModuleReferences.test.js` en verde (cubre las clases movidas desde `StockCard.module.css`).
4. `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage` con gates PASS.
5. **Suite e2e completa** en verde en `chromium-dev`, no solo las specs tocadas. Es la tarea con el radio de impacto, así que la pasada es completa.
6. Las cuatro specs afectadas pasan **3 veces seguidas** sin `--retries`, según `test-discipline`. Si alguna falla de forma intermitente, diagnostica antes de tocar nada: la firma conocida de flakiness por latencia acumulada es un timeout de 30 s a nivel de test + `browserContext.close: Failed to find context`, y no se arregla subiendo timeouts.
7. `npm run lint -- --max-warnings 0` y `npm run format:check` limpios.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tarjeta retirada | `rg -c "StockCard" frontend/src ; ls frontend/src/components/StockCard.* 2>&1` | `removed.txt` | 0 referencias, ficheros ausentes |
| 2 | Fila cableada | `rg -n "StockRow\|product-card" frontend/src/pages/InventoryPage.jsx frontend/src/components/StockRow.jsx` | `wired.txt` | La página importa `StockRow`; el testid sigue |
| 3 | Cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage 2>&1 \| tail -15` | `coverage.txt` | Gates PASS |
| 4 | Suite e2e completa | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:15173 -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --project=chromium-dev 2>&1 \| tail -20` | `e2e_full.txt` | 0 failed |
| 5 | Estabilidad ×3 | Repetir el comando 4 sobre las specs afectadas, 3 veces, sin `--retries` | `e2e_repeat.txt` | 3/3 en verde |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/pages/InventoryPage.jsx` | MODIFY |
| `frontend/src/pages/InventoryPage.module.css` | MODIFY |
| `frontend/src/components/StockCard.jsx` | DELETE |
| `frontend/src/components/StockCard.module.css` | DELETE |
| `frontend/src/components/__tests__/StockCard.test.jsx` | DELETE |
| `frontend/src/components/StockRow.module.css` | MODIFY (clases migradas) |
| `frontend/src/components/RoutineCard.jsx` | MODIFY (comentario) |
| `frontend/src/pages/StockDetailPage.jsx` | MODIFY (comentario) |
| `frontend/src/pages/__tests__/InventoryPage.test.jsx` | MODIFY |
| `e2e/tests/helpers/locators.js` | MODIFY |
| `e2e/tests/helpers/stocks.js` | MODIFY |
| `e2e/tests/{inventory,sharing,share-couples-stock,stock-share-grouped-bug}.spec.js` | MODIFY |

## Execution evidence

**Date**: 2026-08-11

**Modified files**:
- `frontend/src/pages/InventoryPage.jsx` — MODIFY. Renders `StockRow`; rows of a section
  are wrapped in one `rowList` surface; the ungrouped block is now guarded on being
  non-empty so it does not emit an empty container.
- `frontend/src/pages/InventoryPage.module.css` — MODIFY. `.rowList` added.
- `frontend/src/components/StockCard.jsx`, `StockCard.module.css`,
  `__tests__/StockCard.test.jsx` — DELETE.
- `frontend/src/components/StockRow.module.css` — MODIFY. Pulse keyframes comment updated:
  this is now their only definition.
- `frontend/src/components/StockRow.jsx`, `RoutineCard.jsx`, `ShareWithSection.module.css`,
  `utils/consumption.js`, `styles/cards.module.css`, `pages/StockDetailPage.jsx` — MODIFY,
  comments only: every reference to the deleted file rewritten.
- `frontend/src/components/__tests__/LotRow.test.jsx` — MODIFY. Used `card-lot-row`, a
  testid the app no longer produces; switched to `pack-row`, a real call site.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | `rg -c "StockCard" frontend/src` → 0; three files absent | `evidence/T092/removed.txt` | PASS |
| 2 | `InventoryPage` renders `StockRow`; `product-card` still on the row | `evidence/T092/wired.txt` | PASS |
| 3 | `cssModuleReferences.test.js` green | `evidence/T092/coverage.txt` | PASS |
| 4 | Coverage gates 97.51 / 95.02 / 96.5 / 98.52 vs 95 / 93 / 95 / 95 | `evidence/T092/coverage.txt` | PASS |
| 5 | **Full** e2e suite on `chromium-dev`: 83/83 | `evidence/T092/e2e_full.txt` | PASS |
| 6 | Four affected specs, 3 consecutive runs, no `--retries`: 14/14 ×3 | `evidence/T092/e2e_repeat.txt` | PASS |
| 7 | `lint --max-warnings 0` + `format:check` clean | `evidence/T092/lint_format.txt` | PASS |
| 8 | Real app, 390 px viewport, 11 rows measured | `evidence/T092/rows.png` | PASS |

Unit suite: **1678 tests, 100 files, all passing**. `StockRow.jsx` at 100% on all four
metrics.

Measured in the running app with the seed loaded: rows are **44 px** with no consumption
rate and **57–60 px** with one, and **ten products are visible above the fold** where the
card layout showed three and a half. The −1 button opens the `LotPickerModal` with the URL
still on `/inventory` — it does not fall through to the row's navigation.

### Design decisions

- **The e2e suite passed 83/83 on the first run, with no spec edits at all.** The task
  budgeted for updating four specs and both helpers. None needed it, because every
  assertion goes through `filter({ hasText })`, testids, or ARIA roles — never through card
  structure — and T091 deliberately kept `product-card`, `shared-badge`, `Consume 1 unit`
  and `Open details`. The e2e files are therefore untouched, contrary to the task's file
  table.
- **Rows share one surface per section** rather than each carrying its own border, radius
  and margin. That chrome was ~14 px per product, which at 44 px rows would have been a
  third of the list's height. Separation comes from the row's own bottom border.
- **The ungrouped block is now guarded on `length > 0`.** Previously an empty array simply
  mapped to nothing; with a wrapping container it would have emitted an empty bordered box.
- **Eight comment references to the deleted file, not the two the task listed.** The task
  named `RoutineCard.jsx` and `StockDetailPage.jsx`; `rg` also found them in
  `cards.module.css` (×2), `ShareWithSection.module.css`, `consumption.js` and
  `StockRow.jsx`'s own docstring. All rewritten to describe the thing rather than name a
  file that no longer exists — a dangling filename sends the next reader hunting.
- **A stale comment in `cards.module.css` was corrected while there**: `.cardTitle +
  .cardStockBadge` was documented as serving the inventory alert blocks, which T090
  removed. The selector is still live — `HistoryEntryCard` renders those two as siblings —
  so the rule stays and only the comment changed.
- **`InventoryPage.jsx` sits at 93.8% branches**, from two guards (`if (consumingId)
  return`, `if (id != null)`) that pre-date this series and were not touched here. Global
  gates pass and the files this task owns are at 100%; chasing unrelated pre-existing
  branches is its own task.
