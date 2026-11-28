# T124 — Backend: orden de consumo, nada caducado y cuándo hay elección

## Context

Plan: [docs/plans/consume-stock-rules-and-swipe.md](../plans/consume-stock-rules-and-swipe.md),
fase 1, secciones «One consumption order, everywhere», «When to ask» y
«Refusals».

Hoy el backend consume lo que no debe:

- `Stock.consume_lots` (`backend/apps/routines/models.py`), rama FEFO: filtra
  solo `quantity > 0` y ordena por
  `F("expiry_date").asc(nulls_last=True), "created_at"`. **Coge primero un lote
  caducado.**
- La rama de selección explícita acepta un lote caducado sin más.
- `RoutineViewSet.log` (`backend/apps/routines/views.py`) comprueba antes de
  registrar que `routine.stock.quantity >= stock_usage`; `quantity` **incluye**
  las unidades caducadas.
- `requires_lot_selection` (en `StockSerializer` y `RoutineSerializer`,
  `backend/apps/routines/serializers.py`) es «hay algún lote con número y
  cantidad», aunque haya un solo lote y no haya nada que elegir.

El caso que la interfaz no ve es el **stock mixto**: un lote caducado y otros
vigentes. La UI muestra `quantity_available` (sin caducados) y deja confirmar
la rutina, y el backend registra la unidad caducada.

Reglas confirmadas por el usuario: **nunca** se consume un lote caducado (ni
FEFO, ni selección explícita, ni API); dentro de un lote se abre **primero la
caja empezada**; solo se pregunta cuando hay **más de un lote consumible**.

**Dependencies**: None.

## Objective

Al terminar, el backend consume siempre en el **orden de consumo** del plan,
nunca un lote caducado; una selección explícita de un lote caducado se rechaza
con `422 lot_expired`; `InsufficientStock` cuenta solo unidades consumibles; la
comprobación previa de `log` usa `quantity_available`; y
`requires_lot_selection` significa «hay más de un grupo de lote consumible».

## Step 1 — Orden de consumo

Un método de `Stock`, por ejemplo `consumable_lots()`, que devuelve el queryset
de lotes consumibles en orden:

1. **Fuera**: `quantity == 0` y `expiry_date <= date.today()` (el mismo criterio
   de «caducado» que `quantity_available`: un lote que caduca hoy ya no vale);
2. `expiry_date` ascendente, sin caducidad al final;
3. `lot_number` ascendente;
4. `quantity` ascendente — la caja empezada antes que una llena;
5. `created_at` ascendente.

La rama FEFO de `consume_lots` lo usa (con `select_for_update()`). Documenta el
orden en el docstring del método: es la regla que el frontend replica (T125).

## Step 2 — Selección explícita de un lote caducado

- Nueva excepción de dominio `LotExpired(lot_ids)` en
  `backend/apps/routines/exceptions.py`, en el estilo de `LotUnavailable`.
- En la rama de selección, después de comprobar los ids inválidos (400) y los
  que ya no existen (`LotUnavailable`), si alguno de los lotes seleccionados con
  cantidad > 0 tiene `expiry_date <= today` → `LotExpired` con esos ids.
- `apps/core/exception_handler.py`: `LotExpired` →
  **422** `{"detail": "Lot expired.", "code": "lot_expired", "lot_ids": [...]}`,
  con `set_rollback()` como los demás.
- Actualiza el docstring de `consume_lots` («Raises»).

## Step 3 — `InsufficientStock` y la comprobación de `log`

- FEFO sin unidades suficientes: `InsufficientStock(requested, available)` con
  `available` = unidades **consumibles** (lo que la rama ya recorrió es
  exactamente eso tras el Step 1). Un stock con solo caducados responde
  `available: 0`.
- `RoutineViewSet.log`: la comprobación previa usa
  `routine.stock.quantity_available` en vez de `quantity`, y devuelve ese número
  como `available`.

## Step 4 — `requires_lot_selection`

En los dos serializers, `requires_lot_selection` pasa a ser: **más de un grupo
consumible**, agrupando los lotes consumibles por `(lot_number, expiry_date)`.

- Aprovecha el prefetch de `lots` cuando existe (como hoy) para no añadir
  consultas: el presupuesto `BUDGET_STOCK_LIST = 8` y el de rutinas no cambian.
- Escribe la regla en un único sitio (una función o método de `Stock`) que
  usen los dos serializers.
- Un stock sin números de lote pero con dos caducidades vigentes **sí** tiene
  elección (la fecha va impresa en la unidad).

## Step 5 — Tests (`backend/apps/routines/tests.py`)

Un concepto por test:

- **Orden**: caducado excluido; sin caducidad al final; dos caducidades; mismo
  lote con una caja empezada y otra llena → la empezada; empate → `created_at`;
  dos lotes con la misma caducidad → por `lot_number`.
- **Stock mixto**: un lote caducado y uno vigente; FEFO de 1 unidad consume el
  vigente y deja el caducado intacto (el caso que hoy falla: comprueba que el
  test falla con el código anterior).
- **Solo caducados**: `consume` → 422 `insufficient_stock`, `available: 0`; la
  rutina → 422 en la comprobación previa con `available: 0`.
- **Selección de un caducado** → 422 `lot_expired` con sus `lot_ids`; nada se
  descuenta (atómico).
- **Lote que caduca hoy** cuenta como caducado.
- **`requires_lot_selection`**: un grupo → `false`; dos grupos → `true`; un
  grupo vigente + uno caducado → `false`; dos cajas del mismo lote → `false`;
  en el stock y en la rutina.
- **Presupuestos**: los tests de `QueryBudgetTests` siguen en verde sin cambiar
  sus constantes.
- Revisa los tests existentes que asumían el orden anterior o consumir un
  caducado: diagnostica cada fallo; solo se ajustan si dependían de la regla
  que cambia, y el ajuste se explica en la evidencia.

## DoD — Definition of Done

1. Tests en verde:
   `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.routines apps.core`
2. Suite backend completa en verde y cobertura global ≥ 95 %; los ficheros
   tocados sin líneas nuevas descubiertas.
3. Ruff limpio; sin migraciones pendientes (no hay cambio de modelo).
4. `grep -n '"created_at")' backend/apps/routines/models.py` ya no muestra el
   orden FEFO antiguo (`order_by(F("expiry_date").asc(nulls_last=True), "created_at")`).
5. Comprobación en dev, en el shell de Django, sobre una transacción que se
   deshace: un stock con un lote caducado y uno vigente; `consume_lots(1)`
   descuenta el vigente; una selección del caducado lanza `LotExpired`.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests | Comando del DoD 1 `2>&1 \| grep -E "^Ran \|^OK\|^FAILED\|^(FAIL\|ERROR):"` | `evidence/T124/tests.txt` | OK, 0 failures |
| 2 | Suite + cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec backend sh -c "coverage run manage.py test; coverage report" 2>&1 \| tail -5` | `evidence/T124/coverage.txt` | 0 failed, TOTAL ≥ 95 % |
| 3 | Ruff + migraciones | `docker compose --env-file .env -f dev/docker-compose.yml exec backend sh -c "ruff check . && ruff format --check . && python manage.py makemigrations --check --dry-run" 2>&1` | `evidence/T124/lint_migrations.txt` | exit 0 |
| 4 | Orden antiguo eliminado | grep del DoD 4 | `evidence/T124/old_order.txt` | sin el `order_by` antiguo |
| 5 | Stock mixto en dev | Script del DoD 5 en `manage.py shell` | `evidence/T124/mixed_stock.txt` | vigente descontado; `LotExpired` al seleccionar el caducado |

## Files to create/modify

| File | Action |
|------|--------|
| `backend/apps/routines/models.py` | MODIFY |
| `backend/apps/routines/exceptions.py` | MODIFY |
| `backend/apps/core/exception_handler.py` | MODIFY |
| `backend/apps/routines/serializers.py` | MODIFY |
| `backend/apps/routines/views.py` | MODIFY (comprobación previa de `log`) |
| `backend/apps/routines/tests.py` | MODIFY |
| `backend/apps/core/tests.py` | MODIFY (si el handler tiene sus tests ahí) |

## Execution evidence

**Date**: 2026-11-20
**Modified files**:
- `backend/apps/routines/models.py` — `Stock.consumable_lots()` (THE consumption order, documented in its docstring: out = empty or expiry ≤ today; then expiry asc nulls last, `lot_number`, `quantity` (opened box first), `created_at`); `Stock.has_lot_choice()` (more than one consumable `(lot_number, expiry_date)` group, prefetch-aware); `consume_lots`: automatic branch walks `consumable_lots().select_for_update()`, selection branch raises `LotExpired` for picked (qty > 0) lots expiring today or earlier; docstrings (`consume_lots` Raises, `StockLot`).
- `backend/apps/routines/exceptions.py` — `LotExpired(lot_ids)`.
- `backend/apps/core/exception_handler.py` — `LotExpired` → 422 `{"detail": "Lot expired.", "code": "lot_expired", "lot_ids": [...]}` with `set_rollback()`.
- `backend/apps/routines/serializers.py` — both `get_requires_lot_selection` call `Stock.has_lot_choice()` (one rule, one place); field doc updated.
- `backend/apps/routines/views.py` — `log` pre-check compares `quantity_available` and reports it as `available`.
- `backend/apps/routines/tests.py` — new classes `ConsumptionOrderTests` (8), `ExpiredLotConsumptionTests` (4), `ExpiredLotApiTests` (3), `RequiresLotSelectionTests` (6, stock + routine each), `HasLotChoicePathsTests` (1); adjusted tests below.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | `test apps.routines apps.core`: Ran 581, OK | `docs/tasks/evidence/T124/tests.txt` | PASS |
| 2 | Full suite under coverage: Ran 1151, OK; TOTAL 99 %; the 5 touched files 100 % (0 missing) | `docs/tasks/evidence/T124/coverage.txt` | PASS |
| 3 | Ruff check + format clean; `makemigrations --check` → No changes detected; exit 0 | `docs/tasks/evidence/T124/lint_migrations.txt` | PASS |
| 4 | Old FEFO `order_by(..., "created_at")` gone from `models.py` and the app (grep exit 1) | `docs/tasks/evidence/T124/old_order.txt` | PASS |
| 5 | Dev shell, rolled-back transaction: mixed stock → `consume_lots(1)` takes NEW (5→4), OLD (expired) stays 5; selecting OLD → `LotExpired [id]`; nothing left in the DB | `docs/tasks/evidence/T124/mixed_stock.txt` | PASS |
| + | The mixed-stock test fails with `models.py` at HEAD (`(4, 5) != (5, 4)`: the expired lot was consumed) and passes with the new one | `docs/tasks/evidence/T124/old_code_fails.txt` | PASS |

`QueryBudgetTests` constants unchanged and green (`has_lot_choice` uses the `lots` prefetch).

### Existing tests adjusted (diagnosed one by one)

- `StockConsumeLotsMethodTests` (5 failures: `with_valid_selections`, `skips_zero_qty_in_selections`, `explicit_insufficient_lot_raises_and_rolls_back`, `fefo_fallback`, `fefo_insufficient_raises_and_rolls_back`): **test bug exposed by the rule**. `setUp` hardcoded `lot1` expiring `2026-06-01` — already past (today 2026-11-20) — and `lot2` `2026-12-31` (six weeks away). They passed only because an expired lot used to be consumed. Their intent (earlier expiry first, selections, rollback) has nothing to do with expiry, so the dates became `today + 30` / `today + 60` and the one ISO assertion reads `lot1.expiry_date`; assertions otherwise unchanged.
- `StockConsumeTest.test_requires_lot_selection_true_with_named_lot` → `..._true_with_two_named_lots`, and `RoutineViewSetTest.test_requires_lot_selection_true`: they encoded the rule that changes («one numbered lot → true»). Now two lots → true; the one-lot case is `RequiresLotSelectionTests.test_one_lot_is_no_choice` (false).

### Design decisions

- **"Expired" = `expiry_date <= date.today()`**, the same server-date rule as `quantity_available`, so the 422s and the figure the UI shows always agree.
- **`LotExpired` only for units actually taken** (selection quantity > 0): a zero line naming an expired lot is ignored like any zero line, not refused.
- **Refuse, don't redirect** a selection of an expired lot: the user picked that box; silently consuming another would break the audit trail. 422 (not 409) like `lot_unavailable`, so the offline queue does not retry it.
- **`has_lot_choice` query path** uses an unordered queryset: an `ORDER BY` would add its columns to the `DISTINCT` and count boxes instead of groups.
- `StockLot.Meta.ordering` (listing order) left as is; the consumption order lives only in `consumable_lots`, which T125 replicates on the client.
