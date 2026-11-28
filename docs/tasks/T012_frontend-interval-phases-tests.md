# T012 — Frontend: tests de `RoutineFormPage` con fases

## Context

Con la UI de fases implementada (T011), este task añade los tests de componente
que verifican el comportamiento del toggle, el editor de fases y el payload enviado.
Los tests existentes en `RoutineFormPage.test.jsx` no deben romperse.

Plan: `docs/plans/dynamic-interval-phases.md`

**Dependencies**: T011.

## Objective

Añadir tests en `frontend/src/pages/__tests__/RoutineFormPage.test.jsx` que cubran:
el toggle de fases, la manipulación de la lista de fases, la validación y el payload
correcto enviado al API en modo fases y en modo simple.

## Step 1 — Leer los tests existentes para entender el patrón

Leer `frontend/src/pages/__tests__/RoutineFormPage.test.jsx` para entender:
- Cómo se mockean los hooks (`useCreateRoutine`, `useUpdateRoutine`, etc.)
- Cómo se renderizan los componentes (¿Testing Library? ¿qué wrappers usan?)
- Cómo se simula el submit del formulario

Replicar exactamente el mismo patrón de setup para los nuevos tests.

## Step 2 — Añadir bloque de tests de fases

Añadir un bloque `describe('interval phases', ...)` al final del archivo de tests.
Casos mínimos a cubrir:

```
describe('interval phases', () => {
  test('toggle is hidden by default (phases collapsed)')
  test('clicking toggle expands phase editor with 2 default phases')
  test('add phase button inserts a phase before the last one')
  test('remove phase button removes a non-last phase')
  test('remove button not shown when only 2 phases remain')
  test('submit with phases enabled sends interval_phases in payload')
  test('submit with phases disabled sends interval_hours and interval_phases: null')
  test('editing a routine with existing interval_phases pre-fills the editor')
  test('validation: shows error when a phase has interval_hours = 0')
  test('validation: shows error when a non-last phase has count = 0')
})
```

## Step 3 — Ejecutar y verificar

```bash
docker compose --env-file .env -f dev/docker-compose.yml exec frontend \
    npx vitest run src/pages/__tests__/RoutineFormPage.test.jsx
```

Si algún test falla, diagnosticar si el problema es en el test o en el componente.
Nunca debilitar una aserción para hacerla pasar — corregir la implementación.

## DoD — Definition of Done

1. Al menos 10 tests nuevos en el bloque `describe('interval phases', ...)`.
2. Todos los tests nuevos pasan en verde.
3. Los tests existentes en `RoutineFormPage.test.jsx` siguen pasando (sin regresiones).
4. Sin `test.skip`, `vi.fn()` sin aserción, ni `expect.anything()` donde se puede ser específico.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests de fases | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/pages/__tests__/RoutineFormPage.test.jsx 2>&1` | `frontend_tests.txt` | "passed" en output, 0 failures |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/pages/__tests__/RoutineFormPage.test.jsx` | MODIFY |

## Execution evidence

**Date**: 2026-06-22
**Modified files**:
- `frontend/src/pages/__tests__/RoutineFormPage.test.jsx` — added `describe('interval phases', ...)` block with 10 tests
- `frontend/src/pages/RoutineFormPage.jsx` — added `noValidate` to `<form>` (enables React validation to run when count input has value < min); added count error rendering `{errors[phase_count_N] && <p>...}`

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Interval phases tests (10 new) | `docs/tasks/evidence/T012/frontend_tests.txt` | PASS — 54 tests, 0 failures |
| 2 | Full frontend suite (no regressions) | — | PASS — 1278 tests, 84 test files, 0 failures |

### Design decisions

- `noValidate` on `<form>`: without it, `<input type="number" min={1} value={0}>` triggers HTML5 constraint validation in jsdom, which silently prevents the `submit` event from firing. React's `onSubmit` / `handleSubmit` is never called. `noValidate` disables native validation so React can run its own `validate()` function.
- Count error rendering: T011 set `errors['phase_count_N']` in `validate()` but never rendered it. Added `{errors[phase_count_N] && <p className={s.phaseError}>...</p>}` inside the phase count fragment.
- `fireEvent.change` for count input: `userEvent.type` + keyboard shortcuts for `<input type="number">` are unreliable in jsdom (Ctrl+A may not select; clearing may not propagate). `fireEvent.change` directly dispatches the React synthetic change event reliably.
