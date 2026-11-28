# T154 — Categorías: modo «Editar» con Arriba/Abajo

## Context

Plan: [docs/plans/ux-audit-roadmap.md](../plans/ux-audit-roadmap.md), fase 2,
««Editar» mode». Hallazgo UX-017 («Reordenar categorías solo se puede
arrastrando») y la parte 1 de T143 (absorbida).

`frontend/src/pages/StockGroupsPage.jsx`:

- Reordenar es solo HTML5 drag-and-drop (`draggable`, `onDragStart`, `onDrop`,
  asa `grip-vertical` con `.disabledText` sin conexión). **En Android, HTML5
  drag no funciona con el dedo**, y no hay alternativa por teclado (WCAG 2.5.7
  «Dragging movements», 2.1.1).
- Hay un espejo local de la lista para reordenar de forma optimista, y
  `persistOrder` (~línea 89) solo envía `PATCH { display_order }` a los grupos
  cuyo orden cambia (`updateGroup.mutateAsync`, cola offline incluida).
- Cada fila tiene además renombrar (edición en línea) y borrar (`trash`).

T153 creó el patrón de modo edición (`useEditMode` / `EditToggle` o lo que
quedara decidido): esta tarea lo usa en Categorías.

**Dependencies**: T153.

## Objective

Categorías con el modo «Editar» compartido: en reposo, filas limpias; en edición,
por fila **Subir**, **Bajar** y **Eliminar** (y renombrar, si hoy está en la
fila). Reordenar funciona con un toque y con teclado, en Android incluido, y
persiste con la misma `persistOrder`. El arrastre puede quedarse en escritorio
como atajo o retirarse (decidir y justificar).

## Step 1 — Modo edición en Categorías

- Botón «Editar»/«Listo» del patrón de T153 en la cabecera de la lista.
- En edición, por fila: `chevron-up` «Subir <nombre>» y `chevron-down` «Bajar
  <nombre>» (`.icon`, 44×44); Subir deshabilitado en la primera, Bajar en la
  última (`aria-disabled` y sin efecto).
- Borrar (y renombrar si aplica) también solo en edición.

## Step 2 — Mover y persistir

- Subir/Bajar intercambian con la vecina en el espejo local y llaman a la misma
  `persistOrder` (dos PATCH como mucho por movimiento).
- **El foco sigue al elemento movido**: tras pulsar Subir, el foco queda en el
  botón Subir de la misma categoría en su nueva posición (si queda deshabilitado
  por estar arriba del todo, en su Bajar).
- Anuncio para lectores de pantalla en una región `aria-live="polite"`:
  «<nombre> movida a la posición N de M» (i18n en los tres idiomas, con
  plurales si procede).
- Sin conexión: igual que hoy los cambios de orden (cola offline) — comprobar
  qué hace hoy el arrastre sin conexión y mantenerlo.

## Step 3 — Arrastre

Decidir: (a) mantener el arrastre fuera del modo edición en escritorio, o
(b) retirarlo. Con (a), comprobar que el asa no confunde en móvil (oculta en
`pointer: coarse`). Documentar la decisión en la evidencia y en el plan.

## Step 4 — Tests

- Unitarios: subir, bajar, límites deshabilitados, foco tras mover, anuncio,
  PATCH enviados (MSW con estado), sin conexión.
- E2E nuevo o ampliado (`e2e/tests/stock-groups*.spec.js` o el que exista,
  `grep -rln "groups" e2e/tests`): reordenar con Subir/Bajar, recargar y ver el
  orden persistido; un caso por teclado (Tab + Enter).
- Prueba en el móvil real (adb, memoria «Android touch QA»): reordenar con el
  dedo en la PWA instalada. Captura.
- Escena a11y: Categorías en edición.

## Phone checks

Al terminar, añadir a `docs/tasks/PHONE_QA_PENDING.md` lo que solo se haya
verificado en Chromium emulado y deba probarse en el teléfono real.

## DoD — Definition of Done

1. Categorías usa el patrón de T153 (mismo hook/componente).
2. Subir/Bajar reordenan y persisten (E2E con recarga) y funcionan solo con teclado (E2E).
3. Tras mover, el foco queda en el control de la categoría movida y se anuncia la nueva posición (tests unitarios).
4. Reordenar funciona con el dedo en el móvil real (captura en la evidencia).
5. Escena a11y nueva y spec a11y en verde.
6. Suite unitaria con cobertura, ESLint, Prettier y paridad i18n en verde.
7. Suite E2E completa en verde, una pasada sin `--retries`.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Unitarios | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t154 2>&1` + lint + format + paridad i18n | `evidence/T154/unit.txt` | 0 fallos |
| 2 | E2E de reordenar ×3 | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:15173 -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test <spec> --project=chromium-dev --retries=0 2>&1` (×3) | `evidence/T154/reorder_run{1,2,3}.txt` | 0 failed |
| 3 | Móvil real | captura por adb/CDP | `evidence/T154/phone_reorder.png` | orden cambiado |
| 4 | a11y | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test a11y.spec.js --retries=0 2>&1` | `evidence/T154/a11y.txt` | 0 failed |
| 5 | E2E completa | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0 2>&1` | `evidence/T154/e2e.txt` | 0 failed |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/pages/StockGroupsPage.jsx` (+ `.module.css`) | MODIFY |
| `frontend/src/pages/__tests__/StockGroupsPage.test.jsx` | MODIFY |
| `frontend/src/i18n/{en,es,gl}.json` | MODIFY |
| Spec E2E de categorías (nuevo o existente), `e2e/tests/a11y/scenes.js`, `e2e/screenshots.js` si toca Categorías | CREATE / MODIFY |
| `docs/plans/ux-audit-roadmap.md` | MODIFY (decisión sobre el arrastre) |

## Execution evidence

**Date**: 2026-11-21
**Branch**: `feat/ux-phase2-buttons`
**Status**: closed by the user on 2026-11-21 with DoD 4 (reorder by finger on the real phone) deferred to the phone session — item 1 of the T154 section in `docs/tasks/PHONE_QA_PENDING.md`.

**Modified files**:
- `frontend/src/pages/StockGroupsPage.jsx` — HTML5 drag-and-drop removed (handlers, `draggable`, grip handle, drag state). The T153 pattern: `useEditMode` + `EditToggle` («Edit: Categories», above the list, `aria-controls="stock-groups"`; offline it refuses). At rest each row is name + rename pencil (`renameNamed`); in edit mode ↑ ↓ (`moveUp`/`moveDown` named after the category, `aria-disabled` — not `disabled` — at the ends so the focus stays in the list) + delete (`deleteNamed`). `move()` swaps with the neighbour and PATCHes the two rows; the focus follows the category (its own button, or the other one when it reaches an end); an `aria-live="polite"` region announces «A moved to position 2 of 3».
  - **Race fixed (found by the new E2E spec, 1 of 3 runs):** each PATCH success replaces its category in the `['stock-groups']` cache in place (array unsorted), and an effect dropped the local mirror on every `groups` change, so the page showed the cache's array order mid-sequence — two quick moves undid the first on screen. Now the list is always sorted by `display_order`, and the mirror stays until the last pending move settles (`pendingMoves` counter); the effect is gone. The dead guards the drag needed (`diffs.length === 0`, out-of-range indexes) were removed.
- `frontend/src/pages/StockGroupsPage.module.css` — drag rules removed; `.listHeader`, `.moveButtons`; names wrap (`overflow-wrap: anywhere`) instead of an ellipsis.
- `frontend/src/styles/layout.module.css` — `.srOnly` (the live region).
- `frontend/src/i18n/{en,es,gl}.json` — `stockGroups.moveUp`, `moveDown`, `moved`, `deleteNamed`, `renameNamed`; `stockGroups.dragHandle` removed (611 keys, parity).
- `frontend/src/pages/__tests__/StockGroupsPage.test.jsx` — drag tests replaced: rest vs edit mode, Down / Up PATCH only the two rows, two moves in a row, ends do nothing but stay focusable, focus follows (and hands over at an end), announcement, keyboard only, rollback on error, offline refuses, connection lost while editing, back, rename on blur, empty/unchanged rename, **regression: list shown by `display_order` whatever order it arrives in**. A stateful MSW server (`serveGroups`): a static GET replayed the old order on the refetch.
- E2E: `stock-groups.spec.js` (new) — reorder with Down/Up and check the server order through the API; keyboard only to the top with the focus check. `helpers/constants.js` `SEED.groupsUser1`. `a11y/scenes.js` `groups__edit`.
- `docs/plans/ux-audit-roadmap.md` — UX-036 row: categories done, drag removed and why. `docs/tasks/PHONE_QA_PENDING.md` — T154 section.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Categories use the T153 pattern; no drag left | `docs/tasks/evidence/T154/greps.txt` | PASS |
| 2 | Up/Down reorder and persist (server order via API); keyboard only | `docs/tasks/evidence/T154/reorder_run{1..5}.txt` | PASS — 2/2 in 5 consecutive runs after the race fix |
| 3 | Focus follows the moved category; position announced | `unit.txt` (StockGroupsPage tests) | PASS |
| 4 | Reorder by finger on the real phone | — | **PENDING** — phone not connected (`PHONE_QA_PENDING.md`, T154) |
| 5 | New a11y scene; a11y spec | `docs/tasks/evidence/T154/a11y.txt` | PASS — 141 passed |
| 6 | Unit + coverage, ESLint, Prettier, i18n | `unit.txt`, `coverage_page.txt` | PASS — 2235 tests; 99.06 / 97.72 / 98.85 / 99.63; page 100 % lines, 98.4 % branches (the one left: `handleCreate`'s empty-name guard, unreachable from the UI since the button is disabled; predates the task) |
| 7 | Full E2E (dev + preview, preview restarted, fresh seed) | `e2e.txt`, `backend_reloads.txt` | PASS — 293 passed; reloads 29 → 29 |
| — | Captures 320 px Extra large / 412 px light and dark, rest and edit | `shots/*.png` | fits; long names wrap; ends show disabled |

### Design decisions

- **Drag removed, not kept as a desktop shortcut**: one reorder path that works everywhere; a grip handle on a phone invited a gesture that did nothing.
- **Rename stays at rest** (pencil), delete and Up/Down go into edit mode: four 44 px icons in one row would leave a long name no room at 320 px.
- **`aria-disabled` at the ends**: a `disabled` button drops out of the tab order, so after moving a category to the top with the keyboard the focus would have been lost.
