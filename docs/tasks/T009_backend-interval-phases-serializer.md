# T009 — Backend: serializer — exponer y validar `interval_phases`

## Context

Con el campo `interval_phases` ya en el modelo (T008), el serializer debe exponerlo
en la API (lectura y escritura) con validación estricta de la estructura. Este task
también actualiza la documentación del serializer para reflejar el nuevo campo.

Plan: `docs/plans/dynamic-interval-phases.md`

**Dependencies**: T008.

## Objective

Añadir `interval_phases` al `RoutineSerializer` como campo de lectura/escritura con
validación completa. Enviar `interval_phases` sobrescribe el scheduling fijo de
`interval_hours`. Las rutinas sin fases (campo null) no se ven afectadas.

## Step 1 — Añadir el campo a la lista `fields`

En `backend/apps/routines/serializers.py`, localizar la clase `RoutineSerializer`
(línea ~477) y su lista `fields` (línea ~543). Añadir `"interval_phases"` junto a
`"interval_hours"`:

```python
fields = [
    ...
    "interval_hours",
    "interval_phases",   # <-- añadir
    ...
]
```

El campo no necesita declararse explícitamente (FlexFieldsModelSerializer lo detecta
del modelo). Solo debe aparecer en la lista `fields`.

## Step 2 — Añadir validación `validate_interval_phases`

Añadir el método de validación dentro de `RoutineSerializer`, junto a los otros
`validate_*` (ej. después de `validate_stock`, línea ~588):

```python
def validate_interval_phases(self, value):
    if value is None:
        return value

    if not isinstance(value, list) or len(value) < 2:
        raise serializers.ValidationError(
            "interval_phases must be a list with at least 2 phases."
        )

    for i, phase in enumerate(value):
        is_last = i == len(value) - 1

        if "interval_hours" not in phase:
            raise serializers.ValidationError(
                f"Phase {i + 1} is missing 'interval_hours'."
            )
        if not isinstance(phase["interval_hours"], int) or phase["interval_hours"] < 1:
            raise serializers.ValidationError(
                f"Phase {i + 1}: 'interval_hours' must be an integer ≥ 1."
            )

        if is_last:
            if "count" in phase:
                raise serializers.ValidationError(
                    "The last phase must not have a 'count' (it repeats indefinitely)."
                )
        else:
            if "count" not in phase:
                raise serializers.ValidationError(
                    f"Phase {i + 1} must have a 'count'."
                )
            if not isinstance(phase["count"], int) or phase["count"] < 1:
                raise serializers.ValidationError(
                    f"Phase {i + 1}: 'count' must be an integer ≥ 1."
                )

    return value
```

## Step 3 — Actualizar el docstring del serializer

En el docstring de `RoutineSerializer` (línea ~477), añadir una línea mencionando
`interval_phases` junto a `interval_hours`:

```
- ``interval_hours`` — recurrence period (fixed schedule, used when interval_phases is null).
- ``interval_phases`` — optional list of phases for dynamic scheduling. When set,
  overrides ``interval_hours`` for next-due-date calculation.
```

## DoD — Definition of Done

1. `GET /api/routines/` incluye `interval_phases` en cada objeto (null para rutinas existentes).
2. `POST /api/routines/` con `interval_phases` válido crea la rutina correctamente.
3. `PATCH /api/routines/{id}/` con `interval_phases: null` elimina las fases.
4. `POST` con estructura inválida (1 sola fase, última con `count`, fase sin `interval_hours`)
   devuelve 400 con mensaje descriptivo.
5. Los tests existentes del serializer siguen pasando.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests serializer existentes | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.routines.tests.RoutineSerializerTest 2>&1` | `serializer_tests.txt` | "OK" en output, 0 failures |
| 2 | Tests suite completa | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.routines 2>&1` | `backend_tests.txt` | "OK" en output, 0 failures |

## Files to create/modify

| File | Action |
|------|--------|
| `backend/apps/routines/serializers.py` | MODIFY |

## Execution evidence

**Date**: 2026-06-22
**Modified files**:
- `backend/apps/routines/serializers.py` — added `"interval_phases"` to `fields` list, added `validate_interval_phases()`, updated docstring

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | RoutineSerializerTest | `docs/tasks/evidence/T009/serializer_tests.txt` | PASS — 11 tests, 0 failures |
| 2 | Full routines suite | `docs/tasks/evidence/T009/backend_tests.txt` | PASS — 331 tests, 0 failures |

### Design decisions

- `interval_phases` is not declared explicitly as a serializer field — `FlexFieldsModelSerializer` picks it up from the model's `JSONField` automatically. Only the `fields` list entry and the `validate_interval_phases()` method are needed.
- Validation uses `isinstance(..., int)` rather than duck-typing to reject booleans (`True`/`False` are `int` subclasses in Python but semantically wrong here — added to T010 test cases).
- `interval_phases` is not added to `read_only_fields`, so it is fully read/write.
