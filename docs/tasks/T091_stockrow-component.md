# T091 — Componente `StockRow`: la fila compacta

## Context

`StockCard` mide entre 105 px (un lote) y 160 px (tres lotes), y su altura es
impredecible porque renderiza una fila por grupo de lotes
(`StockCard.jsx:118`). Con 20 productos la lista son ~2 600 px, casi cuatro
pantallas. El desglose por lotes solo hace falta cuando miras **un** producto,
y esa pantalla ya existe.

Esta tarea construye el sustituto de forma aislada. **No lo cablea**: al
terminar, `StockRow` existe con sus tests y `StockCard` sigue siendo el que
pinta la lista. El cambio de llamante es T092.

Plan: `docs/plans/inventory-at-scale.md`, fase 2.

**Dependencies**: None.

## Objective

Un componente `StockRow` que renderice un producto en una fila de 44 px, con
una segunda línea condicional que responda a «¿tengo que comprar?», y que sea
testeable contra props directas sin depender de `InventoryPage`.

## Step 1 — Estructura del componente

`frontend/src/components/StockRow.jsx` + `StockRow.module.css`.
Props: las mismas que `StockCard` hoy — `{ stock, consuming, flashing, onConsume }`.

**Línea 1** (siempre, altura mínima 44 px):

| Elemento | Origen |
|----------|--------|
| Punto de severidad | `borderTokensFromStock(stock).dot` — reutiliza el helper, no reimplementes |
| Nombre | `stock.name`, con `text-overflow: ellipsis` |
| Insignia de compartido | Igual que `StockCard.jsx:68-82`: icono `users`, variantes propietario/receptor, `data-testid="shared-badge"` y `data-variant`. **Debe conservarse tal cual**: hay specs e2e encima |
| Cantidad | `stock.quantity_available ?? stock.quantity ?? 0` + `t('common.unit')`, con la animación `flashing` que ya existe |
| Botón −1 | Solo si la cantidad > 0. Mismo `onConsume`, mismo aria-label |

La fila entera navega a `/inventory/${stock.id}`; el botón −1 y la insignia
paran la propagación (`stopPropagation`), igual que hoy.

**Línea 2** (condicional, pequeña y apagada): se renderiza **solo si**
`ownRate + sharedRate > 0`, exactamente el mismo guard que usa hoy
`StockCard.jsx:124`. Contenido, en este orden:

1. Icono `≈` si `stock.depletion_is_estimated` (testid `estimated-icon`).
2. Ritmo mensual, con la conversión `toMonthly` que ya existe en `StockCard`
   (muévela a `utils/` o cópiala al nuevo componente, pero no dejes dos
   definiciones vivas).
3. **Un solo** aviso de caducidad, derivado de `stock.expiry_severity`:
   `reached` gana a `soon`. Nada si es `none`. Testid `row-expiry-warning`.
4. Fecha de agotamiento **alineada a la derecha**: `sin stock` si la cantidad
   disponible es 0, si no `estimated_depletion_date` formateada. Mantén las
   clases de color por severidad que hoy aplica `StockCard.jsx:145-158`.

El aviso sale de `expiry_severity`, **no** de `stock_severity`: el punto de la
línea 1 ya lleva la severidad de stock y son dos señales distintas
(`stockSeverity.js:19-22` documenta por qué se desacoplaron).

## Step 2 — CSS y la trampa de la cascada

`StockRow.module.css` va a tener clases de tinte por severidad que también
existen en `cards.module.css`. Dos selectores de una sola clase sobre el mismo
elemento los decide el **orden del bundle**, no el del fichero — es el bug de
T039, que estuvo una serie entera sin detectar.

**Duplica el selector** (`.rowDanger.rowDanger`) en cualquier clase de
`StockRow.module.css` que compita con una de `cards.module.css`, para que
decida la especificidad y no la posición. El guard
`cssModuleReferences.test.js` detecta clases referenciadas que no existen,
pero **no** detecta esto.

La fila no debe pintar el borde izquierdo de color que llevaba la tarjeta: con
el punto basta y el borde a 44 px de alto se lee como ruido.

## Step 3 — Tests unitarios

`frontend/src/components/__tests__/StockRow.test.jsx`, contra props directas:

- Una línea cuando `daily_consumption_own` y `daily_consumption_shared` son 0.
- Dos líneas cuando hay ritmo, con el ritmo mensual correcto.
- El aviso de caducidad muestra `reached` cuando el producto tiene ambos.
- Sin aviso cuando `expiry_severity === 'none'`.
- `sin stock` en lugar de fecha cuando la cantidad disponible es 0.
- El botón −1 no se renderiza con cantidad 0.
- La insignia de compartido aparece con `data-variant` correcto en propietario
  y en receptor.
- El icono `≈` solo con `depletion_is_estimated`.

Recuerda que `renderWithProviders` siempre monta la región de toasts, así que
`expect(container).toBeEmptyDOMElement()` nunca pasa — usa
`screen.queryByTestId(...)`.

## Step 4 — i18n

Claves nuevas que necesite la línea 2 en **los tres** locales. Reutiliza las
existentes (`inventory.consumptionPerMonth`, `inventory.depletionUntil`,
`inventory.outOfStockFooter`) en lugar de crear duplicados.

## DoD — Definition of Done

1. `StockRow.jsx` y `StockRow.module.css` existen; `StockCard` sigue intacto y sigue siendo el que usa `InventoryPage` (esta tarea no cambia la página).
2. La línea 2 no se renderiza cuando el ritmo total es 0 (test unitario explícito).
3. Solo un aviso de caducidad por fila, con `reached` ganando a `soon` (test unitario explícito).
4. Ninguna clase de `StockRow.module.css` que compita con `cards.module.css` depende del orden del bundle: las competidoras llevan el selector duplicado.
5. Guard `cssModuleReferences.test.js` en verde.
6. `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage` con gates PASS.
7. `npm run lint -- --max-warnings 0` y `npm run format:check` limpios.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Componente creado, tarjeta intacta | `ls frontend/src/components/StockRow.* frontend/src/components/StockCard.* ; rg -n "StockCard\|StockRow" frontend/src/pages/InventoryPage.jsx` | `files.txt` | Ambos existen; la página sigue importando `StockCard` |
| 2 | Tests de la fila | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run StockRow 2>&1 \| tail -20` | `stockrow_tests.txt` | 0 failed |
| 3 | Selectores duplicados | `rg -n "Danger\|Warning\|Success" frontend/src/components/StockRow.module.css` | `css_specificity.txt` | Las clases competidoras aparecen duplicadas |
| 4 | Cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage 2>&1 \| tail -15` | `coverage.txt` | Gates PASS |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/StockRow.jsx` | CREATE |
| `frontend/src/components/StockRow.module.css` | CREATE |
| `frontend/src/components/__tests__/StockRow.test.jsx` | CREATE |
| `frontend/src/i18n/{en,es,gl}.json` | MODIFY (si hacen falta claves nuevas) |

## Execution evidence

**Date**: 2026-08-11

**Modified files**:
- `frontend/src/components/StockRow.jsx` — CREATE. One-line row + conditional second line.
- `frontend/src/components/StockRow.module.css` — CREATE. Doubled severity selectors.
- `frontend/src/components/__tests__/StockRow.test.jsx` — CREATE (36 tests).
- `frontend/src/utils/consumption.js` — CREATE. `toMonthly` extracted so the card and the
  row cannot drift on how a rate reads.
- `frontend/src/components/StockCard.jsx` — MODIFY, import only: the local `toMonthly` and
  `MONTHLY_FACTOR` now come from `utils/consumption`. Rendering unchanged; its 42 tests
  pass untouched.
- `frontend/src/i18n/{en,es,gl}.json` — MODIFY. `inventory.rowExpiryReached` and
  `inventory.rowExpiringSoon` added to all three (512 keys each).

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | `StockRow.*` created; `StockCard` intact and still the page's renderer | `evidence/T091/files.txt` | PASS |
| 2 | Line 2 absent when total rate is 0 (explicit test) | `evidence/T091/stockrow_tests.txt` | PASS |
| 3 | One expiry warning only, `reached` over `soon` (explicit tests) | `evidence/T091/stockrow_tests.txt` | PASS |
| 4 | Competing severity classes carry doubled selectors | `evidence/T091/css_specificity.txt` | PASS |
| 5 | `cssModuleReferences.test.js` green | `evidence/T091/coverage.txt` | PASS |
| 6 | Coverage gates 97.52 / 95.11 / 96.52 / 98.53 vs 95 / 93 / 95 / 95 | `evidence/T091/coverage.txt` | PASS |
| 7 | `lint --max-warnings 0`, `format:check`, i18n parity | `evidence/T091/lint_format_i18n.txt` | PASS |

Full suite: **1720 tests, 101 files, all passing**. `StockRow.jsx`, `StockCard.jsx` and
`consumption.js` all at 100% on the four metrics.

### Design decisions

- **The chevron "Open details" button stays.** The task treated it as redundant now that
  the whole row navigates. It is not: `e2e/tests/helpers/navigation.js:44` navigates with
  `getByRole('button', { name: 'Open details' })`, and that helper is shared across specs.
  Removing it would have broken them in T092 with no warning — the T049 shape. It is also
  the row's only keyboard-reachable route to the detail, since the row itself is a
  clickable `div` (the card's model, kept deliberately for parity).
- **`SyncStatusBadge` stays too**, though the task's line-1 table did not list it. It is
  the only signal that a stock has a queued offline mutation, no e2e spec forced the
  decision either way, and dropping it would have been an unflagged regression.
- **Row layout preserves two more e2e contracts** found while reading the specs: the −1
  button's `Consume 1 unit` label (`stock-expiry.spec.js:67`) and the fact that
  `readNumericValue` takes the **first** number in the row's text — so the name precedes
  the quantity and line 2's figures come after.
- **`toMonthly` extracted rather than copied.** The task allowed either but forbade two
  live definitions. Extraction touches `StockCard`'s imports, which is within "card
  intact" — its rendering and its tests are unchanged.
- **`stockQtyPulse` keyframes are duplicated** in `StockRow.module.css` for as long as
  both components exist; T092 deletes `StockCard.module.css`. CSS Modules scopes keyframe
  names, so the two do not collide.
- **No coloured left border on the row.** At 44 px a 3 px rail reads as noise rather than
  status, and the dot already carries the stock axis.
- **Severity tints are the row's own classes, not `cards.module.css`'s**, and their
  selectors are doubled (`.depletionDanger.depletionDanger`). Reusing the card's classes
  would have put two single-class selectors from different stylesheets on one element,
  which bundle order resolves — the T039 bug. Specificity survives a file move; position
  does not.
- **Tests assert CSS module classes literally**, which is safe here because
  `vitest.config.js` sets `classNameStrategy: 'non-scoped'`.
