# T008 — Backend: model `interval_phases` + migración + lógica `next_due_at()`

## Context

Las rutinas actualmente usan un único `interval_hours` fijo. Para soportar tratamientos
multifase (ej. IPL: 4 sesiones cada 15 días, luego mensual), se necesita un campo opcional
`interval_phases` que describa una lista ordenada de fases. Este task cubre el modelo,
la migración y la lógica de scheduling en `next_due_at()`.

Plan: `docs/plans/dynamic-interval-phases.md`

**Dependencies**: None.

## Objective

Añadir `interval_phases` (JSONField nullable) a `Routine`, generar la migración, e
implementar la lógica de fases en `next_due_at()` con caching del conteo de entradas.
Las rutinas existentes (sin fases) deben continuar funcionando sin cambios.

## Step 1 — Añadir el campo `interval_phases` al modelo

En `backend/apps/routines/models.py`, dentro de la clase `Routine`, añadir el campo
después de `interval_hours` (línea ~310):

```python
interval_phases = models.JSONField(
    null=True,
    blank=True,
    default=None,
    help_text=(
        "Optional ordered list of interval phases. "
        "Each phase (except the last) must have 'count' (int ≥ 1) and 'interval_hours' (int ≥ 1). "
        "The last phase has only 'interval_hours' and repeats indefinitely. "
        "When null, interval_hours is used (fixed schedule)."
    ),
)
```

## Step 2 — Añadir caching del conteo de entradas

En el método `last_entry()` (línea ~363) existe `_last_entry_cache`. Añadir un método
`entry_count()` con el mismo patrón de caching justo después de `last_entry()`:

```python
def entry_count(self):
    if not hasattr(self, "_entry_count_cache"):
        if hasattr(self, "_prefetched_entries"):
            self._entry_count_cache = len(self._prefetched_entries)
        else:
            self._entry_count_cache = self.entries.count()
    return self._entry_count_cache
```

Nota: `_prefetched_entries` es una lista ya en memoria (usada también en `last_entry()`),
por lo que `len()` no genera queries adicionales en el dashboard.

## Step 3 — Actualizar `next_due_at()` para soportar fases

Reemplazar el cuerpo de `next_due_at()` (línea ~371) para que cuando `interval_phases`
esté definido use la lógica de fases:

```python
def next_due_at(self):
    last = self.last_entry()
    if last is None:
        return None

    if not self.interval_phases:
        return last.effective_created_at + timedelta(hours=self.interval_hours)

    # Phase-based scheduling: find which phase the next entry falls in
    remaining = self.entry_count()
    phase = self.interval_phases[-1]  # default: last (indefinite) phase
    for p in self.interval_phases[:-1]:
        if remaining < p["count"]:
            phase = p
            break
        remaining -= p["count"]

    return last.effective_created_at + timedelta(hours=phase["interval_hours"])
```

## Step 4 — Generar y aplicar la migración

```bash
docker compose --env-file .env -f dev/docker-compose.yml exec backend \
    python manage.py makemigrations routines --name add_interval_phases

docker compose --env-file .env -f dev/docker-compose.yml exec backend \
    python manage.py migrate
```

Verificar que el archivo de migración generado solo añade el campo `interval_phases`
y no toca ningún dato existente.

## DoD — Definition of Done

1. El campo `interval_phases` existe en el modelo y la migración aplica sin errores.
2. `entry_count()` devuelve el número correcto de entradas (testable manualmente).
3. `next_due_at()` con `interval_phases=None` devuelve el mismo resultado que antes.
4. `next_due_at()` con fases devuelve el intervalo de la fase correcta según el conteo.
5. Los tests de backend existentes siguen pasando sin modificaciones.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Migración aplica | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py migrate 2>&1` | `migrate.txt` | "No migrations to apply" o "OK" |
| 2 | Tests existentes pasan | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.routines.tests.RoutineModelTest 2>&1` | `model_tests.txt` | "OK" en output, 0 failures |

## Files to create/modify

| File | Action |
|------|--------|
| `backend/apps/routines/models.py` | MODIFY |
| `backend/apps/routines/migrations/XXXX_add_interval_phases.py` | CREATE (auto-generated) |

## Execution evidence

**Date**: 2026-06-19
**Modified files**:
- `backend/apps/routines/models.py` — added `interval_phases` JSONField, `entry_count()` method, updated `next_due_at()`
- `backend/apps/routines/migrations/0014_add_interval_phases.py` — auto-generated (AddField only, no data migration)

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Migration generated and applied | `docs/tasks/evidence/T008/migrate.txt` | PASS — `Applying routines.0014_add_interval_phases... OK` |
| 2 | RoutineModelTest suite | `docs/tasks/evidence/T008/model_tests.txt` | PASS — 13 tests, 0 failures |

### Design decisions

- `entry_count()` uses `_prefetched_entries` (list already in memory) when available, avoiding an extra COUNT query in the dashboard path. Falls back to `self.entries.count()` for direct model access.
- `next_due_at()` uses `if not self.interval_phases` (falsy check) so both `None` and `[]` fall through to the fixed `interval_hours` path — defensive against accidental empty list.
- The loop walks `interval_phases[:-1]` and defaults `phase` to `interval_phases[-1]` before the loop, so the last phase is always used when all earlier phases are exhausted.
