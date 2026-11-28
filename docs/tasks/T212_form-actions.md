# T212 — `FormActions`: un único orden de botones

## Context

Plan: [docs/plans/ux-phase-3-modals-back-keyboard.md](../plans/ux-phase-3-modals-back-keyboard.md),
sección 4. Cierra UX-031.

`StockFormPage` y `RoutineFormPage` ponen `principal | secundaria`, mientras que el
formulario de lote y los modales usan `secundaria | principal`. La acción principal
cambia de lado dentro del mismo flujo.

**Dependencies**: T208.

## Objective

Un componente `FormActions` pinta la fila de acciones con la secundaria a la
izquierda y la principal a la derecha, en todos los formularios y modales.

## Step 1 — Componente

Crear `frontend/src/components/FormActions.jsx`:

```jsx
<FormActions>
  <button type="button" className={cx(buttons.btn, buttons.secondary)}>…</button>
  <button type="submit" className={cx(buttons.btn, buttons.primary)}>…</button>
</FormActions>
```

Solo aporta la disposición, sin decidir textos ni estados. Los hijos se escriben en
orden visual (secundaria, principal), de modo que el orden de tabulación coincide con
el visual: no usar `row-reverse`. A 320 px con «Extra grande», los botones pasan a
ocupar el ancho sin recortar texto, con la principal abajo.

## Step 2 — Migraciones

Sustituir la fila de acciones en:

- `StockFormPage`, `RoutineFormPage` (invierte el orden actual);
- `AddLotForm`;
- `ChangePasswordModal`, `ConfirmModal`, `LogDateModal`, `LotConsumeModal`,
  `StockValuesConfirmModal`, `ConflictModal`.

No migrar el pie de `PendingBadge`, el de `RegulatoryInfoSection` ni las acciones de
fila de `StockGroupsPage`: no son acciones de formulario. Borrar las clases CSS que
queden sin uso (`cssModuleReferences.test.js` protege las referencias).

## Step 3 — Comprobar E2E y capturas

Buscar en `e2e/tests/`, `e2e/tests/helpers/` y `e2e/screenshots.js` selectores por
posición (`.first()`, `.last()`, `nth`) en estas filas, y cambiarlos por nombre o
`data-testid`.

## Step 4 — Tests

`FormActions.test.jsx`: orden DOM de los hijos. En `StockFormPage` y `RoutineFormPage`:
«Cancelar» precede a la acción principal.

## DoD — Definition of Done

1. `grep -l "FormActions" frontend/src/pages/StockFormPage.jsx frontend/src/pages/RoutineFormPage.jsx frontend/src/components/AddLotForm.jsx frontend/src/components/ChangePasswordModal.jsx frontend/src/components/ConfirmModal.jsx frontend/src/components/LogDateModal.jsx frontend/src/components/LotConsumeModal.jsx frontend/src/components/StockValuesConfirmModal.jsx frontend/src/components/ConflictModal.jsx` lista los nueve.
2. `grep -rn "formFooter" frontend/src --include=*.jsx` no devuelve usos fuera de `FormActions`.
3. La suite unitaria cumple los umbrales.
4. La suite E2E completa pasa.

## Evidence to produce

Guardar en `docs/tasks/evidence/T212/`.

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Consumidores | Comando del DoD 1 | `consumers.txt` | Nueve ficheros |
| 2 | Suite con cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npm run test:coverage` | `unit_coverage.txt` | 0 fallos, umbrales OK |
| 3 | E2E completo | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0` | `e2e.txt` | 0 fallos |
| 4 | 320 px Extra grande | `sh docs/tasks/evidence/T158/run.sh` | `sweep/` | Sin desbordes ni texto recortado en las filas de acciones |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/FormActions.jsx` + `.module.css` | CREATE |
| `frontend/src/components/__tests__/FormActions.test.jsx` | CREATE |
| `frontend/src/pages/StockFormPage.jsx`, `RoutineFormPage.jsx` | MODIFY |
| `frontend/src/components/AddLotForm.jsx` | MODIFY |
| `ChangePasswordModal`, `ConfirmModal`, `LogDateModal`, `LotConsumeModal`, `StockValuesConfirmModal`, `ConflictModal` (y sus CSS) | MODIFY |
| `frontend/src/styles/forms.module.css` | MODIFY |
| `e2e/tests/**`, `e2e/screenshots.js` | MODIFY si usan posición |

## Execution evidence

**Date**: 2026-11-23
**Branch**: `feat/ux-phase3-keyboard-actions`

**Modified files**:
- `frontend/src/components/FormActions.jsx` + CSS + test — shared action row
- `StockFormPage`, `RoutineFormPage`, `AddLotForm`, `ChangePasswordModal`, `ConfirmModal`, `LogDateModal`, `LotConsumeModal`, `StockValuesConfirmModal`, `ConflictModal` and their CSS — migrated
- `frontend/src/styles/forms.module.css` — `.formFooter` removed
- `e2e/tests/stockform-buttons-visual.spec.js` — the shared right edge is now the primary's

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Nine consumers | `docs/tasks/evidence/T212/consumers.txt` | PASS |
| 2 | Full suite with coverage thresholds | `docs/tasks/evidence/T212/unit_coverage.txt` | PASS, 2406 passed |
| 3 | Full E2E | `docs/tasks/evidence/T212/e2e.txt` | PASS, 319 passed |
| 4 | 320 px Extra large, light and dark | `docs/tasks/evidence/T212/sweep_final/` | PASS, 0 issues in 98 captures |

### Design decisions

- **The visual spec's alignment changed on purpose:** UX-031 moves Cancel to the left, so the shared right edge with the section buttons belongs to the primary. Cancel keeps their size.
- **The sweep ran from a copy** in this task's folder: `T158/run.sh` deletes T158's own probe files.
