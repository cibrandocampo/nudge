# T010 — Backend: tests para lógica de fases (model + serializer)

## Context

Con el modelo (T008) y el serializer (T009) implementados, este task añade tests
exhaustivos para la lógica de fases. Se prueban `next_due_at()` con diferentes
combinaciones de fases y conteos, y la validación del serializer para estructuras
inválidas.

Plan: `docs/plans/dynamic-interval-phases.md`

**Dependencies**: T008, T009.

## Objective

Añadir una clase `RoutineIntervalPhasesTest` en `tests.py` que cubra todos los
caminos de `next_due_at()` con fases, y una clase `IntervalPhasesSerializerTest`
que cubra todos los casos de validación del campo `interval_phases`.

## Step 1 — Añadir `RoutineIntervalPhasesTest`

En `backend/apps/routines/tests.py`, añadir una nueva clase de tests después de
`RoutineModelTest` (línea ~287). Casos mínimos a cubrir:

```python
class RoutineIntervalPhasesTest(TestCase):
    """Tests for next_due_at() with interval_phases."""

    def setUp(self):
        # Create user and routine with 2 phases:
        # Phase 1: count=4, interval_hours=360 (15 days)
        # Phase 2: interval_hours=720 (30 days, indefinite)
        ...

    def test_no_phases_uses_interval_hours(self):
        # routine.interval_phases = None → uses interval_hours as before
        ...

    def test_first_phase_used_for_first_entries(self):
        # 0 entries logged → next uses phase 1 interval (360h)
        # after 1 entry → still phase 1
        # after 3 entries → still phase 1 (count=4, so entries 0-3 are phase 1)
        ...

    def test_last_phase_used_after_phases_exhausted(self):
        # after 4 entries → phase 2 interval (720h)
        # after 100 entries → still phase 2 (last phase repeats)
        ...

    def test_boundary_transition_between_phases(self):
        # exactly at phase boundary: entry_count == sum of previous counts
        # should use the NEXT phase
        ...

    def test_never_logged_returns_none_with_phases(self):
        # no entries → next_due_at() returns None (same as fixed interval)
        ...

    def test_three_phase_routine(self):
        # 3 phases: count=2 (100h), count=3 (200h), indefinite (300h)
        # entry_count=0,1 → 100h; 2,3,4 → 200h; 5+ → 300h
        ...

    def test_entry_count_cache_used(self):
        # Calling next_due_at() twice does not hit DB twice for count
        # (set _prefetched_entries manually and assert count() not called)
        ...
```

Crear las entradas usando `RoutineEntry.objects.create(routine=routine, ...)`.
Controlar `entry_count()` simulando `_prefetched_entries` donde sea necesario.

## Step 2 — Añadir `IntervalPhasesSerializerTest`

Añadir después de `RoutineIntervalPhasesTest`. Casos de validación a cubrir:

- `interval_phases=None` → válido (campo nulo).
- Lista con 2 fases válidas → válido.
- Lista con 1 sola fase → inválido (ValidationError).
- Última fase con `count` → inválido.
- Fase intermedia sin `count` → inválido.
- Fase con `interval_hours=0` → inválido.
- Fase con `count=0` → inválido.
- Fase sin `interval_hours` → inválido.
- `interval_phases=[]` → inválido (lista vacía).

Usar `RoutineSerializer` directamente con datos de prueba (no necesita APITestCase).

## Step 3 — Ejecutar y verificar

```bash
docker compose --env-file .env -f dev/docker-compose.yml exec backend \
    python manage.py test apps.routines.tests.RoutineIntervalPhasesTest \
    apps.routines.tests.IntervalPhasesSerializerTest -v 2
```

Todos los tests deben pasar en verde. Si algún test falla, diagnosticar si el problema
está en el test o en la implementación — y corregir la implementación, nunca debilitar
el test.

## DoD — Definition of Done

1. `RoutineIntervalPhasesTest` contiene al menos 7 tests, todos en verde.
2. `IntervalPhasesSerializerTest` contiene al menos 9 tests de validación, todos en verde.
3. La suite completa de `apps.routines` pasa sin regresiones.
4. Sin `test.skip`, `@skip`, ni assertions debilitadas (`assertIsNotNone` en lugar de valores concretos).

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests de fases | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.routines.tests.RoutineIntervalPhasesTest apps.routines.tests.IntervalPhasesSerializerTest -v 2 2>&1` | `phase_tests.txt` | "OK" en output, 0 failures, ≥ 16 tests |
| 2 | Suite completa | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.routines 2>&1` | `full_backend_tests.txt` | "OK" en output, 0 failures |

## Files to create/modify

| File | Action |
|------|--------|
| `backend/apps/routines/tests.py` | MODIFY |

## Execution evidence

**Date**: 2026-06-22
**Modified files**:
- `backend/apps/routines/tests.py` — added `RoutineIntervalPhasesTest` (10 tests) and `IntervalPhasesSerializerTest` (12 tests)

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | New phase tests (22 total) | `docs/tasks/evidence/T010/phase_tests.txt` | PASS — 22 tests, 0 failures |
| 2 | Full routines suite | `docs/tasks/evidence/T010/full_backend_tests.txt` | PASS — 353 tests, 0 failures |

### Design decisions

- `_clear_cache()` helper deletes `_last_entry_cache` and `_entry_count_cache` from the routine object between assertions within the same test, avoiding stale state when adding entries mid-test.
- `test_entry_count_cache_bypasses_db` uses `assertNumQueries(0)` to prove that `_prefetched_entries` prevents a DB `COUNT(*)` — the only way to verify caching definitively.
- `test_empty_interval_phases_falls_back_to_interval_hours` confirms the `if not self.interval_phases` guard handles `[]` (falsy list) the same as `None`.
- `_assert_invalid` helper checks both that `is_valid()` returns False AND that `"interval_phases"` is the errored field, with an optional substring check on the message.
