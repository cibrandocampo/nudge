# T205 — Frontend: fila de inventario limpia y alineada

## Context

Plan: [docs/plans/inventory-rework.md](../plans/inventory-rework.md), sección
«Row».

Con la lista de T204, la fila sigue con los problemas de la revisión en el móvil:

- el botón de consumir y el chevron ocupan cerca de un tercio de la anchura;
- la fecha de agotamiento cuelga bajo el botón, sin columna propia;
- «1.2/mes» no se entiende sin contexto;
- a 320 px con «Extra grande» la cantidad baja a su propia línea y cada producto
  ocupa casi el doble.

**El botón de consumir no se quita aquí.** Esta tarea lo deja compacto para que el
consumo siga funcionando y los E2E en verde. Lo sustituye el gesto en T130, en la
misma PR.

**Dependencies**: T203, T204.

## Objective

Al terminar, cada fila es un enlace entero al detalle, con dos líneas alineadas en
columnas, sin chevron, legible de 320 px con «Extra grande» a escritorio.

## Step 1 — Estructura

```
● Hidroferol drops                 55 ud.
  1,2 al mes · caduca pronto   hasta 9 feb 2031
```

- **Línea 1:** punto (`stockStatus`), nombre, icono de compartido, estado de
  sincronización y cantidad a la derecha.
- **Línea 2:** ritmo y motivos a la izquierda; fecha a la derecha, alineada con la
  cantidad. Sin datos, la línea no existe.
- El separador entre ritmo y motivos es «·», no depende de `gap`.
- El ritmo se escribe con palabras: «1,2 al mes» / «1.2 a month» / «1,2 ao mes».
  El número usa el formato del idioma.

## Step 2 — Enlace

- La fila pasa a ser un `Link` a `/inventory/:id`, que cubre toda la fila y funciona
  con teclado.
- Nombre accesible: producto, cantidad y estado.
- `data-testid="row-open-detail"` pasa a ese enlace y `product-card` se mantiene en
  la fila: los helpers de E2E siguen funcionando.
- Se elimina el chevron.
- El botón de consumir queda **fuera del enlace**, como hermano: no se anidan
  controles interactivos. Conserva `row-consume` y su nombre accesible, objetivo de
  44 px y estilo discreto (contorno, sin relleno).

## Step 3 — Alineación

- Un mismo margen interior izquierdo y derecho para toda la lista, en un token del
  módulo.
- Cantidades con `font-variant-numeric: tabular-nums`.
- Filas con dos líneas de altura estable. Radio y sombra de la tarjeta iguales a los
  demás contenedores de la app.
- Nombres largos: dos líneas como máximo, según T156.

## Step 4 — Texto grande

A 320 px con «Extra grande» cantidad y nombre no se solapan. Si no caben, el nombre
se parte; la cantidad nunca. Se mantiene la `@container` solo si sigue siendo
necesaria.

## Step 5 — Tests

- la fila enlaza al detalle y no hay botón de chevron;
- pulsar consumir no navega;
- nombre accesible con cantidad y estado;
- línea 2 presente solo con datos;
- ritmo traducido en los 3 idiomas.

## DoD — Definition of Done

1. Suite unitaria con cobertura en verde; `StockRow.jsx` sin líneas descubiertas.
2. ESLint y Prettier limpios; 3 idiomas con las mismas claves.
3. Capturas de la lista a 320 px Extra grande, 412 px Normal y 1280 px, claro y oscuro, revisadas: sin solapes ni recortes y columnas alineadas.
4. Medición en navegador: en todas las filas de la semilla, el borde derecho de cantidad y fecha coincide (±1 px) y ningún texto se sale de la fila.
5. Spec a11y y suite E2E completa en verde, una pasada sin `--retries`.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Unitarios | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t205 2>&1` | `evidence/T205/coverage.txt` | umbrales superados |
| 2 | Lint + formato | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend sh -c "npm run lint && npm run format:check" 2>&1` | `evidence/T205/lint.txt` | exit 0 |
| 3 | Capturas | Script ad hoc de Playwright | `evidence/T205/visual/*.png` | revisadas |
| 4 | Alineación | Script ad hoc de Playwright | `evidence/T205/alignment.txt` | lo descrito en el DoD 4 |
| 5 | E2E + a11y | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0 2>&1` | `evidence/T205/e2e.txt` | 0 failed |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/StockRow.jsx` | MODIFY |
| `frontend/src/components/StockRow.module.css` | MODIFY |
| `frontend/src/pages/InventoryPage.module.css` | MODIFY |
| `frontend/src/i18n/{en,es,gl}.json` | MODIFY |
| `frontend/src/components/__tests__/StockRow.test.jsx` | MODIFY |
| `e2e/tests/helpers/`, specs afectadas | MODIFY (si el diagnóstico lo justifica) |

## Execution evidence

**Date**: 2026-11-22
**Modified files**:
- `frontend/src/components/StockRow.jsx` + CSS — the row is one link, two lines in columns, no chevron, consume button beside it
- `frontend/src/i18n/{en,es,gl}.json` — rate in words, status names
- `frontend/src/components/__tests__/StockRow.test.jsx`, `pages/__tests__/InventoryPage.test.jsx`

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Unit suite (2295), `StockRow.jsx` 100 % | `evidence/T205/coverage.txt` | PASS |
| 2 | ESLint, Prettier, i18n parity | `evidence/T205/lint.txt` | PASS |
| 3 | List at 320 XL, 412 and 1280, light and dark | `evidence/T205/visual/*.png` | PASS |
| 4 | Quantity and date share a right edge, no text leaves a row, no overlap | `evidence/T205/alignment.txt` | PASS |
| 5 | Full E2E + a11y: 295 passed | `evidence/T205/e2e.txt`, `reloads.txt` | PASS |

### Design decisions

- The dot has `role="img"` with the status name, so the link's accessible name says product, quantity and status without a custom `aria-label` that could drift from the visible text.
- The compact consume button stays until T130, in the same PR, so the row is never left without a way to consume.
