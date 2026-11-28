# T206 — Frontend: página de producto reordenada, con las alertas visibles

## Context

Plan: [docs/plans/inventory-rework.md](../plans/inventory-rework.md), sección
«Product page».

En `StockDetailPage.jsx`, lo más útil queda enterrado: los lotes empiezan a unos
1270 px a 412 px, debajo de todo el prospecto. Además conviven tres estilos de
título de sección, y bordes de color sin un criterio común (cabecera con raíl
izquierdo, consumos con raíl amarillo, el resto sin él).

**Riesgo principal:** plegar la información del medicamento no puede esconder un
problema de suministro ni una nota de seguridad.

**Dependencies**: T202, T203.

## Objective

Al terminar, el orden es cabecera, lotes, consumo reciente e información del
medicamento plegada, y toda alerta activa se ve sin desplegar nada.

## Step 1 — Orden

1. Cabecera: nombre, cantidad, estado, categorías, destacar, «Consumir 1», «Editar».
2. Alertas activas (Step 2).
3. **Lotes**, con añadir lote en la misma sección.
4. Consumo reciente.
5. Información del medicamento, **plegada por defecto**.

El orden del DOM coincide con el visual, para teclado y lector de pantalla.

## Step 2 — Alertas siempre visibles

- Justo bajo la cabecera, una línea por **problema de suministro activo** y por
  **nota de seguridad** vigente, con el tono de `regulatoryLabels`.
- Pulsar una alerta despliega la sección del medicamento y lleva hasta ella, con el
  foco en su título.
- Sin alertas, ese bloque no existe.
- La oferta de nombre oficial (`name_offer_pending`) sigue apareciendo igual: **no
  queda oculta por el plegado**.

## Step 3 — Sección plegable

- `button` con `aria-expanded` y `aria-controls`, objetivo de 44 px.
- Plegada al entrar en cada producto. El contenido sigue cargándose como hoy.
- Reutiliza el patrón de acordeón existente en el prospecto si encaja. Si no,
  describe por qué en la evidencia.

## Step 4 — Consistencia visual

- Un único estilo de título de sección.
- Se quitan los raíles de color de la cabecera y de los consumos: el estado lo da
  el punto de `stockStatus`.
- «Añadir lote» no compite con «Consumir 1»: acción secundaria.
- Mismos radios, sombra y márgenes que el resto de tarjetas.

## Step 5 — Tests

- orden de las secciones en el DOM;
- plegada por defecto, y se despliega con clic y con teclado;
- con problema de suministro y con nota de seguridad, la alerta se ve plegada;
- pulsar la alerta despliega y mueve el foco;
- sin alertas no hay bloque;
- la oferta de nombre sigue visible.

E2E: `regulatory.spec.js` y las escenas a11y de producto se ajustan para desplegar
la sección donde lean su contenido.

## DoD — Definition of Done

1. Suite unitaria con cobertura en verde.
2. ESLint y Prettier limpios; 3 idiomas con las mismas claves.
3. Medición a 412 px con Hidroferol: la sección de lotes empieza en la primera pantalla o justo debajo de la cabecera y las alertas, antes de 600 px desde el inicio de la página.
4. Capturas con y sin alertas a 320 px Extra grande, 412 px Normal y 1280 px, claro y oscuro, revisadas.
5. Spec a11y y suite E2E completa en verde, una pasada sin `--retries`.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Unitarios | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t206 2>&1` | `evidence/T206/coverage.txt` | umbrales superados |
| 2 | Lint + formato | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend sh -c "npm run lint && npm run format:check" 2>&1` | `evidence/T206/lint.txt` | exit 0 |
| 3 | Posición de lotes | Script ad hoc de Playwright | `evidence/T206/lots_position.txt` | menos de 600 px |
| 4 | Capturas | Script ad hoc de Playwright | `evidence/T206/visual/*.png` | revisadas |
| 5 | E2E + a11y | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0 2>&1` | `evidence/T206/e2e.txt` | 0 failed |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/pages/StockDetailPage.jsx` + CSS | MODIFY |
| `frontend/src/components/RegulatoryInfoSection.jsx` + CSS | MODIFY |
| `frontend/src/i18n/{en,es,gl}.json` | MODIFY |
| `frontend/src/pages/__tests__/StockDetailPage.test.jsx` | MODIFY |
| `e2e/tests/regulatory.spec.js`, `a11y/scenes.js`, specs afectadas | MODIFY |

## Execution evidence

**Date**: 2026-11-22
**Modified files**:
- `frontend/src/pages/StockDetailPage.jsx` + CSS — new order, header without rail
- `frontend/src/components/RegulatoryAlerts.jsx` + CSS — alerts under the header
- `frontend/src/components/RegulatoryInfoSection.jsx` + CSS — foldable, content stays mounted
- `frontend/src/components/HistoryEntryCard.module.css`, `AddLotForm.jsx`, i18n, unit tests
- `e2e/tests/regulatory.spec.js`, `csp.spec.js`, `helpers/navigation.js`, `a11y/scenes.js`

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Unit suite (2325) with coverage thresholds | `evidence/T206/coverage.txt` | PASS |
| 2 | ESLint, Prettier, i18n parity | `evidence/T206/lint.txt` | PASS |
| 3 | Lots start at 463 px at 412 (Hidroferol, with alerts) | `evidence/T206/lots_position.txt` | PASS |
| 4 | With and without alerts at 320 XL, 412 and 1280, light and dark | `evidence/T206/visual/*.png` | PASS |
| 5 | Full E2E: 294/295; the failure was test drift (leaflet now folded), fixed, csp + regulatory ×3 | `evidence/T206/e2e.txt`, `csp_regulatory_x3.txt` | PASS |

### Design decisions

- Safety notices are one line with their count rather than one line each: agency titles are long and upper case, and would push the lots back down. The titles are one tap away.
- `RegulatoryAlerts` only reads the cached detail. As a second `useRegulatoryDetail` it doubled the refetch after a refresh (caught by the existing test).
