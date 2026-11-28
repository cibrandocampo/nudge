# T156 — Estados vacíos con acción, icono del escáner y nombres en dos líneas

## Context

Plan: [docs/plans/ux-audit-roadmap.md](../plans/ux-audit-roadmap.md), fase 2,
«Smaller fixes». Hallazgos UX-035, UX-037 y UX-013.

1. **UX-035 — Los estados vacíos no ofrecen la acción.** `EmptyCard`
   (`frontend/src/components/EmptyCard.jsx`) ya acepta
   `action: { label, to } | { label, onClick }`, pero:
   - `DashboardPage.jsx` (~línea 171): «sin rutinas» (`dashboard.noRoutinesTitle`)
     sin acción; «todo hecho hoy» (`dashboard.empty`) — este es positivo y
     no necesita acción.
   - `InventoryPage.jsx` (~línea 267): «sin productos» (`inventory.emptyTitle`)
     sin acción; el vacío filtrado (~línea 270) ya tiene «quitar filtros».
   - Revisar otros vacíos: Historial, Categorías, contactos
     (`settings.noContacts`): `grep -rn "empty\|noContacts\|noEntries" frontend/src/pages --include=*.jsx`.
   - El enlace de acción de `EmptyCard` (`s.link`) debe ser un botón del
     sistema de T150 (`.primary` o `.secondary`), ≥ 44 px.
2. **UX-037 — El escáner usa emojis.** `BarcodeScannerModal.jsx` (~línea 555):
   el botón de cambiar de cámara pinta `📷 → 📷` con `aria-label`
   `scan.camera`. Debe ser un icono de la app + texto visible, como su vecino
   «Linterna» (`zap` + `scan.torch`). El sprite
   (`frontend/src/assets/icons.svg`) no tiene icono de cámara: añadir
   `switch-camera` de Lucide (misma licencia y trazo que los demás, `stroke`
   2, `viewBox` 24).
3. **UX-013 — Los nombres de producto se recortan.** `StockRow.module.css`
   (~líneas 50–57) y `styles/cards.module.css` (~líneas 97–99) usan
   `white-space: nowrap` + `text-overflow: ellipsis`. A anchos estrechos el
   nombre debe poder ocupar **dos líneas** y cortar en la segunda
   (`-webkit-line-clamp: 2`), sin romper la altura mínima de 44 px de la fila
   ni las cabeceras pegajosas del inventario (memoria: contratos del `StockRow`
   en «E2E contracts and flakiness»).

**Dependencies**: T150 (variantes de botón para la acción de `EmptyCard` y el
botón del escáner).

## Objective

Cada estado vacío que pide una acción la ofrece con un botón; el escáner no usa
emojis; los nombres de producto (y de rutina, si comparten la regla de
`cards.module.css`) se leen en dos líneas antes de cortarse.

## Step 1 — Estados vacíos

- Tabla en la evidencia: cada estado vacío de la app, si lleva acción y cuál
  («Nueva rutina» → `/routines/new`, «Añadir producto» → `/inventory/new`,
  «Añadir contacto» → foco al campo de añadir, etc.).
- `EmptyCard` pinta la acción con las clases de botón de T150; i18n de las
  etiquetas nuevas en los tres idiomas.

## Step 2 — Escáner

- Añadir `switch-camera` al sprite.
- Botón: `<Icon name="switch-camera" size="sm" />` + texto `scan.camera`
  visible; quitar los `span` con emoji y `.cameraArrow`.
- Comprobar el contraste del icono sobre el fondo del escáner (vídeo negro,
  intencional según T145).

## Step 3 — Nombres en dos líneas

- `StockRow` y la regla de nombres de tarjeta: `display: -webkit-box;
  -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;` y
  `overflow-wrap: anywhere` para palabras largas.
- Hoja de contacto a 320 px (Normal y Extra grande) del Inventario y de Hoy:
  ningún nombre de la semilla cortado en la primera línea; filas alineadas.
- Una sonda de reflujo (`scrollWidth`) no detecta el recorte (memoria T146):
  mirar la hoja.

## Step 4 — Tests

- Unitarios: `EmptyCard` con acción de botón; cada página vacía ofrece su
  acción; el botón de cámara tiene texto visible y ningún emoji
  (`/\p{Extended_Pictographic}/u` sobre su `textContent`).
- E2E: `grep -rn "scan-camera" e2e/` y los specs del escáner siguen en verde
  (`e2e/fakeCamera.js`); los contratos de `StockRow` intactos.
- Escena a11y: inventario vacío (usuario sin productos, p. ej. Laura) si no
  existe.

## Phone checks

Al terminar, añadir a `docs/tasks/PHONE_QA_PENDING.md` lo que solo se haya
verificado en Chromium emulado y deba probarse en el teléfono real.

## DoD — Definition of Done

1. Cada estado vacío de la tabla del Step 1 que pide acción la ofrece con un botón ≥ 44 px (tests).
2. `grep -rnP "[\x{1F300}-\x{1FAFF}]" frontend/src --include=*.jsx` → 0 (sin emojis en componentes).
3. El botón de cámara muestra icono de la app y texto.
4. Hoja a 320 px (Normal y Extra grande): nombres en dos líneas, filas ≥ 44 px, sin solapes.
5. Spec a11y en verde.
6. Suite unitaria con cobertura, ESLint, Prettier y paridad i18n en verde.
7. Suite E2E completa en verde, una pasada sin `--retries`.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tabla de vacíos | revisión del código | `evidence/T156/empty_states.md` | completa |
| 2 | Emojis | grep del DoD 2 | `evidence/T156/greps.txt` | 0 |
| 3 | Hojas | script ad hoc 320 px Normal / Extra grande | `evidence/T156/names_*.png` | revisadas |
| 4 | Unitarios | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t156 2>&1` + lint + format + paridad | `evidence/T156/unit.txt` | 0 fallos |
| 5 | a11y | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test a11y.spec.js --retries=0 2>&1` | `evidence/T156/a11y.txt` | 0 failed |
| 6 | E2E completa | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0 2>&1` | `evidence/T156/e2e.txt` | 0 failed |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/EmptyCard.jsx`, `EmptyCard.module.css` | MODIFY |
| `frontend/src/pages/DashboardPage.jsx`, `InventoryPage.jsx` y demás páginas con vacíos | MODIFY |
| `frontend/src/assets/icons.svg` | MODIFY (`switch-camera`) |
| `frontend/src/components/BarcodeScannerModal.jsx`, `.module.css` | MODIFY |
| `frontend/src/components/StockRow.module.css`, `frontend/src/styles/cards.module.css` | MODIFY |
| `frontend/src/i18n/{en,es,gl}.json` | MODIFY |
| Tests de `EmptyCard`, páginas, `BarcodeScannerModal`; `e2e/tests/a11y/scenes.js` | MODIFY |

## Execution evidence

**Date**: 2026-11-21
**Branch**: `feat/ux-phase2-buttons` (on top of commit `0986a4f`, T150–T155)

**Modified files**:
- `frontend/src/components/EmptyCard.jsx` + `.module.css` — the action is a system button (≥ 44 px): primary by default, `secondary` to undo a filter, `unavailable` (`aria-disabled`, its `onClick` explains why).
- `frontend/src/pages/DashboardPage.jsx`, `InventoryPage.jsx`, `HistoryPage.jsx` — «Create routine», «Add product» (both refuse offline with the toast), «Clear filters» on filtered empties; History's empty state is now an `EmptyCard`.
- `frontend/src/assets/icons.svg` — `switch-camera`. `BarcodeScannerModal.jsx` / `.module.css` — icon + visible «Switch camera»; emoji, `.cameraBtn` and `.cameraArrow` removed.
- `frontend/src/styles/cards.module.css` — `.clampName` (two lines, then ellipsis; breaks a word only if it does not fit a whole line); `.cardTitle` no longer forces one line. Used by `StockRow`, `RoutineCard`, `StockDetailPage`, `HistoryEntryCard`.
- `frontend/src/components/StockRow.module.css` — `@container (max-width: 15rem)`: on a row too narrow for its text size the name takes its own line, quantity and actions go below. DOM order unchanged, so the row's E2E contracts hold.
- `frontend/src/i18n/{en,es,gl}.json` — `dashboard.emptyAction`, `inventory.emptyAction`, `history.clearFilters` (617 keys, parity).
- Tests: `EmptyCard`, `DashboardPage`, `InventoryPage`, `HistoryPage`, `BarcodeScannerModal` (no emoji, sprite icon, text).
- `docs/tasks/PHONE_QA_PENDING.md` — T156 section.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Every empty state reviewed; those needing an action have a ≥ 44 px button | `docs/tasks/evidence/T156/empty_states.md`, `unit.txt` | PASS |
| 2 | No emoji in components | `docs/tasks/evidence/T156/greps.txt` | PASS |
| 3 | Camera button: app icon + text | `shots/scanner.png` (two fake cameras), unit test | PASS |
| 4 | Names on two lines at 320 px, Normal and Extra large, with deliberately long names; rows ≥ 44 px | `shots/{today,inventory,product,history}_{normal,xlarge}.png`, `t156shots.mjs` | PASS — no document overflow, no row under 44 px |
| 5 | a11y spec | `a11y.txt` | PASS — 144 passed |
| 6 | Unit + coverage, ESLint, Prettier, i18n | `unit.txt`, `coverage_files.txt` | PASS — 2266 tests; 99.06 / 97.67 / 98.94 / 99.63; parity true |
| 7 | Full E2E (dev + preview, preview restarted, fresh seed) | `e2e.txt`, `backend_reloads.txt` | PASS — 297 passed; reloads 29 → 29 |

### Design decisions

- **No button where the way forward is already on screen**: empty contacts and categories have their add field right below; «all caught up» is good news.
- **A narrow row reflows instead of shrinking the name**: the first captures broke names mid-word at 320 px Extra large (~80 px left). The threshold is in rem so it depends on the text size: Normal at 320 px keeps one row.
