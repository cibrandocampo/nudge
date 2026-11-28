# T094 — `UserStockPin`: modelo, serializer, endpoint y limpieza al descompartir

## Context

La sección de Destacados necesita saber qué productos ha fijado cada usuario.
Se descartó calcularlo automáticamente: no existe ninguna señal de «más
usados» reutilizable. `daily_consumption_own` / `daily_consumption_shared`
deriva del horario **declarado** por la rutina
(`daily_rate = (24.0 / routine.interval_hours) * routine.stock_usage`,
`serializers.py:353`) y su componente de uso real solo entra tras un
disparador de dos meses (`serializers.py:373`); además mide unidades/día, no
interacciones/día. Rankear por ahí ordenaría la configuración del usuario, no
su uso.

El alfiler es **por usuario**, no global: en un producto compartido cada
persona fija los suyos. Se sigue el patrón ya existente de `UserStockGroup`
(plan `docs/plans/per-user-stock-group.md`, tareas T003-T006).

Plan: `docs/plans/inventory-at-scale.md`, fase 4 (backend).

**Dependencies**: None.

## Objective

El backend expone si un producto está fijado por el usuario que pregunta, y
permite fijar y desfijar sin que el propietario del producto pueda decidir por
el receptor.

## Step 1 — Modelo

En `backend/apps/routines/models.py`, junto a `UserStockGroup`:

```python
class UserStockPin(models.Model):
    """Per-user pin: which stocks this user wants at the top of the list."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE,
                             related_name="stock_pins")
    stock = models.ForeignKey(Stock, on_delete=models.CASCADE,
                              related_name="pins")
    display_order = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["display_order", "id"]
        constraints = [
            models.UniqueConstraint(fields=["user", "stock"],
                                    name="unique_stock_pin_per_user"),
        ]
```

`display_order` existe desde el principio aunque el frontend ordene
alfabéticamente: permite reordenar más adelante sin migración.

**El tope de 4 no se impone en el modelo.** Es una decisión de producto y una
constraint dura convertiría cambiar el límite en una migración. Se impone en
el endpoint (paso 3) y en la UI.

## Step 2 — Serializer

`StockSerializer` gana un campo de solo lectura `is_pinned`, resuelto desde un
`Prefetch` filtrado al usuario que pregunta — misma forma que el
`group_overrides` que ya existe (`views.py:70-74`), para no provocar N+1.

- Añade `is_pinned` a `fields` y a `read_only_fields`.
- El `SerializerMethodField` lee el atributo prefetchado
  (`getattr(obj, "_my_pin", [])`), con fallback a consulta directa si no está,
  igual que hace hoy `daily_consumption` con `recent_consumptions`.
- Documenta el campo en el docstring de la clase, en el bloque de campos
  «Nudge-specific», que es donde encaja.

## Step 3 — Endpoint

Acción dedicada en `StockViewSet`, **no** un `PATCH` sobre `Stock`: las
escrituras de stock están limitadas a `IsOwner` (`views.py:80`) y un receptor
tiene que poder fijar un producto compartido.

```
POST   /api/stock/{id}/pin/     → crea el pin del request.user
DELETE /api/stock/{id}/pin/     → lo borra
```

- Permiso: `IsAuthenticated` y que el usuario tenga acceso al stock, es decir
  que caiga dentro del `get_queryset` existente (propietario o en
  `shared_with`). No añadas `IsOwner`.
- `POST` con 4 pins ya existentes devuelve **400** con un mensaje claro
  (clave de error estable, para que el frontend pueda traducirlo).
- `POST` sobre un stock ya fijado es idempotente: 200, no 400.
- `DELETE` sobre un stock no fijado es idempotente: 204.

## Step 4 — Limpieza al descompartir

Cuando un usuario sale de `shared_with`, su pin sobre ese stock se borra —
misma regla que ya aplica `UserStockGroup`. Localiza dónde se hace esa
limpieza hoy (la retirada de señales de T084 movió los efectos a código
explícito: busca el sitio, no asumas que hay un signal) y añade el borrado del
pin junto a ella.

## Step 5 — Migración y tests

Migración generada con
`docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py makemigrations`.
Revísala antes de aplicarla: debe crear una tabla y una constraint, nada más.

Tests en la app de routines (respeta la división por ficheros que hizo T072):

- El pin es por usuario: A fija un stock compartido, B no lo ve fijado.
- `is_pinned` sale correcto para propietario y para receptor.
- El quinto `POST` devuelve 400.
- `POST` repetido es idempotente; `DELETE` de algo no fijado también.
- Un usuario sin acceso al stock recibe 404 (cae fuera del queryset).
- Al retirar a B de `shared_with`, su pin desaparece.
- **Sin N+1**: `assertNumQueries` sobre el listado de stock con varios
  productos fijados, con el mismo número de consultas que sin ellos.

## DoD — Definition of Done

1. `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py makemigrations --check --dry-run` no detecta cambios pendientes tras aplicar la migración.
2. Un receptor de un producto compartido puede fijarlo y desfijarlo (test explícito); el pin del propietario no le afecta.
3. El quinto pin devuelve 400 con clave de error estable.
4. El listado de stock no aumenta su número de consultas con pins presentes (`assertNumQueries` explícito).
5. `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test` en verde.
6. Cobertura backend con `fail_under = 95` (cobertura de línea) PASS.
7. Sin cambios en el frontend: esta tarea es solo backend.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Migración limpia | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py makemigrations --check --dry-run 2>&1` | `migrations.txt` | "No changes detected" |
| 2 | Tests backend | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test 2>&1 \| tail -20` | `backend_tests.txt` | "OK", 0 failures |
| 3 | Cobertura backend | `docker compose --env-file .env -f dev/docker-compose.yml exec backend coverage run -m pytest 2>&1 \| tail -20 ; docker compose --env-file .env -f dev/docker-compose.yml exec backend coverage report 2>&1 \| tail -5` | `backend_coverage.txt` | `fail_under` PASS |
| 4 | Pin por usuario | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.routines.tests -k pin 2>&1 \| tail -15` | `pin_tests.txt` | 0 failures |
| 5 | Frontend intacto | `git status --porcelain frontend/ 2>&1` | `frontend_untouched.txt` | Sin cambios |

## Files to create/modify

| File | Action |
|------|--------|
| `backend/apps/routines/models.py` | MODIFY (`UserStockPin`) |
| `backend/apps/routines/migrations/00XX_userstockpin.py` | CREATE |
| `backend/apps/routines/serializers.py` | MODIFY (`is_pinned`) |
| `backend/apps/routines/views.py` | MODIFY (prefetch + acción `pin`) |
| `backend/apps/routines/tests/` | MODIFY/CREATE (tests del pin) |
| `backend/apps/routines/admin.py` | MODIFY (registrar si procede, sigue `django-admin` skill) |

## Execution evidence

**Date**: 2026-08-11

**Modified files**:
- `backend/apps/routines/models.py` — `UserStockPin` added beside `UserStockGroup`;
  `unlink_routines_on_unshare` now drops the pin too.
- `backend/apps/routines/migrations/0017_userstockpin.py` — CREATE. One table, one
  unique constraint, nothing else.
- `backend/apps/routines/serializers.py` — `is_pinned` field, method reading the
  prefetched `_my_pin` with a direct-query fallback, plus its docstring entry.
- `backend/apps/routines/views.py` — `pins` prefetch filtered to the requesting user;
  `pin` action handling POST and DELETE.
- `backend/nudge/settings.py` — `STOCK_MAX_PINNED_ITEMS` (default 4, env-overridable).
- `backend/apps/routines/tests.py` — `UserStockPinTest` (13 tests); `BUDGET_STOCK_LIST`
  7 → 8 with the reason recorded.
- `docs/configuration.md`, `.env.example` — the new setting documented where the other
  `STOCK_*` thresholds live.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | `makemigrations --check --dry-run` → "No changes detected" | `evidence/T094/migrations.txt` | PASS |
| 2 | A recipient can pin and unpin a shared stock; pins are per user | `evidence/T094/pin_tests.txt` | PASS |
| 3 | The 5th pin returns 400 with `code: "max_pinned_reached"` | `evidence/T094/endpoint_live.txt` | PASS |
| 4 | Stock list query count unchanged with pins present (`CaptureQueriesContext`) | `evidence/T094/pin_tests.txt` | PASS |
| 5 | Full backend suite: 759 tests, OK | `evidence/T094/backend_tests.txt` | PASS |
| 6 | Coverage 98% total, `--fail-under=95` exit 0 | `evidence/T094/backend_coverage.txt` | PASS |
| 7 | No frontend or e2e file touched during this task | `evidence/T094/frontend_untouched.txt` | PASS |
| 8 | Live endpoint exercised against the running backend | `evidence/T094/endpoint_live.txt` | PASS |

`ruff check` and `ruff format` clean. `apps/routines/views.py` is at 98%; its uncovered
lines (199-200, 419, 474) are in `consume` and the entry listing and pre-date this task —
the `pin` action is fully covered.

### Design decisions

- **The cap is enforced by create-then-verify inside one transaction**, not
  count-then-create: two tabs racing past a count check would both pass and leave the user
  over the limit. The losing row is deleted before the response.
- **A plain `Response` for the 400, not a raised `ValidationError`.** DRF coerces every
  value inside a `ValidationError` detail to a string, so the client would have received
  `"4"` for `max` and an `ErrorDetail` wrapper around `code`. The test asserting
  `res.data["max"] == 4` is what caught it.
- **The cap lives in settings, not in a constraint.** It is a product decision; a database
  constraint would turn changing the number into a migration. Documented in
  `configuration.md` and `.env.example` alongside the other `STOCK_*` thresholds.
- **`post_clear` keeps the owner's own pin.** `UserStockGroup` can delete every row for the
  stock because an owner never has an override — their group is `Stock.group`. An owner
  *can* pin their own stock, and clearing `shared_with` revokes everyone else's access, not
  theirs. Covered by `test_clearing_shared_with_keeps_the_owners_own_pin`.
- **`BUDGET_STOCK_LIST` raised 7 → 8, deliberately and no further.** The `QueryBudgetTests`
  guard is "one query per declared prefetch"; `pins` is one more prefetch, constant for the
  whole page. `test_listing_stock_does_not_query_per_pin` proves the count does not grow
  with the number of pinned rows, which is what "no N+1" actually means — the budget
  constant alone would not have.
- **`UserStockPin` is not registered in the admin**, matching `UserStockGroup`. Both are
  per-user join tables reached through their stock, not objects an admin curates.
- **The task's evidence command for "frontend untouched" was useless here** — the frontend
  already carries uncommitted work from T090–T093, so `git status frontend/` can never be
  empty mid-series. Replaced with a modification-time check against the migration file,
  which is what the DoD actually meant.
