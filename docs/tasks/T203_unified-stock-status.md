# T203 — Frontend: un único semáforo para cada producto

## Context

Plan: [docs/plans/inventory-rework.md](../plans/inventory-rework.md), sección
«One status».

El punto de la fila solo mira `stock_severity` (`borderTokensFromStock`), pero
los avisos de la misma fila salen de `stockRowReasons`, que también mira caducidad
y datos regulatorios. Resultado real con la semilla:

- «Fast-acting insulin»: punto **verde** con «problema de suministro» en rojo;
- «Glucose monitor sensors»: punto **verde** con «1 caducada» en rojo.

En medicación, un verde falso es el peor defecto de la pantalla.

Hay además tres definiciones parecidas en `utils/stockAlerts.js` que pueden
divergir: `needsAttention`, `stockRowReasons` y `worstSeverity`. Por ejemplo,
`stockRowReasons` cuenta `quantity_expired > 0`, y las otras dos no.

Esta tarea revierte a propósito la decisión de T165 («la caducidad no forma parte
de la señal del stock») **para la lista y la cabecera del producto**. Las filas de
lote mantienen su tinte por lote.

**Dependencies**: None.

## Objective

Al terminar, una sola función decide el estado de un producto, y el punto, los
avisos, el filtro Atención y la cabecera del detalle no pueden contradecirse.

## Step 1 — La función

`stockStatus(stock)` en `utils/stockAlerts.js` → `'danger' | 'warning' | 'ok'`:

- `danger`: `stock_severity === 'critical'`, `expiry_severity === 'reached'`,
  `quantity_expired > 0`, o una etiqueta regulatoria de tono `danger`;
- `warning`: `stock_severity === 'low'`, `expiry_severity === 'soon'`, o una
  etiqueta regulatoria de tono `warning`;
- `ok`: el resto.

Un `stock_severity` **desconocido o ausente** (caché antigua) es `danger`, como ya
hace `borderTokensFromStock`.

## Step 2 — Todo sale de ahí

- `needsAttention(stock)` = `stockStatus(stock) !== 'ok'`;
- `worstSeverity(stocks)` se calcula con `stockStatus`, y sigue devolviendo
  `'danger' | 'warning' | null`;
- `borderTokensFromStock` usa `stockStatus` (punto y borde de la cabecera);
- `stockRowReasons` no cambia sus textos.

Invariante, con test sobre todas las combinaciones: **si el estado no es `ok`, hay
un motivo visible**, que puede ser un aviso, la cantidad 0 en rojo o una fecha de
agotamiento teñida. Si alguna combinación no tiene ninguno, se añade el aviso que
falte.

`iconClassForStock` y los usos fuera de inventario y detalle se revisan: si pintan
un estado de producto, usan `stockStatus`; si son de rutina, no cambian.

## Step 3 — Tests

- tabla de `stockStatus` con cada eje y el peor de varios;
- cada ejemplo real de arriba deja de ser verde;
- `needsAttention`, `worstSeverity` y el punto coinciden para la misma tabla;
- el invariante anterior;
- se actualizan las expectativas de contadores de Atención, solo si cambian por
  `quantity_expired`, explicándolo en la evidencia.

## DoD — Definition of Done

1. Suite unitaria con cobertura en verde; `stockAlerts.js` y `stockSeverity.js` sin líneas descubiertas.
2. ESLint y Prettier limpios.
3. Captura del inventario con la semilla, a 412 px en claro y oscuro: ningún producto con aviso rojo tiene punto verde.
4. Spec a11y y suite E2E completa en verde, una pasada sin `--retries`.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Unitarios | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t203 2>&1` | `evidence/T203/coverage.txt` | umbrales superados |
| 2 | Lint + formato | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend sh -c "npm run lint && npm run format:check" 2>&1` | `evidence/T203/lint.txt` | exit 0 |
| 3 | Capturas | Script ad hoc de Playwright | `evidence/T203/visual/*.png` | lo descrito en el DoD 3 |
| 4 | E2E + a11y | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0 2>&1` | `evidence/T203/e2e.txt` | 0 failed |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/utils/stockAlerts.js` | MODIFY |
| `frontend/src/utils/stockSeverity.js` | MODIFY |
| `frontend/src/utils/__tests__/stockAlerts*.test.js`, `stockSeverity*.test.js` | MODIFY |
| Specs E2E con contadores de Atención | MODIFY (si el diagnóstico lo justifica) |

## Execution evidence

**Date**: 2026-11-22
**Modified files**:
- `frontend/src/utils/stockAlerts.js` — `stockStatus`; `needsAttention` and `worstSeverity` derive from it
- `frontend/src/utils/stockSeverity.js` — dot and border from `stockStatus`
- `frontend/src/utils/__tests__/stockAlerts.test.js`, `stockSeverity.test.js`

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Unit suite (2304), both utils 100 % | `evidence/T203/coverage.txt` | PASS |
| 2 | ESLint, Prettier | `evidence/T203/lint.txt` | PASS |
| 3 | Seed at 412 px, light and dark: 0 green dots with a reason | `evidence/T203/dots.txt`, `visual/*.png` | PASS |
| 4 | Full E2E + a11y: 295 passed | `evidence/T203/e2e.txt`, `reloads.txt` | PASS |

### Design decisions

- `iconClassForStock` stays stock-only: it tints the stock line of a routine card, whose question is "is there enough to take it", not the product's overall state.
- An exhaustive matrix test guards both directions: no reason on a green row, and no flagged row without a visible reason.
