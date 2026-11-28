# T110 — Modelos regulatorios, enlace del stock, consulta asíncrona y refresco diario

## Context

Plan: [docs/plans/regulatory-product-data.md](../plans/regulatory-product-data.md),
secciones 4 y 5.

T109 dejó el cliente `apps/regulatory/clients/aemps.py`, que devuelve datos en
el formato estándar de `clients/types.py`. Esta tarea les da dónde vivir y cómo
llegar:

- los **modelos genéricos** del catálogo: `Medicine`, `Presentation`,
  `SupplyProblem` y `SafetyNotice`, con `source` en cada fila y nombres que no
  mencionan CIMA;
- **cuatro campos en `Stock`**;
- `services.py`, que enlaza un stock con su presentación y aplica los datos
  del cliente;
- la tarea de Celery `fetch_presentation`, la primera del repo con reintentos;
- la **sincronización diaria** `sync-regulatory-data`, que en esta fase solo
  refresca el estado, sin avisos.

Reglas del plan que esta tarea hace cumplir:

- **Frontera de CIMA.** `services.py` solo conoce `clients/types.py`. No lee
  nombres de campos de CIMA ni el JSON de `raw`.
- **Las escrituras en segundo plano nunca tocan `Stock.updated_at`.** Usan
  `QuerySet.update()`. Si tocaran esa fecha, cualquier edición sin conexión en
  cola fallaría con 412 (`OptimisticLockingMixin`, `apps/core/mixins.py`).
- **Bloqueo de fila.** `apply_presentation` bloquea la presentación
  (`select_for_update`), así que un refresco y la sincronización diaria nunca
  aplican el mismo cambio dos veces.
- **Foto inicial.** `Presentation.fetched_at IS NULL` significa que la
  presentación aún no tiene foto inicial. En la fase 3 (T117), la primera
  consulta no generará eventos.

No se tocan serializers, vistas ni el frontend: el enlace desde la API es T111.

**Dependencies**: T109.

## Objective

Al terminar existen los modelos con sus migraciones y su admin de solo lectura,
y `Stock` tiene sus cuatro campos nuevos. `services.link_stock` enlaza un stock
con su presentación según su código nacional. `fetch_presentation` consulta
CIMA en segundo plano con reintentos y guarda el estado. La sincronización
diaria a las 03:00 UTC enlaza los stocks pendientes, refresca cada presentación
usada y borra las huérfanas. Todo está probado sin red.

## Step 1 — Modelos (`apps/regulatory/models.py`)

Campos exactamente como en el plan, §4. Resumen:

- **`Medicine`**: `source`, `code` (únicos juntos), `name`, `authorized_on`,
  `suspended_on`, `revoked_on`, `agency_url`, `raw`, `fetched_at`. `status` es
  una propiedad calculada que sigue la regla documentada en T109 (Step 6.4)
  en el docstring de `MedicineData`.
- **`Presentation`**:
  - `source`, `code` (únicos juntos), `medicine` (FK nullable, `PROTECT`,
    `related_name="presentations"`);
  - `name`, `marketed`, `supply_severity` (choices `warning`/`danger`,
    nullable);
  - `fetch_status` (choices `pending`/`ok`/`not_found`/`error`,
    default `pending`), `last_error`, `fetched_at`, `last_attempt_at`, `raw`.
- **`SupplyProblem`**: `presentation` (FK `CASCADE`,
  `related_name="supply_problems"`), `native_type`, `severity`, `note`,
  `started_on`, `expected_end_on`, `first_seen_at` (`auto_now_add`),
  `resolved_at`. Restricción: `UniqueConstraint(fields=["presentation"],
  condition=Q(resolved_at__isnull=True), name="one_active_supply_problem")`.
- **`SafetyNotice`**: `source`, `reference` (únicos juntos; o `url` si T109
  cambió la clave), `native_kind`, `title`, `url`, `published_on`, `medicines`
  (M2M, `related_name="safety_notices"`), `first_seen_at`.

Choices como `TextChoices` dentro del modelo o en un módulo `choices.py` de la
app. Docstrings que expliquen la regla de las columnas frente a `raw` y que el
catálogo solo guarda lo enlazado a un stock.

## Step 2 — Campos en `Stock` (`apps/routines/models.py`)

| Campo | Definición |
|-------|------------|
| `national_code` | `CharField(max_length=20, blank=True)` |
| `national_code_source` | `CharField(max_length=16, blank=True)` |
| `presentation` | `ForeignKey("regulatory.Presentation", null=True, blank=True, on_delete=models.SET_NULL, related_name="stocks")` |
| `name_offer_pending` | `BooleanField(default=False)` |

Cada campo con un comentario de una línea, en el estilo de `gtin`, explicando
su papel: `national_code` es dato del usuario y fuente de verdad;
`presentation` es un enlace derivado.

Migraciones: `makemigrations regulatory` y luego `makemigrations routines`. La
de `routines` depende de la inicial de `regulatory`. Aplícalas con `migrate`.

## Step 3 — Servicios (`apps/regulatory/services.py`)

Funciones agnósticas de la agencia. Importan `clients.aemps` directamente: no
hay selección de cliente.

- `derive_national_code(gtin, typed_code) -> tuple[str, str] | None`. Devuelve
  `(code, source)` siguiendo las reglas del plan §4: un GTIN del que
  `aemps.code_from_gtin` saca un CN manda; si no, `typed_code` normalizado con
  `aemps.normalize_code`; `None` si no hay código válido. T111 la usa en el
  serializer y en el backfill. **Esta función no conserva el CN cuando se
  borra el GTIN**: esa regla depende del estado previo y la aplica el
  serializer en T111.
- `link_stock(stock, *, offer_name: bool, touch_updated_at: bool) -> Presentation | None`:
  1. Sin `national_code` → desenlaza y devuelve `None`.
  2. Si no, `get_or_create` `Presentation(source, code)`.
  3. Si el enlace cambia:
     - escribe `presentation` y, si `offer_name`, `name_offer_pending=True`;
     - con `touch_updated_at=False` escribe con
       `Stock.objects.filter(pk=…).update(...)`; con `True`, con `save()` en
       `update_fields`, que es lo que usan las escrituras del propietario
       (T111).
  4. Si la presentación no tiene foto inicial (`fetched_at` nulo), encola
     `fetch_presentation` con `transaction.on_commit`.
- `apply_presentation(presentation_id, data: PresentationData | NotFound)`.
  Va dentro de `transaction.atomic()`, con
  `Presentation.objects.select_for_update().get(pk=…)`.
  - **`NotFound`**: `fetch_status="not_found"`, `fetched_at=now` (también
    cuenta como foto inicial) y `name_offer_pending=False` en sus stocks, con
    `QuerySet.update()`.
  - **Datos**:
    1. `update_or_create` del `Medicine` por `(source, code)`, con todos sus
       campos y `raw`.
    2. Notas de seguridad: `update_or_create` por `(source, reference)` y
       `medicine.safety_notices.add(...)`. Las notas que CIMA deja de listar
       se desvinculan de ese medicamento.
    3. La presentación: `medicine`, `name`, `marketed`, `raw`,
       `fetch_status="ok"`, `fetched_at=now`, `last_error=""`.
    4. El problema de suministro:
       - viene uno y no hay ninguno activo → se crea;
       - viene uno y hay uno activo → se actualizan `native_type`,
         `severity`, `note` y las fechas en esa misma fila;
       - no viene ninguno y hay uno activo → `resolved_at=now`.
    5. `supply_severity` = la gravedad del activo, o `None`.

  Devuelve un resultado simple (por ejemplo, la presentación) para que T117
  pueda añadir la detección de cambios **en esta misma función**. Deja un
  comentario indicando dónde irá.
- `record_fetch_error(presentation_id, error: str)`: `fetch_status="error"` y
  `last_error`. **No** toca `fetched_at`, así se conserva el último estado
  bueno.

## Step 4 — Tareas (`apps/regulatory/tasks.py`)

Nombres explícitos `@shared_task(name="apps.regulatory.tasks.<fn>")`, como el
resto del repo.

- `fetch_presentation(presentation_id)`, con `bind=True`, `max_retries=5`,
  `time_limit=120` y `soft_time_limit=100`:
  1. Marca `last_attempt_at=now` con `QuerySet.update()`.
  2. Llama a `aemps.fetch(code)` y después a `apply_presentation`.
  3. `FetchDisabled` → registra en el log y termina (no es un error).
  4. `UpstreamUnavailable` → si quedan reintentos,
     `raise self.retry(exc=…, countdown=…)` con espera exponencial (30 s, 60 s,
     120 s, …, tope de 10 min); si no, `record_fetch_error`.
  5. `UpstreamPayloadError` → `record_fetch_error`, sin reintento.
  6. Una presentación borrada mientras tanto → registra en el log y termina.
- `sync_regulatory_data()`, con `time_limit=1800` y `soft_time_limit=1700`. Es
  la sincronización diaria; en esta fase solo refresca el estado:
  1. **Enlaza** los stocks con `national_code` y sin `presentation`, con
     `link_stock(offer_name=False, touch_updated_at=False)`. Así un stock cuya
     presentación se borró como huérfana vuelve a enlazarse sin ofrecer otra
     vez el nombre.
  2. **Refresca** cada presentación que tenga al menos un stock, una a una y
     en la misma tarea, llamando al cliente y a los servicios de forma
     síncrona. Un error se registra en esa presentación y la sincronización
     sigue con la siguiente.
  3. **Borra huérfanas**: presentaciones sin stocks cuyo `last_attempt_at` es
     nulo o tiene más de 30 días, y después los medicamentos que se queden sin
     presentaciones.
  4. Con `REGULATORY_FETCH_ENABLED` apagado hace los pasos 1 y 3 y se salta
     el 2.
  5. Escribe en el log un resumen: enlazados, refrescados, errores y borrados.
- Beat en `backend/nudge/settings.py`. Es la primera entrada con `crontab` del
  repo: la hora importa porque tiene que estar antes del aviso diario de
  cualquier usuario.

  ```python
  "sync-regulatory-data": {
      "task": "apps.regulatory.tasks.sync_regulatory_data",
      "schedule": crontab(hour=3, minute=0),  # 03:00 UTC, antes de cualquier aviso diario
  },
  ```

## Step 5 — Admin (`apps/regulatory/admin.py`)

Los cuatro modelos registrados en **solo lectura**: los datos vienen de CIMA y
se corrigen con «Actualizar información», no a mano. Sigue el estilo de
`apps/notifications/admin.py`:
- `list_display` útil (código, nombre, estado de la consulta, gravedad,
  fechas);
- `search_fields` por `code` y `name`;
- `SupplyProblem` como inline de solo lectura dentro de `Presentation`.

## Step 6 — Tests (`apps/regulatory/tests.py`)

Ningún test sale a la red: se simula `apps.regulatory.clients.aemps._get_json`,
o directamente `aemps.fetch`, cargando los fixtures de T109. Los tests del
encolado usan `self.captureOnCommitCallbacks(execute=True)`; es su primer uso
en el repo, porque `on_commit` no se ejecuta dentro de `TestCase`.

- **Modelos**:
  - `Medicine.status` para autorizado, suspendido, revocado y rehabilitado
    (regla de T109);
  - la restricción de un único problema activo lanza `IntegrityError`;
  - `(source, code)` es único.
- **`derive_national_code`**:
  - GTIN español → CN;
  - un GTIN español gana a un CN tecleado distinto;
  - GTIN no español con CN tecleado → el tecleado normalizado;
  - CN inválido → `None`;
  - todo vacío → `None`.
- **`link_stock`**:
  - enlaza y crea la presentación;
  - reutiliza una presentación existente;
  - `offer_name=True` activa el flag y `False` no lo activa;
  - con `touch_updated_at=False`, `Stock.updated_at` no cambia (compara antes
    y después);
  - quitar el código desenlaza;
  - encola la consulta solo si no hay foto inicial.
- **`apply_presentation`**:
  - FIASP crea el medicamento, la presentación y el problema activo con
    `supply_severity="danger"`;
  - aplicarlo dos veces no duplica nada;
  - un cambio de tipo actualiza la misma fila;
  - sin problema, el activo queda con `resolved_at`;
  - Hidroferol crea y vincula las notas, y una nota retirada se desvincula;
  - `NotFound` marca `not_found` y limpia `name_offer_pending` sin tocar
    `updated_at`.
- **`fetch_presentation`**:
  - éxito;
  - `UpstreamUnavailable` reintenta (simula `retry`) y, agotados los
    reintentos, marca `error` y conserva `fetched_at`;
  - `UpstreamPayloadError` marca `error` sin reintentar;
  - `FetchDisabled` no cambia nada;
  - presentación inexistente → no falla.
- **`sync_regulatory_data`**:
  - enlaza un stock con código y sin presentación sin activar
    `name_offer_pending` y sin tocar `updated_at`;
  - refresca solo las presentaciones con stocks;
  - un error en una no impide refrescar la siguiente;
  - borra la huérfana de más de 30 días y su medicamento, y conserva la que
    tiene 29 días;
  - con la red apagada no llama al cliente.
- **Beat**: la entrada existe, apunta a la tarea y su `crontab` es 03:00 (mismo
  estilo que el test de `cleanup-login-codes` en `apps/users/tests.py`).
- **Presupuesto**: `QueryBudgetTests` (`apps/routines/tests.py`) sigue en verde
  sin tocar sus constantes.

## DoD — Definition of Done

1. Migraciones creadas y sin cambios pendientes:
   `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py makemigrations --check --dry-run` → «No changes detected».
2. `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py migrate` aplicado sin errores.
3. Tests de la app y de routines en verde:
   `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.regulatory apps.routines`
4. Suite backend completa en verde y cobertura global ≥ 95 %.
5. `services.py`, `tasks.py` y `models.py` de `apps/regulatory` sin líneas
   descubiertas.
6. Ruff limpio.
7. Frontera de CIMA: ningún nombre de campo de CIMA fuera de
   `clients/aemps.py` y de los tests (mismo grep que T109).
8. `services.py` y `tasks.py` no leen `raw`:
   `grep -nE "\.raw\b|\[\"raw\"\]" backend/apps/regulatory/services.py backend/apps/regulatory/tasks.py` solo muestra asignaciones (`raw=data.raw` y similares), nunca lecturas de claves.
9. Beat: `sync-regulatory-data` en `CELERY_BEAT_SCHEDULE` con `crontab(hour=3, minute=0)`.
10. El worker arranca con la tarea registrada:
    `docker compose --env-file .env -f dev/docker-compose.yml restart celery`,
    y en los logs aparece `apps.regulatory.tasks.sync_regulatory_data` en la
    lista `[tasks]`.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Migraciones al día | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py makemigrations --check --dry-run 2>&1` | `evidence/T110/migrations_check.txt` | "No changes detected" |
| 2 | Tests regulatory + routines | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.regulatory apps.routines 2>&1 \| tail -20` | `evidence/T110/tests.txt` | "OK", 0 failures |
| 3 | Suite + cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec backend coverage run manage.py test 2>&1 \| tail -20 ; docker compose --env-file .env -f dev/docker-compose.yml exec backend coverage report 2>&1 \| tail -5` | `evidence/T110/coverage.txt` | 0 failed, TOTAL ≥ 95 % |
| 4 | Cobertura de la app | `docker compose --env-file .env -f dev/docker-compose.yml exec backend coverage report --include="apps/regulatory/*" 2>&1` | `evidence/T110/coverage_regulatory.txt` | `models.py`, `services.py` y `tasks.py` con `Missing` vacío |
| 5 | Ruff | `docker compose --env-file .env -f dev/docker-compose.yml exec backend sh -c "ruff check . && ruff format --check ." 2>&1` | `evidence/T110/ruff.txt` | exit 0 |
| 6 | Frontera de CIMA | grep del DoD 7 (el de T109) | `evidence/T110/boundary.txt` | salida vacía |
| 7 | Sin lecturas de `raw` | grep del DoD 8 | `evidence/T110/raw_reads.txt` | solo asignaciones |
| 8 | Tarea registrada en el worker | `docker compose --env-file .env -f dev/docker-compose.yml restart celery && sleep 10 && docker compose --env-file .env -f dev/docker-compose.yml logs --tail=200 celery 2>&1 \| grep regulatory` | `evidence/T110/celery_tasks.txt` | aparecen `fetch_presentation` y `sync_regulatory_data` |

## Files to create/modify

| File | Action |
|------|--------|
| `backend/apps/regulatory/models.py` | MODIFY |
| `backend/apps/regulatory/services.py` | CREATE |
| `backend/apps/regulatory/tasks.py` | CREATE |
| `backend/apps/regulatory/admin.py` | CREATE |
| `backend/apps/regulatory/migrations/0001_initial.py` | CREATE (generada) |
| `backend/apps/regulatory/tests.py` | MODIFY |
| `backend/apps/routines/models.py` | MODIFY |
| `backend/apps/routines/migrations/0018_*.py` | CREATE (generada) |
| `backend/nudge/settings.py` | MODIFY |

## Execution evidence

**Date**: 2026-11-10
**Branch**: `feat/regulatory-product-data` (with T109, uncommitted)
**Modified files**:
- `backend/apps/regulatory/models.py` — `Medicine` (with computed `status`), `Presentation` (`fetch_status`, `fetched_at` as baseline marker, denormalised `supply_severity`), `SupplyProblem` (one active per presentation), `SafetyNotice` (M2M to medicines), `Severity` choices.
- `backend/apps/regulatory/migrations/0001_initial.py` — generated.
- `backend/apps/routines/models.py` — `Stock.national_code`, `national_code_source`, `presentation` (FK, `SET_NULL`), `name_offer_pending`.
- `backend/apps/routines/migrations/0018_stock_name_offer_pending_stock_national_code_and_more.py` — generated; depends on `regulatory.0001_initial`.
- `backend/apps/regulatory/services.py` — `derive_national_code`, `link_stock`, `apply_presentation` (row-locked), `record_fetch_error`, `refresh_presentation`.
- `backend/apps/regulatory/tasks.py` — `fetch_presentation` (retries with exponential backoff) and `sync_regulatory_data` (link pending stocks, refresh linked presentations, prune orphans).
- `backend/apps/regulatory/admin.py` — read-only admin for the four models, supply problems inline.
- `backend/apps/regulatory/tests.py` — +60 tests (121 in the app).
- `backend/nudge/settings.py` — `sync-regulatory-data` beat entry, `crontab(hour=3, minute=0)`.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Migrations up to date | `docs/tasks/evidence/T110/migrations_check.txt` | PASS — "No changes detected" |
| 2 | Migrations applied | `docs/tasks/evidence/T110/migrate.txt` | PASS — applied (`regulatory.0001`, `routines.0018`), then "No migrations to apply" |
| 3 | regulatory + routines tests | `docs/tasks/evidence/T110/tests.txt` | PASS — 549 tests OK |
| 4 | Full suite + coverage ≥ 95 % | `docs/tasks/evidence/T110/coverage.txt` (raw: `full_suite_raw.txt`) | PASS — 911 tests OK, TOTAL 99 % |
| 5 | `models.py`, `services.py`, `tasks.py` fully covered | `docs/tasks/evidence/T110/coverage_regulatory.txt` | PASS — whole app 100 % (admin included) |
| 6 | Ruff | `docs/tasks/evidence/T110/ruff.txt` | PASS |
| 7 | CIMA boundary | `docs/tasks/evidence/T110/boundary.txt` | PASS — empty |
| 8 | No `raw` reads in services/tasks | `docs/tasks/evidence/T110/raw_reads.txt` | PASS — only the two assignments `raw = data.raw` |
| 9 | Beat entry | `docs/tasks/evidence/T110/beat.txt` | PASS — `crontab(hour=3, minute=0)` |
| 10 | Worker registers the tasks | `docs/tasks/evidence/T110/celery_tasks.txt` | PASS — `fetch_presentation` and `sync_regulatory_data` listed; no traceback (the `def …: return 1` lines are Celery's debug-level signature dump) |
| — | `QueryBudgetTests` unchanged | part of #3 | PASS — `BUDGET_STOCK_LIST` still 8 |

### Design decisions

- **`link_stock` has an `enqueue` flag** (not in the task text). The daily sync links pending stocks and then refreshes every linked presentation itself. Enqueuing from the link would fetch each new presentation twice. Owner writes keep the default, `enqueue=True`.
- **`services.refresh_presentation` is shared** by the task and the sync. It stamps `last_attempt_at`, fetches and applies. It records `UpstreamPayloadError` itself (retrying gets the same answer) and lets `UpstreamUnavailable` and `FetchDisabled` propagate: the task retries them, the sync records and continues.
- **Log levels.** "Untrusted payload" and "giving up after retries" log at **ERROR**: an operator should notice, since the agency's contract may have changed or the outage is long. A single unavailable presentation during the sync logs at WARNING. The repo's test run disables WARNING (`logging.disable(logging.WARNING)` in settings), so `assertLogs` only works at ERROR; the WARNING path is asserted by its recorded outcome.
- **Retry tests patch `self.retry`.** In eager mode, Celery runs the retries inline and re-raises `Retry`, which tests Celery rather than the task. One test asserts that the retry is scheduled with its countdown (2 retries → 120 s). The other runs `apply(..., retries=MAX_RETRIES)` and asserts the give-up branch records the error and does not retry.
- **Orphan pruning also deletes safety notices** that no longer cover any medicine, for the same "only what Nudge uses" rule. Deletion counts are taken per model, because `QuerySet.delete()` totals include the cascaded supply problems.
- **The admin allows deletion, not add or change.** A deleted row is rebuilt from the stock's code at the next sync. An edit would be overwritten at the next fetch.
- `captureOnCommitCallbacks(execute=True)` is used for the first time in the repo, to test enqueuing on commit.

## Code Review — RETURNED

**Date**: 2026-11-10
**Reviewed on**: `feat/regulatory-product-data` at `8fce4be` (PR #101).

### QA verification

| # | Phase | Deliverable | Evidence | Result |
|---|-------|------------|----------|--------|
| 1 | 3.1 | Backend lint / format | `docs/tasks/evidence/T110/qa/ruff_check.txt`, `ruff_format.txt` | PASS |
| 2 | 3.1 | Frontend lint / format | `docs/tasks/evidence/T110/qa/eslint.txt`, `prettier.txt` | PASS |
| 3 | 3.2 | Tests `apps.regulatory apps.routines` (DoD 3) | `docs/tasks/evidence/T110/qa/unit_regulatory_routines.txt` | PASS — 609 OK |
| 4 | 3.2b | Coverage `models.py`, `services.py`, `tasks.py`, `admin.py`, `routines/models.py` (DoD 5) | `docs/tasks/evidence/T110/qa/coverage_backend.txt` | PASS — Miss 0; total 99 % (DoD 4) |
| 5 | 3.3 | Backend full suite | `docs/tasks/evidence/T110/qa/backend_full.txt` | PASS — 971 OK |
| 6 | 3.3 | Frontend full suite | `docs/tasks/evidence/T110/qa/frontend_full.txt` | PASS — 2049 |
| 7 | 3.4 | E2E | — | N/A — backend-only |
| 8 | 3.5 | Migrations check + migrate (DoD 1, 2) | `docs/tasks/evidence/T110/qa/dod_migrations_check.txt`, `dod_migrate.txt` | PASS |
| 9 | 3.5 | CIMA boundary (DoD 7) | `docs/tasks/evidence/T110/qa/dod_boundary.txt` | PASS |
| 10 | 3.5 | No reads of `raw` (DoD 8) | `docs/tasks/evidence/T110/qa/dod_raw_reads.txt` | PASS — two assignments only |
| 11 | 3.5 | Beat entry (DoD 9) | `docs/tasks/evidence/T110/qa/dod_beat.txt` | PASS |
| 12 | 3.5 | Worker registers both tasks (DoD 10) | `docs/tasks/evidence/T110/qa/dod_celery_tasks.txt` | PASS |
| 13 | 4.1 | Scope | — | PASS |
| 14 | 4.2 | Code review | `docs/tasks/evidence/T110/qa/probe_not_found_keeps_supply.txt` | FAIL — B1, B2 |

### Blockers

- **B1**: `backend/apps/regulatory/services.py:147-155` — a `NotFound` answer leaves the presentation's supply state as it was. The probe (rolled back) took FIASP 728514 (`ok`, `danger`, 1 active problem) and applied `NOT_FOUND`. The result was `fetch_status=not_found`, `supply_severity=danger` and still 1 active problem, and the stock summary reported `{'fetch_status': 'not_found', 'supply_severity': 'danger'}`. The agency no longer knows the code, so there is no current shortage to report. The product page hides it, but the summary is the input of T119's banner and "Attention" filter, which would show an alert that can never clear. Expected: `NotFound` clears `supply_severity` and closes the active problem (history kept), with a test.
- **B2**: `backend/apps/regulatory/tests.py:819` — `test_untrusted_payload_is_recorded_not_raised` triggers the intended `logger.error` without `assertLogs`. Two things follow:
  - `ERROR … Untrusted payload for presentation N: bad` leaks into every backend test run (`backend_full.txt` line 6);
  - the "logged as an error, not a warning" behaviour the code comments on is not asserted.

  The neighbouring tests (lines 865, 878) already use `assertLogs`.

### Required action

Run `/dev-3-run T110` to fix the listed blockers.

## Execution evidence — blockers B1, B2

**Date**: 2026-11-10
**Modified files**:
- `backend/apps/regulatory/services.py` — a `NotFound` answer clears `supply_severity` and closes the active problem through `_apply_supply`. The row is kept as history.
- `backend/apps/regulatory/tests.py` — new `test_not_found_closes_the_active_supply_problem`. `test_untrusted_payload_is_recorded_not_raised` now captures and asserts the ERROR log.

| # | Check | Evidence | Result |
|---|-------|----------|--------|
| 1 | New test fails on the old `services.py` | `docs/tasks/evidence/T110/qa/fix_b1_red.txt` | PASS — `'danger' is not None` |
| 2 | Ruff check + format | `docs/tasks/evidence/T110/qa/fix_ruff.txt` | PASS |
| 3 | `apps.regulatory` tests | `docs/tasks/evidence/T110/qa/fix_unit_regulatory.txt` | PASS — 139 OK, no ERROR line leaked |
| 4 | Coverage `models.py` / `services.py` / `tasks.py` | `docs/tasks/evidence/T110/qa/fix_coverage.txt` | PASS — Miss 0; total 99 % |
| 5 | Backend full suite | `docs/tasks/evidence/T110/qa/fix_backend_full.txt` | PASS — 972 OK, no `Untrusted payload` line |
| 6 | Probe repeated (rolled back) | `docs/tasks/evidence/T110/qa/fix_probe_not_found.txt` | PASS — `not_found`, `supply_severity` None, 0 active / 1 total, summary `None` |

## Code Review — APPROVED

**Date**: 2026-11-10

### QA verification

The table of the RETURNED review (checks 1–13) still stands. The fix touched only `services.py` and `tests.py`, so the backend checks were run again (table above), and B1 and B2 are both closed. The frontend is unchanged since the first pass.

### Observations

- *Non-blocking:* after `NotFound`, `marketed` and the medicine link keep their last values. The product page hides them (`hasData` is false for `not_found`), and nothing else reads them for an unknown code. T119/T117 should treat `fetch_status != ok` as "no current data" rather than reading those fields.
- *For T117 (change detection):* closing a problem on `NotFound` must not be announced as "supply restored". It is the code disappearing, not the shortage ending.
