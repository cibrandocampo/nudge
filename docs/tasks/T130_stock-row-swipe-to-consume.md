# T130 — Frontend: deslizar una fila del inventario para consumir una unidad

## Context

Plan: [docs/plans/consume-stock-rules-and-swipe.md](../plans/consume-stock-rules-and-swipe.md),
fase 2, sección «The gesture (inventory row)», **revisada por**
[docs/plans/inventory-rework.md](../plans/inventory-rework.md), sección «Swipe to
consume». Si difieren, manda este último.

Las rutinas se completan deslizando su tarjeta (`swipe-to-complete-routines.md`,
T099–T103). Las piezas existen:

- `frontend/src/hooks/useSwipeAction.js` —
  `useSwipeAction({ enabled, blocked, onCommit, onBlockedAttempt })`: bloqueo
  de eje, umbral, gesto rápido, supresión del clic, movimiento reducido;
- `frontend/src/components/RoutineCard.jsx` (+ su CSS module): la **capa de
  acción** detrás (verde; roja y rayada cuando el stock no cubre, con
  resistencia), la tarjeta delante desplazada en reposo (una franja de 4 px en
  táctil; la franja más un botón clicable con ratón — lo decide el CSS por tipo
  de puntero), acceso por teclado y lector de pantalla, `data-state` en la capa
  (`idle` / `armed` / `blocked`).

`frontend/src/components/StockRow.jsx`, desde T205, es un enlace entero al detalle
(`row-open-detail`) con un botón de consumir compacto como hermano (`row-consume`,
«Consume 1 unit»). Ese botón es el que sustituye el gesto.

Desde T129, `InventoryPage` consume con el flujo único (bloqueado / selector /
directo + «Deshacer»), y la cantidad parpadea (`flashing`, `stockQtyFlash`) tras
un consumo.

Decisiones confirmadas: deslizar a la derecha **consume una unidad**; el −1 de
la fila **se sustituye por el gesto**; el botón de la capa mantiene el nombre
accesible «Consume 1 unit»; la fila **no sale de la lista**: vuelve a su sitio y
la cantidad parpadea; la capa muestra el icono de consumo (caja + flecha) y
«−1»; propietario e invitados pueden deslizar.

Decisiones de la revisión: la fila avanza **como máximo 1/3** de su anchura, sobre
una capa **azul Nudge** (`--c-nav-active`, con icono y «−1» en amarillo); **sin
gesto rápido**: hay que llegar al tope; al llegar, vibración corta donde exista; al
soltar, vuelve y la cantidad baja con una animación. Cada producto sale una sola
vez en la lista (T204).

**Dependencies**: T129, T205.

## Objective

Al terminar, cada fila del inventario tiene una capa de acción de consumo
detrás y se consume deslizándola a la derecha hasta el tope de 1/3; con nada consumible la capa está
bloqueada (roja, rayada, con resistencia y sin petición); con ratón se ve un
botón en reposo; el teclado y el lector de pantalla llegan al botón «Consume 1
unit»; y el −1 de la fila desaparece.

## Step 0 — Opciones nuevas en `useSwipeAction`

Dos opciones, con valores por defecto que **no cambian las rutinas**:

- `maxRatio` (por defecto sin tope): recorrido máximo; pasado el tope, resistencia
  elástica. El gesto se arma al llegar a él;
- `allowFlick` (por defecto `true`): con `false`, soltar rápido antes del tope no
  consume.

Con `maxRatio`, la vibración (`navigator.vibrate?.(10)`) se dispara **una vez** al
armarse y nunca con `prefers-reduced-motion`. Tests del hook para ambas opciones y
para comprobar que las rutinas siguen igual.

**Gesto «atrás» de Android:** desliza desde el borde izquierdo. Pruébalo en el
teléfono real o anótalo en `PHONE_QA_PENDING.md`. Si interfiere, ignora los gestos
que empiecen en los primeros 24 px.

## Step 1 — Capa y gesto en `StockRow`

- Dos capas, como `RoutineCard`: la capa de acción detrás (con el botón
  «Consume 1 unit», el icono `package` + `arrow-down` que ya usa el −1, y «−1») y
  la fila delante, desplazada en reposo.
- `useSwipeAction({ enabled, blocked, onCommit, maxRatio: 1 / 3, allowFlick: false })`:
  - `blocked` cuando no hay nada consumible (`quantity_available === 0`);
  - `onCommit` llama a `onConsume(stock)` (el flujo de T129) y la fila **vuelve
    a reposo** (no hay animación de salida ni colapso, a diferencia de la
    rutina);
  - `enabled` falso mientras ese stock está consumiendo (`consuming`).
- El clic en la fila sigue abriendo el detalle; un deslizamiento no debe
  disparar ese clic (el hook ya suprime el clic tras un arrastre).
- Reutiliza los estilos y comentarios de `RoutineCard` en lo posible. Si al
  hacerlo aparece una pieza idéntica en las dos (la capa, sus estados), extráela
  a un componente o CSS compartido; si no, no fuerces la abstracción.
- Actualiza el comentario de `StockRow` (contratos E2E: «Consume 1 unit» vive
  ahora en la capa).

## Step 2 — Fuera el −1 de la fila

Quita el botón compacto de la fila (`row-consume` pasa a la capa). «Consume 1 unit» existe **una sola vez** por fila,
en la capa (en táctil queda detrás; se alcanza por teclado con `focus()` +
Enter, como el check de las rutinas — memoria del proyecto sobre
`e2e/screenshots.js`).

## Step 3 — `InventoryPage`

Pasa a `StockRow` lo que necesite el gesto (`consuming`, `flashing`,
`onConsume`). Comprueba que el desplazamiento vertical de la lista y el
horizontal de los chips de filtro siguen funcionando (el bloqueo de eje del
hook).

## Step 4 — Tests

`frontend/src/components/__tests__/StockRow.test.jsx` (y `InventoryPage` si
hace falta), siguiendo los tests de `RoutineCard`:

- deslizar más allá del umbral llama a `onConsume` una vez y la fila vuelve a
  reposo;
- deslizar menos del tope no consume, tampoco con un gesto rápido;
- la fila no pasa de 1/3 de su anchura;
- bloqueado (nada consumible): no consume y la capa tiene `data-state="blocked"`;
- el clic en la fila abre el detalle y no consume; un arrastre no abre el
  detalle;
- el botón de la capa «Consume 1 unit» consume (ratón y teclado);
- no hay ningún otro botón «Consume 1 unit» en la fila;
- movimiento reducido: sin animación, el consumo funciona.

## DoD — Definition of Done

1. Tests afectados en verde:
   `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/StockRow.test.jsx src/pages/__tests__/InventoryPage.test.jsx src/hooks/__tests__/useSwipeAction.test.jsx`
2. `StockRow.jsx` sin líneas descubiertas.
3. Suite completa con cobertura y umbrales en verde
   (`--coverage.reportsDirectory=/tmp/coverage-t130`).
4. Lint y formato limpios (el guard de referencias de CSS Modules en verde).
5. Comprobación en un navegador táctil emulado (dev, 375 px, `hasTouch` +
   `isMobile`, con el script CDP de gestos de la memoria del proyecto): deslizar
   una fila consume una unidad y aparece el toast con «Deshacer»; una fila sin
   stock consumible se resiste y no consume; la lista sigue desplazándose en
   vertical y los chips en horizontal. Capturas (reposo, arrastrando, bloqueada)
   en la evidencia.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests afectados | Comando del DoD 1 `2>&1` | `evidence/T130/unit.txt` | 0 failed |
| 2 | Cobertura de `StockRow.jsx` | `npx vitest run src/components/__tests__/StockRow.test.jsx --coverage --coverage.reportsDirectory=/tmp/coverage-t130-files --coverage.include=src/components/StockRow.jsx` (en el contenedor `frontend`) | `evidence/T130/coverage_files.txt` | `Uncovered Line #s` vacío |
| 3 | Suite + cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t130 2>&1` | `evidence/T130/coverage.txt` | umbrales superados |
| 4 | Lint + formato | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend sh -c "npm run lint && npm run format:check" 2>&1` | `evidence/T130/lint.txt` | exit 0 |
| 5 | Gesto en táctil | Script CDP ad hoc (memoria: «Android touch QA») | `evidence/T130/visual/*.png` | lo descrito en el DoD 5 |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/StockRow.jsx` | MODIFY |
| `frontend/src/components/StockRow.module.css` | MODIFY |
| `frontend/src/pages/InventoryPage.jsx` | MODIFY |
| Componente/CSS compartido con `RoutineCard` | CREATE (solo si sale una pieza idéntica) |
| `frontend/src/components/__tests__/StockRow.test.jsx` | MODIFY / CREATE |
| `frontend/src/pages/__tests__/InventoryPage.test.jsx` | MODIFY |

## Execution evidence

**Date**: 2026-11-22
**Modified files**:
- `frontend/src/hooks/useSwipeAction.js` — `maxRatio` and `allowFlick`, routines unchanged
- `frontend/src/components/StockRow.jsx` + CSS — consume layer behind the row, capped swipe
- `frontend/src/pages/InventoryPage.jsx` + CSS, `utils/inventoryPrefs.js`, i18n — one-time swipe hint on touch
- Unit tests; `e2e/tests/helpers/stocks.js`, `stock-expiry.spec.js`, `routine-completion.spec.js`

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Affected tests | `evidence/T130/unit.txt` | PASS |
| 2 | Unit suite (2317), `StockRow.jsx` 100 % | `evidence/T130/coverage.txt` | PASS |
| 3 | ESLint, Prettier, i18n parity | `evidence/T130/lint.txt` | PASS |
| 4 | Touch (CDP, 375 px): short swipe nothing, stop consumes, Undo restores, blocked resists, both scrolls work | `evidence/T130/touch.txt`, `visual/*.png` | PASS |
| 5 | Full E2E: 294/295; the failure was test drift (the helper read the layer's «−1» as the quantity), fixed, spec ×3 | `evidence/T130/e2e.txt`, `routine_completion_x3.txt` | PASS |

### Design decisions

- The first-use hint was in the plan and not in this task. It lives here because the gesture replaces the only visible control on touch.
- `:hover` on the row is limited to real pointers: on touch it stuck to the last row tapped.
