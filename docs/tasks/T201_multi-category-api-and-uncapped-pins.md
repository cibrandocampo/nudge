# T201 — Backend: API de varias categorías y destacados sin límite

## Context

Plan: [docs/plans/inventory-rework.md](../plans/inventory-rework.md), sección
«Multiple personal categories».

T200 dejó `UserStockGroup` como fuente de verdad y
`set_user_stock_groups(user, stock, group_ids)` como único punto de escritura.
Falta exponerlo. Además, Destacados pasa a ser la vista principal, así que el
límite de 4 (`STOCK_MAX_PINNED_ITEMS`) deja de tener sentido.

**Compatibilidad:** una PWA instalada puede ejecutar un bundle antiguo con
escrituras en cola, así que `group`, `group_name`, `my_group`, `my_group_name` y
`PATCH my-group` **siguen funcionando** durante esta versión.

**Dependencies**: T200.

## Objective

Al terminar, la API lee y escribe el conjunto de categorías del usuario, sin
N+1, mantiene el contrato antiguo y permite destacar sin límite.

## Step 1 — Lectura

`StockSerializer` añade `my_groups: [id, …]`, **las del usuario que consulta**,
ordenadas por `(display_order, name)`. Reutiliza un `Prefetch` filtrado por
usuario en `get_queryset`. Con el dueño y con el destinatario el campo significa
lo mismo.

## Step 2 — Escritura

- `PUT /api/stock/{id}/my-groups/` con `{"groups": [id, …]}`:
  - cualquier usuario con acceso al stock;
  - solo categorías propias: si no, `400 {"groups": ["Invalid group."]}`, sin
    aplicar nada;
  - lista vacía = sin categorías; ids repetidos cuentan una vez; un valor que no
    sea lista de enteros es `400`;
  - responde el stock serializado.
- `POST /api/stock/` acepta `my_groups` (opcional) con la misma validación.
- `PATCH /api/stock/{id}/` **no** escribe `my_groups`: el conjunto solo cambia por
  `my-groups`, que también pueden usar los destinatarios.

## Step 3 — Destacados sin límite

- `pin` deja de comprobar el límite y desaparece `max_pinned_reached` del
  backend.
- Se elimina `STOCK_MAX_PINNED_ITEMS` de `settings.py` y de la documentación
  (`docs/configuration.md`, `.env.example` si aparece).
- Pinear dos veces sigue siendo idempotente.
- El frontend sigue funcionando: su copia `MAX_PINNED` solo limita en cliente, y
  se retira en T202.

## Step 4 — Semilla

Añade a la semilla **un producto en dos categorías** de `cibran`
(`Metformin 850mg` en `Diabetes` y `Medicine cabinet`, como escenario real) sin
cambiar el número de productos. Si eso rompe conteos en E2E, se ajustan en
`helpers/constants.js`, explicándolo en la evidencia. La semilla de destacados no
cambia.

## Step 5 — Tests

- `my_groups` para dueño y destinatario, y que no ve las del otro;
- `PUT`: reemplaza, vacía, categoría ajena `400` sin cambios, formato inválido
  `400`, usuario sin acceso `404`, destinatario permitido;
- `POST` con `my_groups`;
- `PATCH my-group` antiguo: reemplaza el conjunto por esa categoría;
- `QueryBudgetTests`: constante actualizada y constancia demostrada con
  `CaptureQueriesContext` añadiendo filas;
- se pueden destacar más de 4.

## DoD — Definition of Done

1. Suite backend en verde, con los tests anteriores.
2. `ruff check` y `ruff format --check` limpios.
3. `grep -rn "STOCK_MAX_PINNED_ITEMS\|max_pinned_reached" backend docs/configuration.md .env.example` vacío.
4. Suite E2E completa en verde, una pasada sin `--retries`. La spec que
   comprueba el rechazo del quinto destacado se ajusta en esta tarea solo si
   depende de la respuesta del servidor; si no, la retira T202.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Backend | `docker compose --env-file .env -f dev/docker-compose.yml exec backend coverage run manage.py test 2>&1` | `evidence/T201/backend_tests.txt` | `OK` |
| 2 | Lint | `docker compose --env-file .env -f dev/docker-compose.yml exec backend sh -c "ruff check . && ruff format --check ." 2>&1` | `evidence/T201/lint.txt` | exit 0 |
| 3 | Sin límite | grep del DoD 3 | `evidence/T201/no_cap.txt` | vacío |
| 4 | E2E | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0 2>&1` | `evidence/T201/e2e.txt` | 0 failed |

## Files to create/modify

| File | Action |
|------|--------|
| `backend/apps/routines/serializers.py` | MODIFY |
| `backend/apps/routines/views.py` | MODIFY |
| `backend/nudge/settings.py` | MODIFY |
| `backend/apps/core/management/commands/seed.py` | MODIFY |
| `backend/apps/routines/tests.py` | MODIFY |
| `docs/configuration.md`, `.env.example` | MODIFY (si citan el límite) |
| `e2e/tests/helpers/constants.js`, specs afectadas | MODIFY (si el diagnóstico lo justifica) |

## Execution evidence

**Date**: 2026-11-22
**Modified files**:
- `backend/apps/routines/serializers.py`, `views.py` — `my_groups`, `PUT my-groups`, `my_groups` on create, no pin cap, consume answers through the viewer's queryset
- `backend/nudge/settings.py`, `.env.example`, `docs/configuration.md` — `STOCK_MAX_PINNED_ITEMS` removed
- `backend/apps/core/management/commands/seed.py`, `routines/tests.py`

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Backend (1196), touched files 100 % | `evidence/T201/backend_tests.txt` | PASS |
| 2 | Ruff | `evidence/T201/lint.txt` | PASS |
| 3 | No trace of the cap | `evidence/T201/no_cap.txt` (empty) | PASS |
| 4 | Full E2E: 295 passed, no backend reloads | `evidence/T201/e2e.txt`, `reloads.txt` | PASS |

### Design decisions

- The seed's two-category product is **Hidroferol** (Diabetes + Medicine cabinet), not Metformin as the task suggested. Diabetes is first in the list order, so the single-category API keeps reporting it and no E2E count moves until T204 changes the list.
- Bug found: the consume response was serialized without the request, so it reported `is_pinned: false` and no categories and overwrote the cached row. With Featured as the default view, consuming would have removed the product from the list. It now goes through the viewer's queryset.
