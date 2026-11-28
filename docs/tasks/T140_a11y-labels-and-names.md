# T140 — Accesibilidad en CI: etiquetas y nombres accesibles

## Context

Plan: [docs/plans/a11y-ci.md](../plans/a11y-ci.md), «Names and labels».

Cuatro reglas de axe (todas WCAG 4.1.2 o 2.5.3) fallan por controles sin
nombre o con un nombre que no coincide con lo que se ve. Un lector de
pantalla anuncia «campo de edición» sin decir cuál, o un nombre que el usuario
de control por voz no puede pronunciar.

**Dependencies**: T138 (el spec axe mide el resultado).

## Objective

0 violaciones `label`, `select-name`, `label-content-name-mismatch` y
`aria-prohibited-attr` en el spec de T138.

## Step 1 — `label` (critical)

Dar etiqueta programática a cada campo marcado (visible cuando haya texto
visible al lado; si no, `aria-label` con texto i18n en es/en/gl):
- `LogDateModal`: el `input` de fecha y hora.
- `RoutineFormPage`: el `textarea` de notas/descripción (nueva, editar, compartir).
- `AddLotForm`: `expiry-input` (caducidad).
- `DateRangePicker` (Historial): los dos campos de fecha del rango.
- `SettingsPage`: la hora del resumen diario.

Confirmar la lista con el spec de T138 (los selectores salen en el mensaje).

## Step 2 — `select-name` (critical)

`StockFormPage`: el `select` de categoría, asociado a su `<label>` visible
(«Categoría») por `htmlFor`/`id`.

## Step 3 — `label-content-name-mismatch` (serious)

`StockLotsList` (`group-expander`): muestra «4 ⌄» y se llama «Ver los envases
individuales». El nombre accesible empieza por el texto visible: p. ej. «4
envases: ver los individuales» (i18n con plural), o el texto visible pasa a ser
«4 envases». El `data-testid="group-expander"` se mantiene (E2E).

## Step 4 — `aria-prohibited-attr` (serious)

`StockGroupsPage`: el asa «Arrastrar para reordenar» lleva `aria-label` en un
elemento sin rol. Darle un rol que admita nombre (`role="img"` si es solo
indicativa) o quitar el nombre si es decorativa (`aria-hidden`), sin romper el
arrastre ni las E2E de categorías.

## Step 5 — Tests

Cada cambio de nombre o etiqueta con su test unitario (por rol y nombre
accesible: `getByLabelText`, `getByRole(…, { name })`). Paridad de claves i18n
en los tres idiomas.

## DoD — Definition of Done

1. Spec a11y: 0 violaciones de las cuatro reglas en los 82 tests.
2. Paridad i18n: mismo número de claves en `es.json`, `en.json` y `gl.json`.
3. Suite unitaria del frontend en verde, ESLint y Prettier limpios.
4. E2E que usan estos controles en verde: historial, rutinas, lotes/inventario, categorías (`inventory-groups.spec.js`), ajustes.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Reglas | spec a11y, conteo por regla | `evidence/T140/a11y_rules.txt` | 0 en las cuatro |
| 2 | i18n | conteo de claves por idioma | `evidence/T140/i18n.txt` | iguales |
| 3 | Unitarios | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run 2>&1` | `evidence/T140/vitest.txt` | 0 fallos |
| 4 | E2E | specs del DoD 4 en `chromium-dev` | `evidence/T140/e2e.txt` | 0 fallos |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/LogDateModal.jsx` | MODIFY |
| `frontend/src/pages/RoutineFormPage.jsx` | MODIFY |
| `frontend/src/components/AddLotForm.jsx` | MODIFY |
| `frontend/src/components/DateRangePicker.jsx` | MODIFY |
| `frontend/src/pages/SettingsPage.jsx` | MODIFY |
| `frontend/src/pages/StockFormPage.jsx` | MODIFY |
| `frontend/src/components/StockLotsList.jsx` | MODIFY |
| `frontend/src/pages/StockGroupsPage.jsx` | MODIFY |
| `frontend/src/i18n/{es,en,gl}.json` | MODIFY |
| tests unitarios de los componentes anteriores | MODIFY |

## Execution evidence

**Date**: 2026-11-19
**Branch**: `feat/a11y-ci`
**Modified files**:
- `frontend/src/components/FormField.jsx` — the label now names its control: a native `input`/`textarea`/`select` child gets an id (kept if present) and `aria-required` when required; a wrapped control is named through the new `controlId` prop; complex children are left alone. Fixes the routine description textarea and the product category `select`.
- `frontend/src/components/AddLotForm.jsx` — expiry input named through `controlId` (it sits in a wrapper with the lock badge).
- `frontend/src/components/DateRangePicker.jsx` — «From»/«To» labels linked to their date inputs (`useId` + `htmlFor`).
- `frontend/src/components/LogDateModal.jsx` — date input named after the modal's question.
- `frontend/src/pages/SettingsPage.jsx` — daily heads-up time named after its section title.
- `frontend/src/pages/RoutineFormPage.jsx` — the phase repeat count is wrapped in a `<label>` ("for N times").
- `frontend/src/components/StockLotsList.jsx` + `i18n/{es,en,gl}.json` — pack expander name starts with its visible count (`stockDetail.togglePacks_one/_other`).
- `frontend/src/pages/StockGroupsPage.jsx` — drag handle gets `role="img"` so its name is allowed.
- Tests: `FormField` (5), `DateRangePicker`, `LogDateModal`, `AddLotForm`, `SettingsPage`, `StockFormPage`, `RoutineFormPage` (2), `StockGroupsPage`, `StockDetailPage`.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | 0 `label`, `select-name`, `label-content-name-mismatch`, `aria-prohibited-attr` | `docs/tasks/evidence/T140/a11y_full_run.txt`, `a11y_rules.txt` | PASS (0 each; 75/82 pass, the 7 left are `target-size`, T141) |
| 2 | i18n parity | `docs/tasks/evidence/T140/i18n.txt` | PASS (592 × 3) |
| 3 | Unit suite, ESLint, Prettier | `docs/tasks/evidence/T140/vitest.txt` | PASS (2144 tests) |
| 4 | Related E2E | `docs/tasks/evidence/T140/e2e.txt` | PASS (40) |

### Design decisions

- **Fix once in `FormField`** rather than per page: 16 fields use it, and only native controls get linked, so composite children (IntervalPicker, toggles) keep naming their own controls, as the component's comment requires.
- **One label not in the task list was found**: the phase repeat count of a multi-step routine (`routine__edit-phases`). T138's summary only printed the first three nodes per rule; the full run showed it. Fixed with an implicit `<label>` around "for N times", so its name is its visible words (also satisfies 2.5.3).
- **The pack expander's name starts with the number shown** ("2 packs: show them one by one") instead of renaming the visible text, so the row stays compact.
- **Drag handle as `role="img"`**: it is a visual cue for mouse dragging, not a control. Keyboard reordering is audit finding UX-017, out of this task.
