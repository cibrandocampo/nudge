# T129 — Frontend: un único flujo para consumir una unidad, con «Deshacer»

## Context

Plan: [docs/plans/consume-stock-rules-and-swipe.md](../plans/consume-stock-rules-and-swipe.md),
fase 2, sección «One consume flow (frontend)».

Hoy hay dos entradas para consumir una unidad, y las dos abren siempre
`LotPickerModal` aunque no haya nada que elegir:

- `InventoryPage.handleConsume(stock)` (el −1 de cada fila): abre el selector;
  al terminar hace parpadear la cantidad (`flashId`, `stockQtyFlash`).
- `StockDetailPage.handleConsume()` (botón `consume-one` de la cabecera):
  **sin conexión lo bloquea** con `offline.pageUnavailable`; si no, abre el
  selector.

El selector existía para que «un toque nunca sea una mutación silenciosa»,
porque un consumo de stock no se podía deshacer. Desde T128 sí:
`DELETE /api/stock-consumptions/{id}/` (solo el autor) y `consume` devuelve
`consumption_id`. Las rutinas ya hacen esto: `DashboardPage.runLog` muestra un
toast con acción «Deshacer» (`card.undo`, `duration: 5000`) que llama a
`useUndoLogRoutine`; si la mutación quedó encolada (`result.__queued`) muestra
otro toast sin «Deshacer».

Desde T125/T126 existen `lotsForSelection(stock, today)` (sin caducados, en
orden de consumo) y `needsLotChoice(groups)`.

Decisiones confirmadas: sin elección real, **consumir directamente** con
«Deshacer»; el selector solo con varios lotes; **la misma regla en el botón de
la página de producto**; sin conexión, el consumo se encola **sin «Deshacer»**.

**Dependencies**: T126, T128.

## Objective

Al terminar existe un único flujo para consumir una unidad que usan el
inventario y la página de producto: bloqueado si no hay nada consumible,
selector si hay elección, consumo directo en otro caso; un toast con «Deshacer»
tras un consumo en línea (directo o desde el selector) y sin él si quedó
encolado; y un hook `useUndoConsumeStock`. La fila del inventario sigue con su
botón −1 por ahora (el gesto es T130).

## Step 1 — `useUndoConsumeStock`

`frontend/src/hooks/mutations/useUndoConsumeStock.js`, siguiendo
`useUndoLogRoutine`: `DELETE /stock-consumptions/{id}/`, encolable, con su
etiqueta para la cola (`offline.label.undoConsumeStock`) y la invalidación de
las queries del stock (`['stock']`, `['stock', id]`, consumos, dashboard si
aplica — las mismas que invalida un consumo).

## Step 2 — El flujo

Un hook o función compartida (por ejemplo `useConsumeOne()` en
`frontend/src/hooks/`) con una entrada `consumeOne(stock)`:

1. Nada consumible (`quantity_available === 0`, o ningún grupo en
   `lotsForSelection(stock, today)`) → toast de `insufficient_stock` (sin
   petición). En T130 el gesto ya llegará bloqueado.
2. `needsLotChoice(groups)` → abre `LotPickerModal` (el componente que llama
   pinta el modal; el flujo le dice que lo abra).
3. Si no → `useConsumeStock` con `quantity: 1` y **sin `lotSelections`** (el
   servidor aplica el orden de consumo; la optimista usa el mismo orden desde
   T125).
4. Resultado:
   - en línea, con `consumption_id` → toast de éxito («1 unidad de {{name}}
     consumida») con acción «Deshacer» → `useUndoConsumeStock`;
   - encolado (`__queued`) → toast informativo sin «Deshacer»;
   - rechazo → `errorToastMessage` (los códigos `insufficient_stock`,
     `lot_unavailable`, `lot_expired`).
- `LotPickerModal`, al confirmar, termina en el mismo toast: pásale un callback
  o haz que el flujo reciba su resultado, para no duplicar el toast.
- Evita dos consumos a la vez del mismo stock (el `consumingId` actual del
  inventario).

## Step 3 — Las dos entradas

- `InventoryPage`: `handleConsume` usa el flujo; mantiene el parpadeo de la
  cantidad tras un consumo correcto.
- `StockDetailPage`: el botón `consume-one` usa el flujo. **Deja de bloquear sin
  conexión**: el consumo es encolable y se comporta como en el inventario
  (encolado, sin «Deshacer»). Actualiza los comentarios que hablaban de «pack
  picker» y de la elección de caja.

## Step 4 — i18n

En `frontend/src/i18n/{en,es,gl}.json`: el toast de consumo en línea, el de
consumo encolado, la acción «Deshacer» (reutiliza `card.undo` si el texto
encaja) y `offline.label.undoConsumeStock`.

## Step 5 — Tests

- `useUndoConsumeStock`: llama al `DELETE` correcto, se encola sin conexión.
- El flujo, un concepto por test: nada consumible → toast sin petición; un solo
  grupo → consume directo (sin `lot_selections`) y toast con «Deshacer»; pulsar
  «Deshacer» llama al `DELETE` con `consumption_id`; varios grupos → abre el
  selector y su confirmación acaba en el mismo toast; encolado → toast sin
  «Deshacer»; rechazo con código → mensaje traducido.
- `InventoryPage.test.jsx` y `StockDetailPage.test.jsx`: las dos entradas usan el
  flujo; la página de producto ya no bloquea sin conexión.
- Handlers MSW con estado para asertos tras la mutación (memoria del proyecto).

## DoD — Definition of Done

1. Tests afectados en verde:
   `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/hooks src/pages/__tests__/InventoryPage.test.jsx src/pages/__tests__/StockDetailPage.test.jsx src/components/__tests__/LotPickerModal.test.jsx`
2. El flujo, `useUndoConsumeStock` y los ficheros tocados sin líneas
   descubiertas.
3. Suite completa con cobertura y umbrales en verde
   (`--coverage.reportsDirectory=/tmp/coverage-t129`).
4. Lint y formato limpios; paridad i18n.
5. Comprobación en el navegador (dev, 375 px), con T124 y T128 aplicados: el −1
   de un stock con un solo lote consume directo y muestra «Deshacer»; pulsarlo
   devuelve la cantidad; un stock con dos lotes abre el selector. Capturas en la
   evidencia.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests afectados | Comando del DoD 1 `2>&1` | `evidence/T129/unit.txt` | 0 failed |
| 2 | Cobertura de los ficheros tocados | `npx vitest run … --coverage --coverage.include=…` con los ficheros nuevos y modificados | `evidence/T129/coverage_files.txt` | `Uncovered Line #s` vacío |
| 3 | Suite + cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t129 2>&1` | `evidence/T129/coverage.txt` | umbrales superados |
| 4 | Lint + formato + i18n | `npm run lint && npm run format:check` y el `node -e` de paridad | `evidence/T129/lint_i18n.txt` | exit 0, paridad `true` |
| 5 | Navegador | Script Playwright ad hoc (patrón de la memoria) | `evidence/T129/visual/*.png` | lo descrito en el DoD 5 |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/hooks/mutations/useUndoConsumeStock.js` | CREATE |
| `frontend/src/hooks/useConsumeOne.js` (o el nombre elegido) | CREATE |
| `frontend/src/components/LotPickerModal.jsx` | MODIFY |
| `frontend/src/pages/InventoryPage.jsx` | MODIFY |
| `frontend/src/pages/StockDetailPage.jsx` | MODIFY |
| `frontend/src/i18n/en.json`, `es.json`, `gl.json` | MODIFY |
| Tests de los hooks, de `InventoryPage`, `StockDetailPage` y `LotPickerModal` | CREATE / MODIFY |

## Execution evidence

**Date**: 2026-11-22
**Modified files**:
- `frontend/src/hooks/useConsumeOne.js`, `hooks/mutations/useUndoConsumeStock.js` — the shared flow and Undo
- `frontend/src/hooks/mutations/useConsumeStock.js` — the optimistic update and rollback also move `quantity_available`
- `frontend/src/components/LotPickerModal.jsx`, `pages/InventoryPage.jsx`, `pages/StockDetailPage.jsx` — both entries use the flow
- `frontend/src/i18n/{en,es,gl}.json`, unit tests, `e2e/tests/consumption-rules.spec.js`, `e2e/tests/a11y/scenes.js`

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Affected tests | `evidence/T129/unit.txt` | PASS |
| 2 | Touched files, no uncovered lines | `evidence/T129/coverage_files.txt` | PASS |
| 3 | Full suite with coverage | `evidence/T129/coverage.txt` | PASS |
| 4 | Lint, format, i18n parity | `evidence/T129/lint_i18n.txt` | PASS |
| 5 | Browser: direct consume, Undo restores, picker with two lots | `evidence/T129/browser.txt`, `visual/*.png` | PASS |
| 6 | Full E2E: 294/295; the failure was test drift, fixed and re-run ×3 | `evidence/T129/e2e.txt`, `consumption_rules_x3.txt` | PASS |

### Design decisions

- The failing spec assumed the picker always opens. Paracetamol's two boxes are one lot, so consuming directly is the confirmed rule: the test was wrong, not the app.
- Found while testing: offline, the row did not drop because the optimistic update ignored `quantity_available`. Fixed with its rollback.
