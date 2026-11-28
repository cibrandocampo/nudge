# T123 — E2E y capturas de la nueva entrada de lotes

## Context

Plan: [docs/plans/add-lot-entry-mode.md](../plans/add-lot-entry-mode.md),
sección «Implementation order», pasos 6 y 7.

T122 cambió la entrada del formulario de lotes:

| Antes | Ahora |
|-------|-------|
| `add-lot-toggle` abre el formulario | `add-lot-manual` abre el formulario vacío; `add-lot-scan` abre la cámara |
| `scan-lot` (dentro del formulario) abre la cámara | No existe: la cámara se abre con `add-lot-scan` |
| Botón de enviar «Add batch» | «Save» |
| `add-and-another` | No existe |

La CI ejecuta la E2E completa en cada PR, así que todo lo que conduzca este
formulario tiene que actualizarse antes de publicar la serie. Lugares que lo
usan (el plan solo citaba los dos primeros):

- `e2e/tests/helpers/stocks.js` — `addLot()`: el único helper que rellena el
  formulario; lo usan varias specs;
- `e2e/tests/inventory.spec.js` — líneas ~38 y ~79–81 (toggle y «Add batch»);
- `e2e/tests/csp.spec.js` — «the scanner decoder compiles under the CSP»:
  `add-lot-toggle` + `scan-lot` para abrir el escáner;
- `e2e/tests/regulatory.spec.js` — usa `add-lot-toggle` como señal de que la
  página de un producto ha cargado;
- `e2e/screenshots.js` — la escena `scan-lot.png` (una de las capturas del
  README) abre el escáner con `add-lot-toggle` + `scan-lot`.

`e2e/tests/stockform-buttons-visual.spec.js` también dice «Add batch», pero es
el botón de `StockFormPage`, fuera de alcance: **no se toca**.

Recordatorios de la memoria del proyecto:
- Para la suite completa (dev + preview) **no** pases `BASE_URL`.
- Un `npm run build` en el contenedor `frontend` de dev sobrescribe el bundle
  de preview (comparten `frontend/dist`): reinicia `frontend-preview` antes de
  la suite completa.
- Comprueba `changed, reloading` en los logs del backend antes y después.
- Disciplina de tests: diagnostica la causa raíz; nada de `test.skip` ni
  aserciones más laxas.

**Dependencies**: T122.

## Objective

Al terminar, la E2E completa (los dos proyectos) pasa tres veces seguidas sin
reintentos con la nueva entrada, el helper `addLot` usa «Manual» y «Save», la
spec de la CSP abre el escáner con «Automático», y las capturas de
`docs/screenshots/` están regeneradas y revisadas: `scan-lot.png` se toma desde
el nuevo botón, y el resto solo cambia si la tarjeta de lotes sale en ella.

## Step 1 — Helper y specs

- `helpers/stocks.js` → `addLot()`: pulsa `add-lot-manual` y envía con el botón
  «Save». Actualiza los comentarios que hablan del toggle y de «Add batch».
- `inventory.spec.js`: los mismos cambios en sus localizadores.
- `csp.spec.js`: el escáner se abre con `add-lot-scan` (sin pasar por el
  formulario). El resto del test —esperar el `.wasm`, compilarlo, ninguna
  violación— no cambia.
- `regulatory.spec.js`: la espera de la página pasa a `add-lot-manual`.
- Si alguna spec más falla, diagnostica antes de tocarla: solo se ajusta si
  dependía legítimamente de lo que cambió.
- Si dos o más specs repiten «abrir la entrada manual», ya está en `addLot`;
  no añadas helpers nuevos sin un segundo uso real.

## Step 2 — `screenshots.js`

La escena del escáner abre la cámara pulsando `add-lot-scan` directamente.
Mantén intactas sus comprobaciones (visor visible, ningún panel de error,
fotograma reproduciéndose, re-comprobación justo antes del disparo) y actualiza
el comentario que describe cómo se llega al escáner.

## Step 3 — Suite completa ×3

Pila con `--profile preview` (reiniciada tras cualquier build), semilla recién
aplicada, sin nadie editando `backend/`. Ejecuta la suite completa **sin
`BASE_URL`**, tres veces seguidas con `--retries=0`.

## Step 4 — Capturas

Ejecuta `make screenshots`, compara cada fichero reescrito con `HEAD` píxel a
píxel (por ejemplo con Pillow en un contenedor `python:3.13-slim`, como en la
evidencia de T120) y mira cada zona cambiada:

- conserva los cambios reales: `scan-lot.png` (si cambia lo que hay detrás del
  modal) y cualquier captura que muestre la sección de añadir lote
  (`stock-detail.png`);
- restaura con `git checkout` los que solo cambian por fechas relativas de la
  semilla.

Documenta cada fichero en `screenshots.md`.

## DoD — Definition of Done

1. Ningún uso restante de lo que se quitó en `e2e/`:
   `grep -rnE "add-lot-toggle|'scan-lot'|add-and-another" e2e/tests e2e/screenshots.js` vacío,
   y `grep -n "'Add batch'" e2e/tests/helpers/stocks.js e2e/tests/inventory.spec.js` vacío.
2. E2E completa (dev + preview, sin `BASE_URL`) en verde tres veces seguidas,
   `--retries=0`, sin recargas del backend durante las ejecuciones.
3. `csp.spec.js` incluido en esas ejecuciones, con el escáner abierto desde
   `add-lot-scan`.
4. Capturas regeneradas y cada cambio explicado.
5. Ningún `test.skip`, `test.fixme` ni `.only` nuevo:
   `git diff -U0 e2e/ | grep -E "^\+.*(test\.skip|test\.fixme|\.only\()"` vacío.
6. `git status e2e/` solo con los cambios intencionados (ningún fichero vacío
   de root dejado por un montaje).

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Restos | Los dos grep del DoD 1 | `evidence/T123/leftovers.txt` | vacíos |
| 2 | E2E ×3 | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0 2>&1` (×3) | `evidence/T123/e2e_run{1,2,3}.txt` | 0 failed en las tres, los dos proyectos |
| 3 | Sin recargas | `docker compose --env-file .env -f dev/docker-compose.yml logs backend 2>&1 \| grep -c "changed, reloading"` antes y después | `evidence/T123/backend_reloads.txt` | el mismo número |
| 4 | Capturas | `make screenshots` + diff por píxeles con `HEAD` | `evidence/T123/screenshots.md` | cada cambio explicado |
| 5 | Sin skips | grep del DoD 5 | `evidence/T123/no_skips.txt` | vacío |
| 6 | Árbol limpio | `git status --short e2e/ docs/screenshots/` | `evidence/T123/git_status.txt` | solo lo intencionado |

## Files to create/modify

| File | Action |
|------|--------|
| `e2e/tests/helpers/stocks.js` | MODIFY |
| `e2e/tests/inventory.spec.js` | MODIFY |
| `e2e/tests/csp.spec.js` | MODIFY |
| `e2e/tests/regulatory.spec.js` | MODIFY |
| `e2e/screenshots.js` | MODIFY |
| `docs/screenshots/*` | MODIFY (solo si cambian legítimamente) |
| `e2e/tests/*.spec.js` | MODIFY (solo si el diagnóstico demuestra que dependía de lo que cambió) |

## Execution evidence

**Date**: 2026-11-12
**Branch**: `feat/add-lot-entry-modes` (with T121 and T122, uncommitted)
**Modified files**:
- `e2e/tests/helpers/stocks.js` — `addLot()` opens the form with `add-lot-manual` and submits with "Save"; comments updated (the two ways in, the Combobox note now names "Save").
- `e2e/tests/inventory.spec.js` — lot CRUD on the detail page opens with `add-lot-manual` and submits with "Save"; comment updated.
- `e2e/tests/csp.spec.js` — the scanner opens with `add-lot-scan` straight from the stock page (the spec already runs with Chromium's fake camera, so the button renders). The rest is unchanged.
- `e2e/tests/regulatory.spec.js` — the page-loaded signal is `add-lot-manual`.
- `e2e/screenshots.js` — the scanner scene clicks `add-lot-scan`; its checks are untouched (viewport visible, no error panel, frame playing, re-check before the shot); comment rewritten.
- `docs/screenshots/stock-detail.png`, `docs/screenshots/scan-lot.png` — regenerated (see `screenshots.md`).

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | No leftovers | `docs/tasks/evidence/T123/leftovers.txt` | PASS — first grep empty; second only `inventory.spec.js:38`, see note |
| 2 | E2E ×3, both projects, `--retries=0`, no `BASE_URL` | `docs/tasks/evidence/T123/e2e_run{1,2,3}.txt` | PASS — 136 passed in each run, 0 failed |
| 3 | No backend reloads | `docs/tasks/evidence/T123/backend_reloads.txt` | PASS — `before=13`, `after=13` |
| 4 | CSP spec opens the scanner from `add-lot-scan` | `e2e_run{1,2,3}.txt` (`csp.spec.js:84 … the scanner decoder compiles under the CSP` ✓ in all three) | PASS |
| 5 | Screenshots | `docs/tasks/evidence/T123/screenshots.md`, `visual/side-*.png` | PASS — 2 kept (real), 8 restored (dates) |
| 6 | No new skips | `docs/tasks/evidence/T123/no_skips.txt` | PASS — empty |
| 7 | Clean tree | `docs/tasks/evidence/T123/git_status.txt` | PASS — the five e2e files and the two screenshots; no root-owned empty files (`find e2e -size 0` empty) |

Note on DoD 1: `inventory.spec.js:38` (`'Add batch'`) is the button of `StockFormPage` ("create a stock item with two initial batches"), the same out-of-scope button as `stockform-buttons-visual.spec.js`. It still says "Add batch" and the test passes in all three runs, so it is left alone. The detail-page uses in that file (old lines 79–81) are migrated.

### Design decisions

- **No new helper**: only `addLot` and `inventory.spec.js` open the manual form, and the latter does a one-off flow; the task asks for no helper without a second real use.
- Preview restarted before the runs (`--profile preview restart frontend-preview`); no build was run in this task.
