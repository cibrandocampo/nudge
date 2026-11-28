# T153 — Modo «Editar»: lotes de un producto y contactos

## Context

Plan: [docs/plans/ux-audit-roadmap.md](../plans/ux-audit-roadmap.md), fase 2,
««Editar» mode». Hallazgo UX-036 («Papeleras rojas en cada fila»).

Decisión del usuario: un **modo «Editar» por sección** muestra los botones de
borrar; en reposo la lista no enseña una papelera por fila. Es **un solo
patrón compartido** que se usa en tres sitios: lotes de un producto y contactos
(esta tarea) y categorías con Arriba/Abajo (T154). Revierte «papelera por fila»;
anotarlo en el plan del roadmap.

Hoy:

- **Lotes** — `frontend/src/components/StockLotsList.jsx`: `deleteButton(lot)`
  pinta un `btnIcon btnIconDelete` con `trash` en cada fila (y en cada caja de un
  grupo expandido); `onRemoveLot(lot)` abre la confirmación en
  `StockDetailPage`. Sin conexión: `aria-disabled` + `title`
  `offline.pageUnavailable`.
- **Contactos** — `frontend/src/pages/SettingsPage.jsx` (~línea 370), sección
  `settings.contacts`: una `x` por fila (`settings.removeContact`) que abre
  `contactToRemove`; `disabled={!reachable}`.

Selectores E2E: `helpers/stocks.js` `deleteLot` (`row.getByRole('button', { name: 'Delete' })`
en la fila `data-testid="lot-row"`, y luego la confirmación), las specs de
contactos (`sharing.spec`, `unshare.spec`, `settings.spec`: comprobar con
`grep -rn "removeContact\|Remove contact" e2e/`), y `e2e/screenshots.js`.

**Dependencies**: T150 (variantes de botón).

## Objective

Un patrón reutilizable de modo edición (estado + botón «Editar»/«Listo» en la
cabecera de la sección + slot de acciones por fila visible solo en edición) y su
uso en la lista de lotes y en contactos. Fuera del modo, las filas no muestran
acciones destructivas.

## Step 1 — El patrón

Decidir y documentar la forma (componente o hook), por ejemplo:

- `useEditMode()` → `{ editing, toggle, exit }`, que sale solo al cambiar de
  ruta y al vaciarse la lista;
- `EditToggle` → botón `.text` con «Editar» / «Listo», `aria-pressed`, y
  `aria-controls` hacia la lista;
- la lista marca `data-editing` para que el CSS muestre el slot de acciones.

Requisitos:

- Al entrar en edición el foco no se pierde; al salir vuelve al botón.
- Un lector de pantalla oye el cambio («Modo edición» por `aria-pressed` es
  suficiente; no hace falta `aria-live`).
- Sin conexión, el botón «Editar» sigue el mismo contrato que hoy tienen los
  borrados: `aria-disabled` + toast/tooltip de sin conexión.
- Las acciones por fila en edición son botones `.icon` + `.iconDanger` de
  44×44 con `aria-label` que nombra el elemento («Eliminar lote LOT-A»,
  «Eliminar a María García»).

## Step 2 — Lotes

- `StockLotsList`: botón «Editar» en la cabecera de la lista de lotes (donde
  hoy está el título de la sección en `StockDetailPage`); el borrado por fila y
  por caja solo en edición. La confirmación sigue siendo la de hoy.
- Si un borrado deja la lista vacía, se sale del modo.

## Step 3 — Contactos

- Sección de contactos de Ajustes: el mismo botón y las mismas acciones por
  fila; se mantiene la confirmación `contactToRemove`.

## Step 4 — Tests

- Unitarios del patrón (entrar, salir, salir al vaciar, sin conexión) y de las
  dos listas (en reposo no hay botón de borrar; en edición sí, con nombre).
- E2E: `deleteLot` y el helper/spec de quitar contacto entran en edición antes
  de borrar; para sesiones no inglesas, por `data-testid`
  (`edit-toggle`, `row-delete`), no por texto.
- Escenas a11y: lista de lotes en edición y contactos en edición.

## Phone checks

Al terminar, añadir a `docs/tasks/PHONE_QA_PENDING.md` lo que solo se haya
verificado en Chromium emulado y deba probarse en el teléfono real.

## DoD — Definition of Done

1. En reposo, ni la lista de lotes ni la de contactos muestran botones de borrar (test unitario y captura).
2. En edición, cada fila tiene un botón de borrar de 44×44 cuyo nombre accesible incluye el elemento.
3. El patrón es uno: lotes y contactos usan el mismo hook/componente (`grep` de su importación en los dos ficheros).
4. Sin conexión, «Editar» avisa como hoy los borrados (test).
5. Dos escenas a11y nuevas y spec a11y en verde.
6. Suite unitaria con cobertura, ESLint, Prettier y paridad i18n en verde.
7. Suite E2E completa en verde, una pasada sin `--retries`.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Unitarios | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t153 2>&1` + lint + format + paridad i18n | `evidence/T153/unit.txt` | 0 fallos |
| 2 | Patrón compartido | `grep -rn "useEditMode\|EditToggle" frontend/src --include=*.jsx` | `evidence/T153/pattern.txt` | usado en los dos |
| 3 | Capturas | script ad hoc: reposo y edición, claro y oscuro, 412 px | `evidence/T153/edit_*.png` | revisadas |
| 4 | a11y | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test a11y.spec.js --retries=0 2>&1` | `evidence/T153/a11y.txt` | 0 failed |
| 5 | E2E completa | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0 2>&1` | `evidence/T153/e2e.txt` | 0 failed |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/hooks/useEditMode.js` y/o `frontend/src/components/EditToggle.jsx` (+ tests) | CREATE |
| `frontend/src/components/StockLotsList.jsx` (+ `.module.css`) | MODIFY |
| `frontend/src/pages/StockDetailPage.jsx` | MODIFY (cabecera de la sección de lotes) |
| `frontend/src/pages/SettingsPage.jsx` (+ `.module.css`) | MODIFY |
| Tests de `StockLotsList`, `StockDetailPage`, `SettingsPage` | MODIFY |
| `frontend/src/i18n/{en,es,gl}.json` | MODIFY |
| `e2e/tests/helpers/stocks.js`, specs de contactos, `e2e/screenshots.js`, `e2e/tests/a11y/scenes.js` | MODIFY |
| `docs/plans/ux-audit-roadmap.md` | MODIFY (nota: revierte «papelera por fila») |

## Execution evidence

**Date**: 2026-11-21
**Branch**: `feat/ux-phase2-buttons`
**Modified files**:
- `frontend/src/hooks/useEditMode.js` (new) — `useEditMode({ count })` → `{ editing, toggle }`; leaves the mode on a route change and when the list runs out of rows.
- `frontend/src/components/EditToggle.jsx` (new) — `btn text` reading «Edit» / «Done»; accessible name `edit.named` («Edit: Lots», «Done: Contacts»); `aria-controls` to the list; offline at rest it refuses (`aria-disabled`, title, `onOffline` toast) and never enters the mode; leaving is always allowed.
- `frontend/src/components/StockLotsList.jsx` — `editing` and `id` props; delete buttons (group rows and pack rows) only while editing, `data-testid="row-delete"`, named after what they remove (`stockDetail.deleteLot` / `deleteLotNoNumber` / `deleteBox` / `deleteBoxUnidentified`); the trailing column exists only when a row has a control (an expander, or a delete in edit mode).
- `frontend/src/pages/StockDetailPage.jsx` + `.module.css` — «Lots» title row with the `EditToggle` (`.sectionHeader`), `lotsEdit = useEditMode(...)`, list id `stock-lots`.
- `frontend/src/pages/SettingsPage.jsx` + `.module.css` — `Section` gains an `action` slot (`.sectionHeader`); contacts get `EditToggle` (only when there are contacts), `contactsEdit`, list id `contacts-list`, the × only while editing and named `settings.removeContactNamed` («Remove María García»).
- `frontend/src/components/LotRow.module.css` — **fix found by this task's captures**: the first grid track `minmax(0, 1fr)` → `minmax(max-content, 1fr)` and the quantity `white-space: nowrap`. At 320 px «Extra large» the track collapsed and «7 u.» ran over the expiry (also at rest, so it predates T153); now the expiry wraps instead.
- `frontend/src/i18n/{en,es,gl}.json` — `edit.toggle`, `edit.done`, `edit.named`, the four lot/box delete names, `settings.removeContactNamed` (607 keys, parity).
- Tests: `useEditMode.test.jsx` (5), `EditToggle.test.jsx` (6) new; `StockLotsList.test.jsx` (edit-mode block: nothing at rest, named deletes, trailing column, list id; deletes render with `editing`; undefined lots); `StockDetailPage.test.jsx` (`editLots` helper, toggle reads Done, offline refuses, connection lost while editing via `rerender`); `SettingsPage.test.jsx` (`removeContact` helper, offline refuses, named × per contact, no toggle without contacts).
- E2E: `helpers/navigation.js` `enterEditMode(page)`; `deleteLot`, `removeContact`, `contacts.spec`, `inventory.spec` enter the mode and use `row-delete`; `a11y/scenes.js` `product__delete-lot-confirm` goes through the mode, new `product__lots-edit` and `settings__contacts-edit`.
- `docs/plans/ux-audit-roadmap.md` — UX-036 row notes T153 overturns «trash per row». `docs/tasks/PHONE_QA_PENDING.md` — T153 section.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | No delete at rest in lots or contacts | `unit.txt` (StockLotsList / StockDetailPage / SettingsPage tests), `shots/*_rest.png` | PASS |
| 2 | In edit mode every row has a 44×44 delete named after its element | `unit.txt` (named-label tests), `shots/*_edit.png` | PASS — «Delete lot LOT-A», «Delete box SN-9», «Remove Alice Smith»… |
| 3 | One shared pattern | `docs/tasks/evidence/T153/pattern.txt` | PASS — `useEditMode` + `EditToggle` in both pages |
| 4 | Offline: «Edit» refuses as the deletes used to | `unit.txt` (EditToggle, StockDetailPage, SettingsPage offline tests) | PASS |
| 5 | Two new a11y scenes; a11y spec | `docs/tasks/evidence/T153/a11y.txt` | PASS — 138 passed |
| 6 | Unit + coverage, touched files fully covered, ESLint, Prettier, i18n | `unit.txt`, `coverage_files.txt` | PASS — 2222 tests; useEditMode / EditToggle / StockLotsList 100 %; parity true |
| 7 | Full E2E (dev + preview, preview restarted, fresh seed) | `e2e.txt`, `backend_reloads.txt` | PASS — 288 passed; reloads 29 → 29 |
| — | Captures 320 px Extra large / 412 px light and dark, rest and edit, clip check | `shots/*.png`, `shots/editshots.mjs` | no control clipped; lots readable at 320 Extra large after the `LotRow` fix |

### Design decisions

- **No `aria-pressed` on the toggle** (the task suggested it): WAI-ARIA says a toggle either keeps its label and uses `aria-pressed`, or changes its label — not both («Done, pressed» is wrong). The label change says the state.
- **The toggle's accessible name carries the section** («Edit: Lots»): the product page already has an «Edit» (the product's own, T152); two identical names are ambiguous for a screen reader and for voice control. It starts with the visible label (WCAG 2.5.3).
- **Offline, the mode cannot be entered** rather than entered with disabled deletes: every action it reveals needs the server. If the connection drops while editing, the deletes turn `aria-disabled` and refuse with the toast (tested), and «Done» still works.
- **The mode leaves on its own** on a route change and when the last row goes, so an empty list never stays in a mode whose toggle is hidden (contacts hide the toggle with no contacts).
- **The `LotRow` overlap was fixed here** although it predates the task: the capture that found it was this task's, and the fix is one grid track.
