# T128 — Backend: deshacer un consumo de stock

## Context

Plan: [docs/plans/consume-stock-rules-and-swipe.md](../plans/consume-stock-rules-and-swipe.md),
fase 2, sección «Undo for a stock consumption (backend)».

La fase 2 permite consumir una unidad con un gesto, sin diálogo, con un toast
«Deshacer» como red de seguridad (como las rutinas). Hoy un consumo de stock no
se puede deshacer:

- `StockConsumptionViewSet` (`backend/apps/routines/views.py`) solo lista y
  edita notas (`ListModelMixin`, `UpdateModelMixin`, `OptimisticLockingMixin`);
  su queryset son los consumos de stocks propios o compartidos.
- `StockViewSet.consume` crea la `StockConsumption` (con `consumed_lots`, el
  snapshot de lo que se descontó) y responde con el stock
  (`StockSerializer(stock).data`), **sin** el id del consumo.
- `RoutineEntryViewSet.destroy` ya deshace una entrada de rutina devolviendo las
  unidades desde su `consumed_lots`: una fila con `serial_number` vuelve a esa
  caja exacta (o se recrea con su serie); una sin serie vuelve a la fila sin
  serie de ese lote y caducidad, y se recrea si `delete_empty_lot` la borró al
  llegar a 0. `StockConsumption.consumed_lots` tiene la misma forma.

Decisión confirmada: **solo quien hizo el consumo** (`consumed_by`) puede
deshacerlo.

**Dependencies**: T124.

## Objective

Al terminar existe `DELETE /api/stock-consumptions/{id}/`, que solo puede usar
el autor del consumo, devuelve las unidades y borra el consumo de forma
atómica; la lógica de devolución es una función compartida que usan este
endpoint y el deshacer de las rutinas; y `POST /api/stock/{id}/consume/` añade
`consumption_id` a su respuesta.

## Step 1 — Devolución compartida

Extrae el bucle de devolución de `RoutineEntryViewSet.destroy` a una función
(por ejemplo `restore_consumed_lots(stock, consumed_lots)` en
`backend/apps/routines/models.py` junto a `consume_lots`, o en un módulo de
servicios si el app ya tiene uno). Mismo comportamiento exacto, con su
docstring (el criterio de emparejado por serie y por lote+caducidad sin serie,
y la recreación). `RoutineEntryViewSet.destroy` pasa a llamarla.

## Step 2 — `DELETE /api/stock-consumptions/{id}/`

- `StockConsumptionViewSet` gana `destroy` (`DestroyModelMixin` o el método
  explícito).
- Un consumo de un stock que el usuario no ve → `404` (lo da el queryset).
- Un consumo visible pero de otro usuario → `403`
  `{"detail": "Only whoever made this consumption can undo it."}`.
- Dentro de `transaction.atomic()`: `restore_consumed_lots(...)`, borrar el
  consumo y actualizar `stock.updated_at` (`stock.save(update_fields=["updated_at"])`),
  igual que hace `consume`.
- Respuesta `204`.
- `OptimisticLockingMixin`: comprueba si exige `If-Unmodified-Since` en
  `DELETE` para este viewset y decide en consecuencia, documentándolo. Un
  deshacer pulsado segundos después del consumo no debe fallar por la
  precondición del propio consumo; si el mixin lo impediría, que `destroy` no la
  exija y explícalo en un comentario.

## Step 3 — `consumption_id` en `consume`

`StockViewSet.consume` añade `consumption_id` (el id de la `StockConsumption`
creada) al cuerpo de su respuesta, sin quitar nada de lo que ya devuelve: los
clientes y la cola offline siguen leyendo el stock igual.

## Step 4 — Tests (`backend/apps/routines/tests.py`)

- `restore_consumed_lots`: los casos que ya cubren el deshacer de rutinas siguen
  en verde (`SerializedLotUndoTest` y compañía) — ahora pasan por la función.
- `DELETE`:
  - el autor deshace → `204`, las unidades vuelven al lote del que salieron, el
    consumo desaparece, `updated_at` del stock cambia;
  - un lote vaciado y borrado por el consumo se recrea al deshacer;
  - una caja con número de serie vuelve a esa caja;
  - un invitado que no lo hizo → `403`, nada cambia;
  - el propietario del stock que no lo hizo → `403` (decisión: solo el autor);
  - un extraño → `404`.
- `consume` devuelve `consumption_id` y apunta al consumo creado.

## DoD — Definition of Done

1. Tests en verde:
   `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.routines`
2. Suite backend completa en verde y cobertura global ≥ 95 %; los ficheros
   tocados sin líneas nuevas descubiertas.
3. Ruff limpio; sin migraciones pendientes.
4. La devolución vive en un solo sitio:
   `grep -n "StockLot.objects.create" backend/apps/routines/views.py` ya no
   aparece dentro de `RoutineEntryViewSet.destroy`.
5. Comprobación en dev con `curl`: como user1, `consume` sobre un stock de la
   semilla devuelve `consumption_id`; `DELETE` de ese id → `204` y la cantidad
   vuelve; el mismo `DELETE` como user2 sobre un consumo de user1 de un stock
   compartido → `403`.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests | Comando del DoD 1 `2>&1 \| grep -E "^Ran \|^OK\|^FAILED\|^(FAIL\|ERROR):"` | `evidence/T128/tests.txt` | OK |
| 2 | Suite + cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec backend sh -c "coverage run manage.py test; coverage report" 2>&1 \| tail -5` | `evidence/T128/coverage.txt` | 0 failed, TOTAL ≥ 95 % |
| 3 | Ruff + migraciones | `docker compose --env-file .env -f dev/docker-compose.yml exec backend sh -c "ruff check . && ruff format --check . && python manage.py makemigrations --check --dry-run" 2>&1` | `evidence/T128/lint_migrations.txt` | exit 0 |
| 4 | Una sola devolución | grep del DoD 4 | `evidence/T128/single_restore.txt` | sin la copia en `destroy` |
| 5 | `curl` en dev | Secuencia del DoD 5 | `evidence/T128/live_undo.txt` | `consumption_id`, `204`, cantidad restaurada, `403` |

## Files to create/modify

| File | Action |
|------|--------|
| `backend/apps/routines/models.py` (o el módulo de servicios) | MODIFY |
| `backend/apps/routines/views.py` | MODIFY |
| `backend/apps/routines/tests.py` | MODIFY |

## Execution evidence

**Date**: 2026-11-22
**Modified files**:
- `backend/apps/routines/models.py` — shared `restore_consumed_lots`
- `backend/apps/routines/views.py` — `DELETE /api/stock-consumptions/{id}/`, `consumption_id` in `consume`, routine undo uses the shared function
- `backend/apps/routines/tests.py` — `UndoStockConsumptionTest` (11 tests)

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Routines tests (524) | `evidence/T128/tests.txt` | PASS |
| 2 | Full backend (1165), 99 % total, touched files 100 % | `evidence/T128/coverage.txt` | PASS |
| 3 | Ruff, no pending migrations | `evidence/T128/lint_migrations.txt` | PASS |
| 4 | Restore lives in one place (no `StockLot.objects.create` left in `views.py`) | `evidence/T128/single_restore.txt` | PASS |
| 5 | Live: `consumption_id`, 403 for another user, 204 for the author, quantity restored | `evidence/T128/live_undo.txt` | PASS |

### Design decisions

- `OptimisticLockingMixin` stays on `DELETE`, against the consumption's own `updated_at`. Consuming bumps the stock, not this row, so an immediate Undo never fails the precondition.
- The row is locked and re-read inside the transaction, so a double tap or a replayed queue entry cannot restore units twice; the second request answers 404.
