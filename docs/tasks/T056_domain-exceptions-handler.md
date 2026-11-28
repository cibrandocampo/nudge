# T056 — Excepciones de dominio y exception handler DRF

## Context

> **Anclajes actualizados 2026-11-07** (revisión de vigencia, `INDEX.md`): los números de línea apuntan a `main` en `ab5f1ba`. Las tareas anteriores de la serie los volverán a mover; anclar por nombre de función.

Hallazgo A1 de `docs/plans/technical-review.md`: `backend/apps/routines/models.py`
importa `rest_framework.serializers` (línea 11) y `Stock.consume_lots` lanza
`serializers.ValidationError` desde la capa de dominio. El modelo conoce el
framework HTTP y no es reutilizable desde comandos o tareas Celery sin
arrastrar semántica DRF. Plan: `docs/plans/technical-review-remediation.md`,
oleada B. Esta tarea crea la infraestructura de excepciones; T057 la usa para
el invariante de consumo.

**Dependencies**: None.

## Objective

Existe `apps/routines/exceptions.py` con excepciones de dominio puras, un
exception handler de DRF las traduce a respuestas HTTP, y `models.py` ya no
importa nada de `rest_framework`.

## Step 1 — Crear las excepciones de dominio

`backend/apps/routines/exceptions.py`:

```python
class DomainError(Exception):
    """Base for routines-domain errors. Framework-free on purpose."""


class InsufficientStock(DomainError):
    def __init__(self, requested: int, available: int):
        self.requested = requested
        self.available = available
        super().__init__(f"Insufficient stock: requested {requested}, available {available}.")


class InvalidLotSelection(DomainError):
    def __init__(self, reason: str):
        self.reason = reason
        super().__init__(reason)
```

## Step 2 — Exception handler DRF

Crear `backend/apps/core/exception_handler.py` con un handler que delega en el
de DRF por defecto y añade la traducción de dominio:

- `InsufficientStock` → **422** con el shape que ya emite el pre-check de
  `RoutineViewSet.log` (`views.py:368-382`), para que el frontend actual lo
  entienda sin cambios:
  `{"detail": "...", "code": "insufficient_stock", "required": e.requested, "available": e.available}`.
- `InvalidLotSelection` → **400** `{"lot_selections": [e.reason]}` (mismo shape
  de error de campo que DRF).

Registrarlo en `REST_FRAMEWORK["EXCEPTION_HANDLER"]` en
`backend/nudge/settings.py` (hoy no hay handler custom; verificado).

## Step 3 — Sustituir los `serializers.ValidationError` de `models.py`

En `Stock.consume_lots` (`models.py:142-149`):

- `"Total quantity must equal quantity."` → `raise InvalidLotSelection(...)`.
- `"One or more lot_ids are invalid."` → `raise InvalidLotSelection(...)`.

Eliminar `from rest_framework import serializers` de `models.py`.
**No cambiar aún la semántica de consumo** (el invariante consumido==pedido es
T057); esta tarea solo cambia el tipo de las excepciones existentes.

## Step 4 — Ajustar tests afectados

Los tests que hoy asertan un 400 por esas dos validaciones deben seguir
pasando: para el caso "total mismatch" y "lot_ids inválidos" la respuesta HTTP
cambia de shape si antes venía envuelta por DRF. Ajustar los asserts al shape
nuevo del handler y añadir tests unitarios directos:

- `consume_lots` con selección malformada lanza `InvalidLotSelection` (sin
  cliente HTTP, test de modelo puro).
- El handler traduce `InsufficientStock(3, 1)` a 422 con `required=3`,
  `available=1` (test de vista mínima o del handler directamente).

## DoD — Definition of Done

1. `grep -n "rest_framework" backend/apps/routines/models.py` no devuelve nada.
2. Suite backend completa en verde: `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test`.
3. Existen tests que cubren: `InvalidLotSelection` desde `consume_lots` (unitario) y la traducción del handler a 400/422.
4. `ruff check .` y `ruff format --check .` limpios (dentro del contenedor backend).

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Sin DRF en models | `grep -c "rest_framework" backend/apps/routines/models.py; echo exit=$?` | `no_drf_in_models.txt` | count 0 / exit 1 |
| 2 | Tests backend | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test 2>&1 \| tail -5` | `backend_tests.txt` | "OK", 0 failures |
| 3 | Lint | `docker compose --env-file .env -f dev/docker-compose.yml exec backend ruff check . 2>&1` | `ruff.txt` | "All checks passed" |

## Files to create/modify

| File | Action |
|------|--------|
| `backend/apps/routines/exceptions.py` | CREATE |
| `backend/apps/core/exception_handler.py` | CREATE |
| `backend/nudge/settings.py` | MODIFY (EXCEPTION_HANDLER) |
| `backend/apps/routines/models.py` | MODIFY |
| `backend/apps/routines/tests.py` | MODIFY |

## Execution evidence

**Date**: 2026-11-08
**Modified files**:
- `backend/apps/routines/exceptions.py` (new): `DomainError`, `InsufficientStock(requested, available)`, `InvalidLotSelection(reason)`. They are framework-free.
- `backend/apps/core/exception_handler.py` (new): the handler translates domain errors to HTTP and delegates everything else to DRF's handler. It calls `set_rollback()` for domain errors, as DRF does for its own.
  - `InsufficientStock` → 422 `{"detail", "code": "insufficient_stock", "required", "available"}`, the same keys as the `RoutineViewSet.log` pre-check.
  - `InvalidLotSelection` → 400 `{"lot_selections": [reason]}`.
- `backend/nudge/settings.py`: `REST_FRAMEWORK["EXCEPTION_HANDLER"]`.
- `backend/apps/routines/models.py`: `consume_lots` raises `InvalidLotSelection` for both validations (same messages), the docstring is updated and `rest_framework` is no longer imported. Consumption semantics are unchanged (that is T057).
- `backend/apps/routines/tests.py`:
  - The two model unit tests now expect `InvalidLotSelection` and its exact `reason`.
  - The four HTTP tests (consume and log, total mismatch and foreign lot) assert the exact body. The log tests also check that the entry was rolled back and that the foreign lot is untouched.
  - New `UserStockPin.__str__` test, the only uncovered line left in `models.py` (from #84).
- `backend/apps/core/tests.py`: new `DomainExceptionHandlerTest`, using a minimal `APIView` dispatched through the real settings. It covers: 422 with `required=3, available=1`; 400 field error; DRF exceptions untouched; an unmapped `DomainError` still raises (no silent response); the handler registered in settings.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | No DRF in `models.py` | `docs/tasks/evidence/T056/no_drf_in_models.txt` | PASS: count 0, exit 1 |
| 2 | Full backend suite | `docs/tasks/evidence/T056/backend_tests.txt` | PASS: 770 tests, OK |
| 3 | Tests for `InvalidLotSelection` from `consume_lots` (unit) and handler translation to 400/422 | `apps/routines/tests.py` `StockConsumeLotsMethodTests`, `apps/core/tests.py` `DomainExceptionHandlerTest` | PASS |
| 4 | `ruff check .` and `ruff format --check .` | `docs/tasks/evidence/T056/ruff.txt` | PASS |
| 5 | Coverage of the modified backend files | `docs/tasks/evidence/T056/backend_tests.txt` | PASS: `exception_handler.py`, `exceptions.py`, `models.py`, `settings.py` at 100% |
| 6 | The tests depend on the handler (mutation: unregister it) | `docs/tasks/evidence/T056/handler_unregistered_mutation.txt` | PASS: 7 tests fail without it |

### Design decisions

- **The `lot_selections` error is now a list.** The DRF `ValidationError({"lot_selections": "msg"})` raised before rendered a bare string, because DRF does not wrap a string nested in a dict (checked in the container). The handler emits `{"lot_selections": ["msg"]}` as the task specifies: DRF's standard field-error shape, the same as a serializer field error. No client reads this body: `grep` of `frontend/src` and `e2e/tests` finds `lot_selections` only in request payloads.
- **E2E not run:** there is no UI change, and no spec drives a malformed lot selection (the UI always sends valid ones). The HTTP contract is pinned by the backend tests above.
- **`InsufficientStock` is defined and mapped but not raised yet;** T057 raises it from the consumption invariant. The 422 detail text is the generic "Insufficient stock." The pre-check in `log` keeps its own response for now; T057/T066 unify them.

## Code Review — APPROVED

**Date**: 2026-11-08

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | Backend lint | `tasks/evidence/T056/qa/ruff_check.txt` | PASS: all checks passed |
| 2 | Backend format | `tasks/evidence/T056/qa/ruff_format.txt` | PASS: 91 files already formatted |
| 3 | Frontend lint | `tasks/evidence/T056/qa/eslint.txt` | PASS: exit 0 (no frontend change) |
| 4 | Frontend format | `tasks/evidence/T056/qa/prettier.txt` | PASS |
| 5 | Targeted unit tests (`apps.core` + `apps.routines`) | `tasks/evidence/T056/qa/unit_core_routines.txt` | PASS: 473 tests, OK |
| 6 | Frontend coverage | — | N/A: no frontend file modified |
| 7 | Backend coverage of the modified files | `tasks/evidence/T056/qa/coverage_backend.txt` | PASS: `exception_handler.py`, `exceptions.py`, `models.py`, `settings.py` with Miss 0 (100%) |
| 8 | Backend full suite | `tasks/evidence/T056/qa/backend_full.txt` | PASS: 770 tests, OK |
| 9 | Frontend full suite | `tasks/evidence/T056/qa/frontend_full.txt` | PASS: 1914/1914 |
| 10 | E2E, both projects, `--retries=0` | `tasks/evidence/T056/qa/e2e.txt` | PASS: 127/127. Run although the change is backend-only, because the handler changes error handling for the whole API |
| 11 | DoD 1: no `rest_framework` in `models.py` (nor in `exceptions.py`) | `tasks/evidence/T056/qa/dod_no_drf_in_models.txt` | PASS: count 0, exit 1 |
| 12 | Scope: steps 1–4 done, every listed file created or modified, consumption semantics untouched (T057) | — | PASS |
| 13 | Code review | — | PASS: no blockers |

### Observations

- The tests are stronger than the task asked for:
  - The HTTP tests pin the exact body and check the rollback (no entry is left, the foreign lot is untouched).
  - The handler tests dispatch through a real `APIView` with the real settings, and prove an unmapped `DomainError` still raises instead of being turned into a misleading response.
  - The mutation evidence from dev-3-run shows 7 tests depend on the handler being registered.
- The `lot_selections` error body changes from a bare string to a list (DRF's standard field-error shape). This is intended and documented; no client reads it, and the frontend maps errors by `code` (`frontend/src/utils/errors.js`).
- **Non-blocking:**
  - `apps.core` now imports from `apps.routines` (the shared app depends on a domain app). That is fine while routines is the only domain with errors. If another app gains domain errors, move `DomainError` to `apps.core` and map by base class.
  - The 422 `detail` ("Insufficient stock.") differs from the `log` pre-check's text. Both carry the same `code`, which is what the frontend reads; T057/T066 unify the two paths.
