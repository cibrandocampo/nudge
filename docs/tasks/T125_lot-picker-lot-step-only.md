# T125 — Frontend: el selector pregunta el lote, nunca la caja

## Context

Plan: [docs/plans/consume-stock-rules-and-swipe.md](../plans/consume-stock-rules-and-swipe.md),
fase 1, secciones «One consumption order, everywhere» y «The box step
disappears».

El frontend tiene hoy **dos copias** de un FEFO que consume lo que no debe:

- `frontend/src/utils/lotsForSelection.js`: `groupLots` agrupa por
  `(lot_number, expiry_date)`, ordena los grupos con `fefoCompare` (caducidad,
  luego `created_at`) y **incluye lotes caducados**; `lotsForSelection` parte
  cada grupo en `packs` (filas con número de serie) y `bulk`; `needsPackChoice`
  y `allocateFromGroup(group, needed, chosenPackLotIds)` sostienen el paso «¿qué
  caja?».
- `frontend/src/hooks/mutations/useConsumeStock.js`: `applyConsumption` (la
  actualización optimista) ordena con su propio `fefoCompare` y **descuenta
  primero un lote caducado** cuando no hay selección.

`frontend/src/components/LotConsumeModal.jsx` tiene dos pasos: elegir lote y,
si el grupo tiene varias cajas con número de serie, elegir la caja (`pack-row`,
`pack-confirm`, `soloPack`). Lo usan `LotPickerModal` (−1 de una unidad) y la
confirmación de rutinas (`DashboardPage`, `RoutineDetailPage`).

El usuario no puede saber qué caja tiene en la mano: un cartucho de FIASP lleva
lote y caducidad, nunca el número de serie de su caja. Decisión confirmada:
**se pregunta el lote, nunca la caja**; dentro del lote, **la caja empezada
primero**.

`groupLots` también alimenta la lista de lotes de la página de producto
(`StockLotsList`), que **no cambia**: sigue mostrando cada caja con su serie.

**Dependencies**: None (el orden del cliente no depende del servidor; T124
hace lo mismo en el backend).

## Objective

Al terminar, el frontend tiene **una sola** definición del orden de consumo
(la del plan) y la usan tanto el selector como la actualización optimista;
ningún lote caducado se ofrece ni se descuenta; `LotConsumeModal` tiene un solo
paso (el lote) y reparte dentro de cada lote en orden de consumo; existe
`needsLotChoice(groups)`; y desaparece el código del paso de caja.

## Step 1 — Orden de consumo en `lotsForSelection.js`

- `lotsForSelection(stock, today)`: nuevo argumento `today` (el instante de
  medianoche UTC que ya comparten las listas, como en `stockAlerts`). Excluye
  los lotes con `expiry_date <= today` y los vacíos.
- Orden de los grupos: caducidad ascendente (sin caducidad al final), luego
  `lot_number`. Orden de las filas dentro del grupo: `quantity` ascendente (la
  caja empezada primero), luego `created_at`. Es el mismo orden que el backend
  (T124): escríbelo como **una función exportada** (por ejemplo un comparador o
  un `consumptionOrder(lots, today)`) y documenta que replica a
  `Stock.consumable_lots()`.
- El grupo deja de partirse en `packs`/`bulk` para consumir: `rows` (o el nombre
  que elijas) en orden de consumo. `allocateFromGroup(group, needed)` reparte
  en ese orden; desaparece `chosenPackLotIds`.
- `needsLotChoice(groups)` → `groups.length > 1`. Documenta que es la misma
  regla que `requires_lot_selection` en el backend.
- `groupLots` sigue sirviendo a `StockLotsList` **sin cambios de
  comportamiento** (la página de producto lista también lotes caducados, para
  poder borrarlos): no le apliques el filtro de caducados.
- Se borran `needsPackChoice` y `bulkQuantity` si dejan de usarse.

## Step 2 — Actualización optimista (`useConsumeStock.js`)

`applyConsumption` sin selección usa el orden de consumo exportado del Step 1
(sin caducados) en vez de su `fefoCompare` propio. Borra la copia. El
`registerRollback('consumeStock', …)` no cambia.

## Step 3 — `LotConsumeModal` de un solo paso

- Un único paso: elegir el lote (radio con `needed = 1`, reparto por lotes con
  `needed > 1`, como hoy).
- Al confirmar, la selección por lote se convierte en `[{lot_id, quantity}]`
  con `allocateFromGroup` (caja empezada primero).
- Se borran el estado `step`, el paso de cajas, `soloPack`, los testids
  `pack-row` y `pack-confirm`, y el botón «Atrás».
- Actualiza el comentario del componente (ya no hay dos pasos).
- `LotPickerModal`: actualiza su comentario («same two steps») y pasa `today` a
  `lotsForSelection`.
- Todos los que llaman a `lotsForSelection` (`DashboardPage`,
  `RoutineDetailPage`, `LotPickerModal`, el resto que aparezca en
  `grep -rn lotsForSelection frontend/src`) le pasan `today`. **No** cambies
  aquí cuándo se abre el selector: eso es T126.

## Step 4 — i18n

Borra de `frontend/src/i18n/{en,es,gl}.json` las claves que solo usaba el paso
de caja: `lot.modal.pickPack`, `lot.modal.unidentifiedUnits`,
`lot.modal.packCount`, `lot.modal.back`, `lot.modal.errorPackCount` (comprueba
con `grep -rn` cada una antes de borrarla). No toques `stockDetail.togglePacks`
ni `stockDetail.confirmDeletePack`: son de la página de producto.

## Step 5 — Tests

- `frontend/src/utils/__tests__/lotsForSelection.test.js`: un test por regla
  del orden (caducado fuera, lote que caduca hoy fuera, sin caducidad al final,
  `lot_number`, caja empezada primero, `created_at`); `needsLotChoice`;
  `allocateFromGroup` reparte en orden; `groupLots` sigue igual para la lista de
  producto (incluye caducados).
- `useConsumeStock` (sus tests): sin selección, la optimista descuenta del lote
  vigente aunque haya uno caducado antes.
- `LotConsumeModal.test.jsx` y `LotPickerModal.test.jsx`: se borran los casos del
  paso de caja; con dos cajas del mismo lote, confirmar envía la caja empezada;
  un stock con un lote caducado no lo ofrece.
- Los demás tests que usan los testids o claves borrados
  (`StockDetailPage.test.jsx`, `StockLotsList.test.jsx`…): ajústalos solo si
  dependían del paso de caja.

## DoD — Definition of Done

1. Tests afectados en verde:
   `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/utils/__tests__/lotsForSelection.test.js src/components/__tests__/LotConsumeModal.test.jsx src/components/__tests__/LotPickerModal.test.jsx src/hooks`
2. `lotsForSelection.js`, `LotConsumeModal.jsx`, `LotPickerModal.jsx` y
   `useConsumeStock.js` sin líneas descubiertas.
3. Suite completa con cobertura y umbrales en verde
   (`--coverage.reportsDirectory=/tmp/coverage-t125`).
4. Lint y formato limpios; paridad i18n.
5. Sin restos:
   `grep -rnE "needsPackChoice|soloPack|pack-row|pack-confirm|chosenPackLotIds|lot\.modal\.(pickPack|unidentifiedUnits|packCount|back|errorPackCount)" frontend/src`
   vacío, y una sola implementación del orden:
   `grep -rn "function fefoCompare" frontend/src` sin resultados en
   `lotsForSelection.js` ni en `useConsumeStock.js`.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests afectados | Comando del DoD 1 `2>&1` | `evidence/T125/unit.txt` | 0 failed |
| 2 | Cobertura de los ficheros tocados | `npx vitest run --coverage --coverage.reportsDirectory=/tmp/coverage-t125-files --coverage.include=src/utils/lotsForSelection.js --coverage.include=src/components/LotConsumeModal.jsx --coverage.include=src/components/LotPickerModal.jsx --coverage.include=src/hooks/mutations/useConsumeStock.js …` (en el contenedor `frontend`) | `evidence/T125/coverage_files.txt` | `Uncovered Line #s` vacío |
| 3 | Suite + cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t125 2>&1` | `evidence/T125/coverage.txt` | umbrales superados |
| 4 | Lint + formato + i18n | `npm run lint && npm run format:check` y el `node -e` de paridad | `evidence/T125/lint_i18n.txt` | exit 0, paridad `true` |
| 5 | Restos | Los grep del DoD 5 | `evidence/T125/leftovers.txt` | vacíos |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/utils/lotsForSelection.js` | MODIFY |
| `frontend/src/hooks/mutations/useConsumeStock.js` | MODIFY |
| `frontend/src/components/LotConsumeModal.jsx` (+ su CSS module) | MODIFY |
| `frontend/src/components/LotPickerModal.jsx` | MODIFY |
| `frontend/src/pages/DashboardPage.jsx`, `frontend/src/pages/RoutineDetailPage.jsx` | MODIFY (solo pasar `today`) |
| `frontend/src/i18n/en.json`, `es.json`, `gl.json` | MODIFY |
| `frontend/src/utils/__tests__/lotsForSelection.test.js` | MODIFY |
| `frontend/src/components/__tests__/LotConsumeModal.test.jsx`, `LotPickerModal.test.jsx` | MODIFY |
| Tests de `useConsumeStock` | MODIFY |

## Execution evidence

**Date**: 2026-11-20
**Modified files**:
- `frontend/src/utils/lotsForSelection.js` — one consumption order (`consumptionOrder(lots, today)`, replicates `Stock.consumable_lots()`): no expired/empty lot, expiry asc nulls last, `lot_number`, `quantity` (opened box first), `created_at`. New `expiryToday()` (midnight UTC, the stock detail page's convention) and `needsLotChoice(groups)`. `lotsForSelection(stock, today)` returns groups with `rows` in consumption order; `allocateFromGroup(group, needed)` takes them in that order. `groupLots` keeps its behaviour for the detail list (expired included, expiry then `created_at`), sharing `collectGroups` + `byExpiry`. `needsPackChoice`, `bulkQuantity`, `fefoCompare` and the packs/bulk split are gone.
- `frontend/src/hooks/mutations/useConsumeStock.js` — `applyConsumption` without a selection uses `consumptionOrder` (its own `fefoCompare` deleted) and keeps the cache's lot order instead of re-sorting it.
- `frontend/src/components/LotConsumeModal.jsx` (+ `.module.css`) — one step: the lot. `step`, the box step, `soloPack`, `pack-row`/`pack-confirm`/`bulk-row`/`group-serial` and «Back» removed; `.itemStatic`, `.packSerial`, `.groupSerial` removed.
- `frontend/src/components/LotPickerModal.jsx`, `pages/DashboardPage.jsx`, `pages/RoutineDetailPage.jsx` — pass `expiryToday()` to `lotsForSelection`. When the picker opens is unchanged (T126).
- `frontend/src/utils/lotSuggestions.js` — comment pointed at the deleted `fefoCompare`.
- `frontend/src/i18n/{en,es,gl}.json` — removed `lot.modal.pickPack`, `packCount`, `back`, `errorPackCount` (596 keys, parity true).
- Tests: `lotsForSelection.test.js` rewritten (one test per order rule, `needsLotChoice`, `allocateFromGroup`, `groupLots` keeps expired); `LotConsumeModal.test.jsx` and `LotPickerModal.test.jsx` lose the box step and gain «two boxes of one lot → the opened one is sent», «expired lot not offered»; `mutationsCoverage.test.jsx` checks the optimistic lots while the POST is held (expired lot skipped, opened box first); `useStock.test.jsx` expects the cache order to be kept.
- Time bombs removed: picker-path fixtures in `DashboardPage`, `RoutineDetailPage`, `InventoryPage` and `useStock` tests expired in 2027 and would now be filtered out as expired — moved to 2099/2100. `LotConsumeModal` tests use a fixed `TODAY`; `LotPickerModal` tests fake `Date` only.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Affected tests | `docs/tasks/evidence/T125/unit.txt` | PASS — 21 files, 371 tests |
| 2 | Touched files fully covered | `docs/tasks/evidence/T125/coverage_files.txt` | PASS — 100/100/100/100, `Uncovered Line #s` empty |
| 3 | Full suite + coverage thresholds | `docs/tasks/evidence/T125/coverage.txt` | PASS — 116 files, 2156 tests; 98.89 / 97.51 / 98.67 / 99.57 |
| 4 | Lint + format + i18n parity | `docs/tasks/evidence/T125/lint_i18n.txt` | PASS — exit 0, parity true |
| 5 | No leftovers, one order implementation | `docs/tasks/evidence/T125/leftovers.txt` | PASS — see note; `function fefoCompare` absent |
| 6 | E2E specs that open the lot modal (extra) | `docs/tasks/evidence/T125/e2e_modal_specs.txt` | PASS — 17/17 chromium-dev, 0 backend reloads |

### Design decisions

- **DoD 5 grep vs. the stock detail list.** The literal grep still hits `pack-row` and `lot.modal.unidentifiedUnits`, all in the product page's lot list (`StockLotsList`, its tests, `LotRow.test`, `StockDetailPage.test`). The task says that list does not change and to grep each key before deleting it; both are its own, so they stay. `leftovers.txt` shows the grep scoped away from it is empty.
- `today` is computed by each caller with `expiryToday()` and passed down, rather than read inside `lotsForSelection`, as `lotSuggestions` and `lotExpirySeverity` already do.
- The optimistic consume now maps over the cached lots instead of returning them re-sorted, so a consume never reshuffles the order the server sent.
