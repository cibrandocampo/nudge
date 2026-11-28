# T126 — Frontend: las rutinas solo preguntan si hay elección, y `lot_expired`

## Context

Plan: [docs/plans/consume-stock-rules-and-swipe.md](../plans/consume-stock-rules-and-swipe.md),
fase 1, secciones «When to ask» y «Refusals».

Hoy, al confirmar una rutina con stock, `DashboardPage.markDone` y su
equivalente en `RoutineDetailPage` abren el selector de lotes siempre que
`routine.requires_lot_selection` es verdadero. Hasta T124 eso era «hay algún
lote con número», así que el selector salía aunque solo hubiera un lote y
nada que elegir.

Con T124 y T125:

- el backend redefine `requires_lot_selection` = «más de un grupo consumible»
  y rechaza una selección de un lote caducado con
  **422 `{"code": "lot_expired", "lot_ids": [...]}`**;
- el frontend tiene `lotsForSelection(stock, today)` (sin caducados, en orden de
  consumo) y `needsLotChoice(groups)` (`groups.length > 1`).

Falta usar esa regla al confirmar y que la interfaz explique `lot_expired`.
Los errores con código se traducen en `frontend/src/utils/errors.js`
(`ERROR_CODE_I18N_KEYS`, hoy `insufficient_stock` y `lot_unavailable`); la cola
offline (`frontend/src/offline/sync.js`) guarda el `code` y el cuerpo de un
rechazo definitivo para que la entrada fallida diga por qué.

**Dependencies**: T124, T125.

## Objective

Al terminar, confirmar una rutina abre el selector **solo** si hay más de un
lote consumible; si hay uno, se registra directamente (el servidor aplica el
orden de consumo); y un `lot_expired` —en vivo o al reproducir la cola
offline— se muestra con un mensaje traducido.

## Step 1 — Cuándo se abre el selector en las rutinas

En `DashboardPage.markDone` y en la confirmación de `RoutineDetailPage`:

- Calcula los grupos desde el stock en caché (`findCachedStock` +
  `lotsForSelection(stock, today)`), como hoy, porque tiene que funcionar sin
  conexión.
- `needsLotChoice(groups)` → abre `LotConsumeModal` como hoy.
- Si no → registra directamente (`runLog` sin `lotSelections`).
- Si el stock no está en caché, usa `routine.requires_lot_selection` del
  servidor como respaldo (misma regla desde T124). Documenta el porqué en un
  comentario.
- El caso «no hay ningún grupo consumible» (hoy un toast genérico) ya no debería
  llegar aquí, porque la tarjeta se bloquea con `stock_quantity_available`
  (T165). Si se mantiene una guarda, que muestre el mensaje de
  `insufficient_stock`, no el genérico.
- Si las dos páginas repiten la misma decisión, llévala a una función
  compartida (por ejemplo en `lotsForSelection.js`) en lugar de duplicarla.

## Step 2 — `lot_expired`

- `utils/errors.js`: `lot_expired: 'errors.lotExpired'`.
- i18n en los tres idiomas:

  | Idioma | `errors.lotExpired` |
  |--------|---------------------|
  | en | This batch has expired and can't be used. |
  | es | Este lote ha caducado y no se puede usar. |
  | gl | Este lote caducou e non se pode usar. |

- Comprueba que la entrada fallida de la cola offline (el componente que pinta
  el `errorMessage` guardado por `offline/sync.js`, `PendingBadge` o el que sea)
  resuelve el código por el mismo mapa: si usa otro, añade ahí también
  `lot_expired`.

## Step 3 — Tests

- `DashboardPage.test.jsx` y `RoutineDetailPage.test.jsx`:
  - un solo grupo consumible → se registra sin abrir el selector (con un handler
    MSW con estado, como pide la memoria del proyecto para asertos tras una
    mutación);
  - dos grupos → se abre el selector;
  - un grupo vigente + uno caducado → sin selector;
  - stock no cacheado → decide `requires_lot_selection`.
- `utils/__tests__/errors.test.js` (o donde se pruebe `errorToastMessage`):
  `lot_expired` → mensaje traducido.
- Cola offline: una reproducción que recibe 422 `lot_expired` queda en error con
  ese código y el mensaje se muestra traducido.

## DoD — Definition of Done

1. Tests afectados en verde:
   `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/pages/__tests__/DashboardPage.test.jsx src/pages/__tests__/RoutineDetailPage.test.jsx src/utils src/offline`
2. Ficheros tocados sin líneas descubiertas.
3. Suite completa con cobertura y umbrales en verde
   (`--coverage.reportsDirectory=/tmp/coverage-t126`).
4. Lint y formato limpios; paridad i18n con `errors.lotExpired`.
5. Comprobación en dev (navegador, con T124 aplicado): una rutina de la semilla
   cuyo stock tiene un solo lote con número se confirma sin selector; una con
   dos lotes abre el selector. Capturas en la evidencia.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests afectados | Comando del DoD 1 `2>&1` | `evidence/T126/unit.txt` | 0 failed |
| 2 | Cobertura de los ficheros tocados | `npx vitest run … --coverage --coverage.include=…` con los ficheros modificados | `evidence/T126/coverage_files.txt` | `Uncovered Line #s` vacío |
| 3 | Suite + cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t126 2>&1` | `evidence/T126/coverage.txt` | umbrales superados |
| 4 | Lint + formato + i18n | `npm run lint && npm run format:check` y el `node -e` de paridad | `evidence/T126/lint_i18n.txt` | exit 0, paridad `true` |
| 5 | Navegador | Script Playwright ad hoc (patrón de la memoria) | `evidence/T126/visual/*.png` | lo descrito en el DoD 5 |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/pages/DashboardPage.jsx` | MODIFY |
| `frontend/src/pages/RoutineDetailPage.jsx` | MODIFY |
| `frontend/src/utils/lotsForSelection.js` | MODIFY (si la decisión se comparte) |
| `frontend/src/utils/errors.js` | MODIFY |
| `frontend/src/i18n/en.json`, `es.json`, `gl.json` | MODIFY |
| Componente de la entrada fallida de la cola (si no usa `errors.js`) | MODIFY |
| Tests de las páginas, de `errors` y de la cola | MODIFY |

## Execution evidence

**Date**: 2026-11-20
**Modified files**:
- `frontend/src/utils/lotsForSelection.js` — new `routineLotDecision(routine, stock, today)`: the one decision both pages share. From the cached stock: `ask` (with the groups) when `needsLotChoice`, `log` with one consumable lot or no stock, `insufficient` when the cached stock has nothing consumable. Stock not cached (or without a `lots` array) → the server's `requires_lot_selection` stands in: `log` / `unavailable`.
- `frontend/src/utils/errors.js` — `lot_expired: 'errors.lotExpired'` in `ERROR_CODE_I18N_KEYS` (used by both `errorToastMessage` and `queueErrorMessage`, so live and queued refusals translate alike); new `lotDecisionError(decision, routine, t)`: `insufficient` → `errors.insufficientStock` with `required = stock_usage`, `available = 0`; `unavailable` → `common.actionError`.
- `frontend/src/pages/DashboardPage.jsx`, `frontend/src/pages/RoutineDetailPage.jsx` — `markDone` switches on `routineLotDecision` instead of `routine.requires_lot_selection`; the Today card is reverted whenever nothing is logged.
- `frontend/src/i18n/{en,es,gl}.json` — `errors.lotExpired` (597 keys, parity true).
- Tests: `DashboardPage.test.jsx` and `RoutineDetailPage.test.jsx` gain a «when confirming asks for a lot (T126)» block (one lot → logged, no picker; two → picker; one valid + one expired → no picker; all expired → insufficient-stock message; not cached → `requires_lot_selection` decides, both ways) with stateful MSW handlers; `lotsForSelection.test.js` covers `routineLotDecision` and an undated lot on either side of the comparator; `errors.test.js` covers `lot_expired` (toast + queue) and `lotDecisionError`; `sync.test.js` a replayed log refused with 422 `lot_expired` stays in error with code and body; `PendingBadge.test.jsx` shows it translated.
- `offline/sync.js` and `PendingBadge.jsx` unchanged: the worker already stores `body.code` and the badge already resolves it through `queueErrorMessage`.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Affected tests (DoD command) | `docs/tasks/evidence/T126/unit.txt` | PASS — 31 files, 633 tests |
| 2 | Touched files fully covered | `docs/tasks/evidence/T126/coverage_files.txt` | PASS — DashboardPage, RoutineDetailPage, errors.js, lotsForSelection.js 100/100/100/100, `Uncovered Line #s` empty |
| 3 | Full suite + coverage thresholds | `docs/tasks/evidence/T126/coverage.txt` | PASS — 116 files, 2182 tests; 98.89 / 97.51 / 98.68 / 99.57 |
| 4 | Lint + format + i18n parity | `docs/tasks/evidence/T126/lint_i18n.txt` | PASS — exit 0, 597 keys, parity true, `errors.lotExpired` in all three |
| 5 | Browser check (dev, Pixel-size viewport) | `docs/tasks/evidence/T126/visual/*.png` + `t126.mjs` | PASS — see note |

**DoD 5 note.** The seed has no routine whose stock holds exactly one numbered lot (Ebastine and Hidroferol have three, Brita one unnumbered). For the check, Ebastine's `EBA-2` and `EBA-3` were deleted from the Django shell, leaving `EBA-1`; the database was reseeded afterwards. Confirming «Take antihistamine» logged at once — no dialog, «Marked as done» toast, POST body without `lot_selections` (`02_one_lot_logged_no_picker.png`); confirming «Take Vitamin D» (HID-A, unnumbered, HID-B) opened the picker (`03_two_lots_picker.png`). Seeding a single-numbered-lot routine belongs to T127.

### Design decisions

- **Stock not cached but the server says there is a choice → generic error, not a log.** The picker cannot be built without the lots, and logging without a selection would skip the user's choice. The dashboard and the detail page both warm `useStockList()`, so this is the offline-before-first-fetch edge only.
- **Nothing consumable in the cache → `insufficient_stock` message, nothing logged.** Keeps a doomed log out of the offline queue; online the card is already blocked by `stock_quantity_available`.
- `lotDecisionError` lives in `errors.js` beside the other message resolvers; the decision itself stays i18n-free in `lotsForSelection.js`.
