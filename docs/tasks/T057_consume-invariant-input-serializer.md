# T057 — Invariante consumido==solicitado y serializer de entrada de consumo

## Context

> **Anclajes actualizados 2026-11-07** (revisión de vigencia, `INDEX.md`): los números de línea apuntan a `main` en `ab5f1ba`. Las tareas anteriores de la serie los volverán a mover; anclar por nombre de función.

Hallazgos C1 y C3 de `docs/plans/technical-review.md` (el rojo de integridad):
`Stock.consume_lots` consume menos de lo pedido en silencio cuando el stock no
alcanza — tanto en FEFO (el bucle termina sin error) como en selección
explícita (`min(lot.quantity, qty)`) — y `StockConsumption`/`RoutineEntry`
registran la cantidad **solicitada**, no la consumida: la auditoría miente.
Además `lot_selections` admite `lot_id` duplicados y la cantidad se valida a
mano en la vista. Plan: `docs/plans/technical-review-remediation.md`, oleada B.

**Dependencies**: T056 (excepciones de dominio y handler).

## Objective

Un consumo que no puede satisfacerse íntegramente falla con
`InsufficientStock` (→ 422 vía handler de T056) y hace rollback; ninguna fila
de auditoría puede registrar más de lo realmente descontado. La entrada de
`consume` y `log` se valida con un serializer único.

## Step 1 — Invariante en `Stock.consume_lots`

En `backend/apps/routines/models.py`, al final de ambos caminos (FEFO y
explícito), antes de `return`:

```python
consumed_total = sum(c["quantity"] for c in consumed_lots)
if consumed_total != quantity:
    raise InsufficientStock(requested=quantity, available=consumed_total + <resto disponible>)
```

Para `available` usar la cantidad realmente consumible al inicio de la
operación (los lotes están bloqueados con `select_for_update`, el dato es
estable dentro de la transacción). El método está decorado con
`@transaction.atomic`: la excepción revierte los decrementos parciales.

En el camino explícito, además, si `sel["quantity"] > lot.quantity` se lanza
`InsufficientStock` directamente (el `min()` deja de recortar en silencio).

## Step 2 — Rechazar `lot_id` duplicados

En la validación del camino explícito (hoy `models.py:145-149`), detectar
duplicados y lanzar `InvalidLotSelection("Duplicate lot_id in selection.")`.
Nota: esta validación se moverá también al serializer (paso 3); el modelo la
mantiene como última defensa para llamadas programáticas.

## Step 3 — `ConsumeInputSerializer`

En `backend/apps/routines/serializers.py`:

```python
class LotSelectionSerializer(serializers.Serializer):
    lot_id = serializers.IntegerField(min_value=1)
    quantity = serializers.IntegerField(min_value=1)


class ConsumeInputSerializer(serializers.Serializer):
    quantity = serializers.IntegerField(min_value=1, default=1)
    lot_selections = LotSelectionSerializer(many=True, required=False, allow_null=True)
    client_created_at = serializers.DateTimeField(required=False, allow_null=True)

    def validate_client_created_at(self, value):
        return validate_client_created_at(value)

    def validate_lot_selections(self, value):
        # None/[] → FEFO. Duplicados → error.
        ...
```

Usarlo en `StockViewSet.consume` (sustituye el `int(request.data.get(...))`
manual de `views.py:197-201` y el `ClientTimestampInputSerializer` suelto) y
en `RoutineViewSet.log` (que hoy no valida `lot_selections` en absoluto).
`log` no acepta `quantity` (viene de `routine.stock_usage`): usar el
serializer con el campo omitido o un serializer hermano sin `quantity` —
decidir en implementación, sin duplicar la validación de selecciones.

## Step 4 — Tests

Backend (`apps.routines`):

1. FEFO con stock insuficiente → 422, `code=insufficient_stock`, y las
   cantidades de TODOS los lotes quedan como estaban (rollback verificado).
2. Selección explícita pidiendo más que el lote → 422 + rollback.
3. `lot_selections` con `lot_id` duplicado → 400.
4. `quantity=0` y `quantity=-1` en `consume` → 400 (por el serializer, ya no
   por el `if` manual).
5. El pre-check de `log` sigue devolviendo 422 rápido con stock a 0 (sin
   regresión del caso `pain_relief` documentado en `views.py:368-372`).
6. Caso feliz FEFO y explícito: `sum(consumed_lots) == quantity` en la
   respuesta y en la fila de auditoría.

## DoD — Definition of Done

1. Suite backend completa en verde: `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test`.
2. Los 6 tests del paso 4 existen y nombran el invariante (grep de `insufficient` sobre `apps/routines/tests.py` los localiza).
3. No queda ningún `int(request.data.get("quantity"...))` en `views.py`: `grep -n 'request.data.get("quantity"' backend/apps/routines/views.py` vacío.
4. Cobertura backend no baja del gate: la salida de `coverage run manage.py test` + `coverage report` ≥ 95 % (línea `TOTAL`).
5. `ruff check .` limpio.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests backend | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.routines 2>&1 \| tail -5` | `routines_tests.txt` | "OK", 0 failures |
| 2 | Suite completa | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test 2>&1 \| tail -5` | `backend_tests.txt` | "OK", 0 failures |
| 3 | Rollback verificado | Test específico con salida verbose: `... manage.py test apps.routines -v 2 2>&1 \| grep -i insufficient` | `invariant_tests.txt` | Los tests del invariante listados como ok |
| 4 | Cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec backend sh -c "coverage run manage.py test && coverage report" 2>&1 \| tail -3` | `coverage.txt` | TOTAL ≥ 95% |

## Files to create/modify

| File | Action |
|------|--------|
| `backend/apps/routines/models.py` | MODIFY (invariante en `consume_lots`) |
| `backend/apps/routines/serializers.py` | MODIFY (`ConsumeInputSerializer`) |
| `backend/apps/routines/views.py` | MODIFY (`consume` y `log` usan el serializer) |
| `backend/apps/routines/tests.py` | MODIFY |

## Execution evidence

**Date**: 2026-11-09
**Branch**: `fix/consume-invariant` (from `main` at `1b22da2`)

**Modified files**:
- `backend/apps/routines/models.py` — `consume_lots`: shared post-condition `sum(consumed) == quantity` → `InsufficientStock` (FEFO falls short); explicit path raises `InsufficientStock` when a selection exceeds its lot (the silent `min()` clip is gone); rejects duplicate `lot_id` and negative selection quantities with `InvalidLotSelection`. Docstring states the invariant.
- `backend/apps/routines/serializers.py` — `LotSelectionSerializer`, `LogInputSerializer` (lot_selections + client_created_at; `[]`/None → FEFO; duplicates → 400) and `ConsumeInputSerializer(LogInputSerializer)` adding `quantity` (`min_value=1`, `default=1`). Replaces `ClientTimestampInputSerializer`. Removed `StockLotSerializer.validate_quantity` (dead: the model field's `MinValueValidator(0)` rejects first).
- `backend/apps/routines/views.py` — `consume` and `log` validate their body through the serializers; the manual `int(request.data.get("quantity"))` is gone. `entries` action: dropped the unreachable non-paginated fallback.
- `backend/apps/routines/tests.py` — 21 new tests, 4 strengthened (see below); the old `test_consume_lots_fefo_partial` asserted the bug and was replaced.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | `apps.routines` tests | `docs/tasks/evidence/T057/routines_tests.txt` | PASS — Ran 428, OK |
| 2 | Full backend suite | `docs/tasks/evidence/T057/backend_tests.txt` | PASS — Ran 790, OK |
| 3 | Invariant tests (grep `insufficient`, `-v 2`) | `docs/tasks/evidence/T057/invariant_tests.txt` | PASS — 10 tests, all `ok` |
| 4 | Coverage | `docs/tasks/evidence/T057/coverage.txt` | PASS — TOTAL 99 %; models/serializers/views/exceptions 100 % (Miss 0) |
| 5 | `ruff check` + `ruff format --check` | `docs/tasks/evidence/T057/ruff.txt` | PASS |
| 6 | No `request.data.get("quantity"` in views | `docs/tasks/evidence/T057/grep_quantity.txt` | PASS — no match (exit 1) |
| 7 | Mutation: each new guard removed in turn | `docs/tasks/evidence/T057/mutation.txt` | PASS — 5/5 mutants killed |
| 8 | E2E `chromium-dev` (`--retries=0`) | `docs/tasks/evidence/T057/e2e.txt` | PASS — 106 passed |

Step-4 test map:
1. FEFO insufficient → 422 + rollback: `test_consume_fefo_insufficient_stock_returns_422_and_rolls_back`, `test_consume_lots_fefo_insufficient_raises_and_rolls_back`.
2. Explicit over-lot → 422 + rollback: `test_consume_explicit_selection_insufficient_lot_returns_422_and_rolls_back`, `test_log_explicit_selection_insufficient_lot_returns_422_and_rolls_back` (also proves the RoutineEntry is rolled back), `test_consume_lots_explicit_insufficient_lot_raises_and_rolls_back`.
3. Duplicate `lot_id` → 400: `test_consume_duplicate_lot_id_returns_400`, `test_log_duplicate_lot_id_returns_400`, `ConsumeInputSerializerTest.test_duplicate_lot_id_is_rejected_before_the_model`, `test_consume_lots_duplicate_lot_id_raises`.
4. `quantity=0` / `-1` → 400 with the serializer's message: `test_consume_zero_quantity_returns_400`, `test_consume_negative_quantity_returns_400` (+ non-integer, default 1).
5. `log` pre-check still 422 at stock 0: `test_log_precheck_refuses_insufficient_when_stock_is_zero` (now asserts the exact body), `test_log_refuses_when_stock_insufficient`.
6. Happy paths, `sum(consumed_lots) == quantity` in response and audit row: `test_consume_fefo_audit_records_exactly_requested_not_insufficient`, `test_consume_explicit_audit_records_exactly_requested_not_insufficient`, `test_log_fefo_entry_records_exactly_stock_usage_not_insufficient`.

### Design decisions

- **One post-condition, not two pre-checks.** The `consumed_total != quantity` check sits once at the end of `consume_lots`. Only FEFO can reach it short (the explicit path raises per lot first), and FEFO has walked every lot by then, so `available = consumed_total` is exact. `@transaction.atomic` reverts the partial decrements, including the `delete_empty_lot` deletions.
- **Explicit over-lot reports the lot, not the stock**: `required`/`available` are the selection's quantity and that lot's quantity (e.g. 3 vs 1). That is the number the user can act on in the lot picker.
- **Serializer hierarchy instead of a sibling**: `ConsumeInputSerializer` extends `LogInputSerializer` with `quantity`, so selection validation lives in one place. `log` ignores a `quantity` in the body (tested).
- **`lot_selections: []` now means FEFO** (spec: "None/[] → FEFO"). Before, `[]` reached the explicit path and failed with "Total quantity must equal quantity." The frontend never sends `[]` for an explicit pick.
- **Model keeps its own duplicate and negative checks** as the last defence for programmatic callers. Without the negative check, `[{a: 3}, {b: -1}]` sums to 2 and would have taken 3 from `a`.
- **Error shape for a bad nested item**: DRF keys a nested list's errors by index (`{"lot_selections": {"0": {"quantity": [...]}}}`). No client reads it; T058 handles the 422.
- **Scope extras, for the 100 % coverage gate on the modified files**: the dead `StockLotSerializer.validate_quantity` and the unreachable non-paginated `entries` fallback were removed; the untested `?routine=` filter on `/api/entries/` got `test_list_filters_by_routine`.

## Code Review — APPROVED

**Date**: 2026-11-09

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | Backend lint | `docs/tasks/evidence/T057/qa/ruff_check.txt` | PASS — All checks passed |
| 2 | Backend format | `docs/tasks/evidence/T057/qa/ruff_format.txt` | PASS — 91 files already formatted |
| 3 | Frontend lint | `docs/tasks/evidence/T057/qa/eslint.txt` | PASS — exit 0 (no frontend change) |
| 4 | Frontend format | `docs/tasks/evidence/T057/qa/prettier.txt` | PASS |
| 5 | `apps.routines` tests | `docs/tasks/evidence/T057/qa/unit_routines.txt` | PASS — Ran 428, OK |
| 6 | Frontend coverage | — | N/A — no frontend file modified |
| 7 | Backend coverage, `apps/routines/*` | `docs/tasks/evidence/T057/qa/coverage_backend.txt` | PASS — 919 stmts, Miss 0 (100 %) |
| 7b | DoD 4: global coverage gate | `docs/tasks/evidence/T057/qa/coverage_total.txt` | PASS — TOTAL 99 % (≥ 95) |
| 8 | Backend full suite | `docs/tasks/evidence/T057/qa/backend_full.txt` | PASS — Ran 790, OK |
| 9 | Frontend full suite | `docs/tasks/evidence/T057/qa/frontend_full.txt` | PASS — 1914 passed |
| 10 | E2E, both projects, `--retries=0` | `docs/tasks/evidence/T057/qa/e2e.txt` | PASS — 127 passed (see note) |
| 11 | DoD 2: invariant tests named `insufficient` | `docs/tasks/evidence/T057/qa/dod_grep_insufficient.txt` | PASS — 10 tests |
| 12 | DoD 3: no `request.data.get("quantity"` in views | `docs/tasks/evidence/T057/qa/dod_grep_quantity.txt` | PASS — grep exit 1 |
| 13 | Live probe (APIClient on the dev DB, rolled back) | `docs/tasks/evidence/T057/qa/dod_http_probe.txt` | PASS — FEFO 5/2 → 422 (5, 2); explicit 3/2 → 422; duplicate → 400; qty 0/-1 → 400; lot still 2 and 0 consumptions after the failures; happy path audit `quantity == sum(consumed_lots) == 2`; probe stock left: 0 |
| 14 | Scope (steps 1–4) | — | PASS |
| 15 | Code review | — | PASS |

### Observations

- **E2E note**: the first QA run passed `-e BASE_URL=http://localhost:15173`. `playwright.config.js` lets `BASE_URL` override the baseURL of *both* projects, so `csp.spec.js` (preview) hit the dev server, which sends no CSP: 1 failed / 126 passed. Root cause was the invocation, not the code (40/40 green in isolation against 14173). The valid run, with no `BASE_URL`, went 127/127. Recorded in MEMORY.md.
- `consume_lots` has exactly two callers (`StockViewSet.consume`, `RoutineViewSet.log`); no seed or reconcile path relied on the old partial FEFO behaviour.
- The single post-condition plus per-lot raise is lean, and dev-3-run's mutation run shows each guard is load-bearing (5/5 killed).
- Out-of-scope changes are small and justified by the 100 % gate on modified files: the dead `StockLotSerializer.validate_quantity` (the model's `MinValueValidator(0)` already rejects negatives; test now pins the exact message) and the unreachable non-paginated `entries` branch.
- Behaviour visible to clients, for T058: a consume or log that used to "succeed" partially now gets a 422 with `code=insufficient_stock`. For explicit selections, `required`/`available` refer to the lot, not the stock. An offline-queue replay against stock that shrank meanwhile will now hit this 422; T058 owns the UI.
