# T200 — Backend: varias categorías por producto, modelo y migración

## Context

Plan: [docs/plans/inventory-rework.md](../plans/inventory-rework.md), sección
«Multiple personal categories».

Hoy un producto tiene **una** categoría por persona, guardada en dos sitios:

- el dueño, en `Stock.group`;
- quien lo recibe compartido, en `UserStockGroup` (`unique_together` por
  `(user, stock)`, con `group` que admite `null`).

El inventario nuevo necesita varias categorías personales por producto.
`UserStockGroup` pasa a ser la **única fuente de verdad**, con una fila por
`(user, stock, group)`, para dueños y destinatarios por igual.

Esta tarea **no cambia el contrato de la API**: `group`, `group_name`,
`my_group`, `my_group_name` y `PATCH my-group` responden exactamente igual. Lo
nuevo de la API es T201.

Trampa conocida: la señal de `shared_with` en `models.py` (~línea 429) borra
`UserStockGroup.objects.filter(stock=instance)` al vaciar la compartición. Hoy
solo hay filas de destinatarios; con este cambio **borraría también las del
dueño**.

**Dependencies**: None.

## Objective

Al terminar, cada asignación de categoría vive en `UserStockGroup`, un producto
puede tener varias por persona, los datos existentes están migrados de forma
reversible y la API se comporta como antes.

## Step 1 — Modelo

En `UserStockGroup`:

- `group` obligatorio y `on_delete=models.CASCADE`;
- se quita `unique_together` y se añade
  `UniqueConstraint(fields=["user", "stock", "group"], name="unique_stock_group_assignment")`;
- docstring actualizado: fuente de verdad; `Stock.group` queda solo por
  compatibilidad durante una versión.

`Stock.group` **no se elimina** en esta serie.

## Step 2 — Migración

Una sola migración, en este orden:

1. Quitar `unique_together`.
2. `RunPython` hacia delante, idempotente:
   - borra las filas con `group = null`;
   - por cada `Stock` con `group` cuyo `group.user_id == stock.user_id`, crea la
     fila `(stock.user, stock, group)` (`bulk_create(ignore_conflicts=True)`);
   - un destinatario sin fila **no recibe nada**: la categoría del dueño no es
     suya.
3. `AlterField` de `group` y `AddConstraint`.

Hacia atrás, el `RunPython` debe dejar los datos válidos para la restricción
antigua:

- para cada dueño, `Stock.group` = su primera categoría por
  `(display_order, name)` si estaba vacío, y se borran sus filas;
- para cada destinatario, se conserva la primera por el mismo orden y se borran
  las demás.

## Step 3 — Un único punto de escritura

Función `set_user_stock_groups(user, stock, group_ids)` en `models.py`, atómica:
deja exactamente ese conjunto de filas. Si `user` es el dueño, mantiene
`Stock.group` con la primera por `(display_order, name)`, o `None`.

La usan:

- la acción `my_group` (`group = null` → conjunto vacío);
- `create` y `update` del serializer cuando el dueño envía `group`.

## Step 4 — Lectura y señal

- `get_my_group` / `get_my_group_name` siguen devolviendo `null` para el dueño:
  sus filas nuevas no son un «override». Para un destinatario devuelven su
  primera categoría por `(display_order, name)`.
- La señal de `shared_with` excluye al dueño al borrar:
  `.exclude(user=instance.user)`, como ya hace con los pins.
- `seed.py`: tras crear los stocks, crea las filas del dueño con
  `set_user_stock_groups`. Todos los usuarios y escenarios actuales se mantienen.

## Step 5 — Tests

Un concepto por test, en `backend/apps/routines/tests.py`:

- migración adelante: dueño, destinatario con categoría, destinatario con `null`,
  stock sin categoría, y que ejecutarla dos veces no duplica;
- migración atrás con varias categorías: conserva la primera y cumple la
  restricción antigua;
- `set_user_stock_groups`: reemplaza, vacía, y el dueño mantiene `Stock.group`;
- restricción: la misma terna no se puede repetir;
- borrar una categoría no borra el producto;
- vaciar `shared_with` borra lo de los destinatarios y **conserva lo del dueño**;
- contrato de la API sin cambios para dueño y destinatario.

## DoD — Definition of Done

1. Migración aplicada sobre la semilla, revertida y reaplicada sin errores.
2. Suite backend en verde.
3. `ruff check` y `ruff format --check` limpios.
4. `makemigrations --check` sin cambios pendientes.
5. Suite E2E completa en verde, una pasada sin `--retries` (la API no cambia).

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Migración ida/vuelta/ida | `docker compose --env-file .env -f dev/docker-compose.yml exec backend sh -c "python manage.py migrate routines && python manage.py migrate routines 0018 && python manage.py migrate routines" 2>&1` | `evidence/T200/migration.txt` | exit 0 |
| 2 | Backend | `docker compose --env-file .env -f dev/docker-compose.yml exec backend coverage run manage.py test 2>&1` | `evidence/T200/backend_tests.txt` | `OK` |
| 3 | Lint | `docker compose --env-file .env -f dev/docker-compose.yml exec backend sh -c "ruff check . && ruff format --check ." 2>&1` | `evidence/T200/lint.txt` | exit 0 |
| 4 | Migraciones | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py makemigrations --check --dry-run 2>&1` | `evidence/T200/makemigrations.txt` | `No changes detected` |
| 5 | E2E | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0 2>&1` | `evidence/T200/e2e.txt` | 0 failed |

## Files to create/modify

| File | Action |
|------|--------|
| `backend/apps/routines/models.py` | MODIFY |
| `backend/apps/routines/migrations/0019_*.py` | CREATE |
| `backend/apps/routines/serializers.py` | MODIFY |
| `backend/apps/routines/views.py` | MODIFY |
| `backend/apps/core/management/commands/seed.py` | MODIFY |
| `backend/apps/routines/tests.py` | MODIFY |

## Execution evidence

**Date**: 2026-11-22
**Modified files**:
- `backend/apps/routines/models.py` — `UserStockGroup` as source of truth, `set_user_stock_groups`, signal keeps the owner's rows
- `backend/apps/routines/migrations/0019_multi_category_assignments.py` — reversible schema and data migration
- `backend/apps/routines/views.py`, `core/management/commands/seed.py`, `routines/tests.py`

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Migration forward, back, forward | `evidence/T200/migration.txt` | PASS |
| 2 | Backend (1183), touched files 100 % | `evidence/T200/backend_tests.txt` | PASS |
| 3 | Ruff | `evidence/T200/lint.txt` | PASS |
| 4 | No pending migrations | `evidence/T200/makemigrations.txt` | PASS |
| 5 | Full E2E: 295 passed, no backend reloads | `evidence/T200/e2e.txt`, `reloads.txt` | PASS |

### Design decisions

- The data step flushes deferred FK checks (`SET CONSTRAINTS ALL IMMEDIATE`): PostgreSQL otherwise refuses the `ALTER TABLE` that follows in the same transaction.
