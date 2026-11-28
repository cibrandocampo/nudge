# T131 — Fase 2 de punta a punta: E2E del gesto y del «Deshacer», y capturas

## Context

Plan: [docs/plans/consume-stock-rules-and-swipe.md](../plans/consume-stock-rules-and-swipe.md),
fase 2, «Implementation order» paso 7, y
[docs/plans/inventory-rework.md](../plans/inventory-rework.md), paso 9: esta tarea
cierra toda la serie del inventario.

T128–T130 añadieron el deshacer de un consumo de stock, el flujo único (bloqueado
/ selector / directo + «Deshacer») en el inventario y en la página de producto,
y el gesto en la fila del inventario, que sustituye al −1. Lo que hay que
proteger de punta a punta:

- los **contratos de la fila** (memoria: «E2E contracts and flakiness»): se
  navega por «Open details» y se consume por el botón «Consume 1 unit», que
  ahora vive en la capa de acción; cada producto sale una sola vez (T204);
- `helpers/stocks.js` (consumo desde la fila) y las specs que consumen
  (`stock-expiry.spec.js`, `offline-mutations.spec.js`, …);
- `e2e/screenshots.js`, cuyos contextos son táctiles (`hasTouch` + `isMobile`):
  un botón detrás de la franja se alcanza con `focus()` + Enter, como el check
  de las rutinas; la captura del inventario cambia (sin −1, con la capa);
- la página de producto ya no bloquea el consumo sin conexión (T129).

Recordatorios: suite completa sin `BASE_URL`; `frontend-preview` reiniciado
tras cualquier build en el contenedor de dev; `changed, reloading` antes y
después; nada de `test.skip` ni aserciones más laxas.

**Dependencies**: T127, T130, T206.

## Objective

Al terminar hay una spec que cubre el gesto y el «Deshacer» de punta a punta,
las specs y helpers existentes pasan con la nueva fila, las capturas están
regeneradas y revisadas, y la suite completa pasa tres veces seguidas sin
reintentos.

## Step 1 — `e2e/tests/swipe-to-consume.spec.js`

Un concepto por test (con `resetSeed` cuando modifiquen la semilla, y contexto
táctil para el gesto):

1. **Deslizar consume** una unidad de un stock con un solo lote: la cantidad
   baja en 1 y aparece el toast con «Deshacer».
2. **Deshacer** devuelve la unidad (la cantidad vuelve y, en la página de
   producto, el lote recupera su cantidad).
3. **Con varios lotes**, deslizar abre el selector; confirmarlo consume y
   muestra «Deshacer».
4. **Bloqueado**: un stock sin unidades consumibles (solo caducadas) se resiste
   y no hace ninguna petición de consumo.
5. **Página de producto**: el botón «Consume 1 unit» de la cabecera sigue la
   misma regla (directo + «Deshacer»).
6. **Sin conexión**: el gesto encola el consumo y el toast no ofrece «Deshacer».
7. **Tope**: la fila no pasa de 1/3, y un gesto rápido corto no consume.

## Step 2 — Helpers y specs existentes

- `helpers/stocks.js`: el consumo desde la fila pulsa el botón «Consume 1 unit»
  de la capa (con ratón está visible; en táctil, `focus()` + Enter). Si el
  stock tiene un solo lote ya no aparece el selector: ajusta el helper a la
  regla nueva.
- Ejecuta las specs que consumen y diagnostica cada fallo: solo se ajustan si
  dependían del −1 de la fila o del selector siempre abierto, y cada ajuste se
  explica en la evidencia.

## Step 2b — Barrido a 320 px de inventario y producto

Cubre la parte de T158 de estas dos pantallas: todas sus escenas a 320 px con
«Extra grande», claro y oscuro, con hoja de contacto; hallazgos y correcciones en
`evidence/T131/findings.md`. También añade a `docs/tasks/PHONE_QA_PENDING.md` el
recorrido en el móvil real: filtros, gesto (y su convivencia con «atrás» de
Android), Deshacer, varias categorías y detalle.

## Step 3 — Capturas

`make screenshots`; compara cada fichero reescrito con `HEAD` píxel a píxel
(como en la evidencia de T120); conserva los cambios reales (el inventario, y
cualquier otra que muestre filas de stock) y restaura los que solo cambian por
fechas relativas. Documenta cada fichero en `screenshots.md`.

## Step 4 — Suite completa ×3

Pila con `--profile preview` (reiniciada tras cualquier build), semilla recién
aplicada, sin nadie editando `backend/`. Suite completa **sin `BASE_URL`**,
tres veces seguidas, `--retries=0`.

## DoD — Definition of Done

1. `swipe-to-consume.spec.js` existe con los siete casos y pasa tres veces
   seguidas en `chromium-dev`, `--retries=0`.
2. Suite E2E completa (dev + preview) en verde tres veces seguidas, sin
   recargas del backend durante las ejecuciones.
3. Capturas regeneradas y cada cambio explicado.
4. Ningún `test.skip`, `test.fixme` ni `.only` nuevo:
   `git diff -U0 e2e/ | grep -E "^\+.*(test\.skip|test\.fixme|\.only\()"` vacío.
5. `git status e2e/ docs/screenshots/` solo con los cambios intencionados.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Spec nueva ×3 | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:15173 -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test swipe-to-consume.spec --project=chromium-dev --retries=0 2>&1` (×3) | `evidence/T131/spec_run{1,2,3}.txt` | 0 failed |
| 2 | Suite ×3 | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0 2>&1` (×3) | `evidence/T131/e2e_run{1,2,3}.txt` | 0 failed, los dos proyectos |
| 3 | Sin recargas | `grep -c "changed, reloading"` en los logs del backend antes y después | `evidence/T131/backend_reloads.txt` | el mismo número |
| 4 | Capturas | `make screenshots` + diff por píxeles con `HEAD` | `evidence/T131/screenshots.md` | cada cambio explicado |
| 4b | Barrido 320 px | Script de `evidence/T158/` o equivalente | `evidence/T131/findings.md`, `evidence/T131/sheets/*.png` | sin solapes pendientes |
| 5 | Sin skips y árbol limpio | grep del DoD 4 y `git status --short e2e/ docs/screenshots/` | `evidence/T131/no_skips_git.txt` | vacío / solo lo intencionado |

## Files to create/modify

| File | Action |
|------|--------|
| `e2e/tests/swipe-to-consume.spec.js` | CREATE |
| `e2e/tests/helpers/stocks.js` | MODIFY |
| `e2e/screenshots.js` | MODIFY (si la escena del inventario lo necesita) |
| `docs/screenshots/*` | MODIFY (solo si cambian legítimamente) |
| `e2e/tests/*.spec.js` | MODIFY (solo si el diagnóstico lo justifica) |

## Execution evidence

**Date**: 2026-11-22
**Modified files**:
- `e2e/tests/swipe-to-consume.spec.js` — seven cases with real touch events
- `frontend/src/components/HistoryEntryCard.module.css`, `LotRow.module.css`, `RegulatoryInfoSection.module.css` — 320 px fixes
- `frontend/src/pages/StockDetailPage.jsx` — an alert scrolls to the section it unfolds
- `docs/screenshots/*` — regenerated: phase 2 and this series changed every screen with the bottom bar or a notice

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Swipe spec ×3 | `evidence/T131/spec_run{1,2,3}.txt` | PASS |
| 2 | Full E2E ×3, then once more after the last fix: 302 passed each, no retries | `evidence/T131/e2e_run{1,2,3}.txt`, `e2e_final.txt` | PASS |
| 3 | No backend reloads | `evidence/T131/backend_reloads.txt` | PASS |
| 4 | Sweep at 320 XL, 22 screens × 2 themes | `evidence/T131/findings.md`, `sheets/` | PASS |
| 5 | Unit 2325, backend 1196, lint, no migrations | `evidence/T131/unit.txt`, `backend.txt` | PASS |
| 6 | Real phone, installed app: filters, search, swipe, Undo, picker, blocked, detail, alerts | `evidence/T131/phone_run.txt` | PASS |

### Design decisions

- Found on the real phone: an alert unfolded the section but could not scroll to it, because the page was still short. The state now flushes first.
- Known gap, out of scope: if the server loses a push subscription (a reseed does), the browser keeps its own and Settings still says «Active».
