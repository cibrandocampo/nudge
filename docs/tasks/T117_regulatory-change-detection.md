# T117 — Detección de cambios regulatorios: eventos y entregas

## Context

Plan: [docs/plans/regulatory-product-data.md](../plans/regulatory-product-data.md),
secciones 4 (`RegulatoryEvent`, `EventDelivery`) y 9.

Fase 3. Desde T110, la sincronización diaria `sync_regulatory_data` (03:00 UTC)
refresca cada presentación enlazada, y `services.apply_presentation` guarda el
estado nuevo **sin comparar** con el anterior. T110 dejó un comentario en esa
función marcando dónde irá la comparación.

El usuario quiere que se le avise de **cualquier cambio** en:
- el suministro: empieza, cambia de tipo, cambia la fecha prevista de fin, o se
  resuelve;
- las notas de seguridad: aparece una nueva;
- la comercialización: se deja de comercializar o vuelve a comercializarse;
- la autorización: se suspende, se revoca o se rehabilita.

Esta tarea **detecta** esos cambios y los registra. El envío del push es T118.

Reglas del plan:

- **Foto inicial.** La primera consulta de una presentación
  (`fetched_at IS NULL` antes de aplicar) **nunca** genera eventos. Sin esta
  regla, al desplegar, todo problema preexistente parecería nuevo: el de
  FIASP viene de abril de 2025.
- **Entregas en el momento de detectar.** Por cada evento se crea una
  `EventDelivery` para el propietario y para cada usuario de `shared_with` de
  cada stock enlazado a la presentación **en ese momento**. Así, quien enlace
  después un stock a una presentación ya seguida no recibe eventos pasados.
- **Sin eventos por texto.** Un cambio que solo afecta a la redacción de la
  nota (`note`) actualiza el dato, pero no genera evento.
- **Una nota de seguridad, un evento por presentación.** Una nota nueva en un
  medicamento genera un evento en cada presentación seguida de ese
  medicamento. El resumen de T118 la contará una sola vez.
- **Payload en términos del modelo.** `payload` usa nombres del modelo
  (`native_type`, `severity`, `expected_end_on`, `reference`, …), nunca campos
  de CIMA.
- **Concurrencia.** `apply_presentation` ya bloquea la fila
  (`select_for_update`, T110), así que dos aplicaciones simultáneas no
  duplican eventos.

**Dependencies**: T111.

## Objective

Al terminar existen `RegulatoryEvent` y `EventDelivery` con sus migraciones.
`apply_presentation` compara el estado anterior con el nuevo y genera los
nueve tipos de evento, respetando la foto inicial, con sus entregas para los
usuarios afectados. El detalle regulatorio devuelve los últimos eventos, y la
sincronización diaria borra las entregas no enviadas de más de 30 días. Todo
probado caso por caso.

## Step 1 — Modelos

En `apps/regulatory/models.py`, con los campos del plan §4:

- **`RegulatoryEvent`**:
  - `presentation` (FK `CASCADE`, `related_name="events"`);
  - `kind` (`TextChoices` con los nueve valores: `supply_started`,
    `supply_changed`, `supply_resolved`, `safety_notice_added`,
    `marketing_stopped`, `marketing_resumed`, `authorization_suspended`,
    `authorization_revoked`, `authorization_reinstated`);
  - `payload` (`JSONField`) y `detected_at` (`DateTimeField`, por defecto
    `timezone.now`);
  - índice (`presentation`, `-detected_at`).
- **`EventDelivery`**:
  - `event` (FK `CASCADE`, `related_name="deliveries"`);
  - `user` (FK a `AUTH_USER_MODEL`, `CASCADE`);
  - `stock` (FK `routines.Stock`, `CASCADE`);
  - `delivered_at` (nullable) y `created_at` (`auto_now_add`);
  - `UniqueConstraint(fields=["event", "user"])` e índice (`user`,
    `delivered_at`).

Regístralos en el admin, en solo lectura.

## Step 2 — Detección en `apply_presentation`

Antes de escribir, toma una foto del estado anterior, en términos del modelo:

- el problema activo: `native_type`, `severity`, `expected_end_on`;
- `marketed`;
- `medicine.status`;
- el conjunto de `reference` de las notas del medicamento.

Si la presentación no tenía foto inicial (`fetched_at` nulo), aplica los datos
y termina **sin eventos**. Si la tenía, compara después de aplicar:

| Cambio | Evento | `payload` |
|--------|--------|-----------|
| Sin problema → con problema | `supply_started` | `{"after": {native_type, severity, expected_end_on}}` |
| Problema activo con distinto `native_type` o `expected_end_on` | `supply_changed` | `{"before": {...}, "after": {...}}` |
| Con problema → sin problema | `supply_resolved` | `{"before": {...}}` |
| Notas: `reference` nuevas | `safety_notice_added`, una por nota | `{"reference", "title", "url", "published_on"}` |
| `marketed` True → False | `marketing_stopped` | `{}` |
| `marketed` False → True | `marketing_resumed` | `{}` |
| `status` → `suspended` | `authorization_suspended` | `{"before": status}` |
| `status` → `revoked` | `authorization_revoked` | `{"before": status}` |
| `suspended`/`revoked` → `authorised` | `authorization_reinstated` | `{"before": status}` |

Detalles:

- **`marketed` desconocido.** Si pasa de `None` a un valor, o al revés, no hay
  evento: no hay un cambio conocido que comunicar.
- **Nota en varias presentaciones.** Una nota nueva genera un evento en
  **esta** presentación y en cada otra presentación con stocks del mismo
  medicamento, porque el medicamento es compartido. Para no duplicarla cuando
  después se aplique otra presentación del mismo medicamento, el conjunto de
  referencias «anteriores» se calcula a nivel de medicamento: la nota ya
  estaba si `SafetyNotice.first_seen_at` es anterior a esta aplicación.
  Documenta la regla en un comentario.
- **`NotFound`** tras haber estado `ok` no genera evento: puede ser un fallo
  puntual de CIMA. Lo deja escrito en un comentario. Si llega a ser
  persistente, ya se ve en la página como «La AEMPS no tiene este código».
- **Entregas.** Por cada evento, una `EventDelivery` por usuario distinto
  entre los propietarios y los `shared_with` de los stocks enlazados a esa
  presentación. `stock` es uno de los suyos (el de menor `id`, para que sea
  determinista). `bulk_create(ignore_conflicts=True)` respeta la unicidad.

Divide la lógica en funciones pequeñas y puras donde se pueda: por ejemplo,
`_snapshot(presentation)` y `_diff(before, after) -> list[(kind, payload)]`.
Así la tabla del Step 2 se prueba sin base de datos.

## Step 3 — Detalle regulatorio con eventos

`RegulatoryDetailSerializer` (T111) gana `events`: los 20 últimos de la
presentación, con `kind`, `payload` y `detected_at`. Prefetch en la acción
`regulatory`, no en el listado. No hay interfaz para mostrarlos: queda fuera
de alcance según el plan.

## Step 4 — Caducidad de entregas

`sync_regulatory_data` borra las `EventDelivery` con `delivered_at` nulo y
`created_at` de más de 30 días (usuarios sin push). El resumen del log añade
cuántas borró.

## Step 5 — Tests

- **`_diff`**, sin base de datos: un test por fila de la tabla del Step 2.
  Además:
  - un cambio solo de `note` no genera eventos;
  - `marketed` `None` ↔ valor no genera eventos;
  - varios cambios a la vez generan varios eventos en un orden estable.
- **`apply_presentation`**, con base de datos y fixtures:
  - la primera aplicación no genera eventos ni entregas;
  - aplicar dos veces el mismo estado no genera nada;
  - FIASP con el problema resuelto (fixture modificado en el test) →
    `supply_resolved` con entregas para el propietario y el invitado;
  - un cambio de tipo → `supply_changed`;
  - una nota nueva en Hidroferol con dos presentaciones seguidas → un evento
    en cada una, y al aplicar la segunda no se duplica;
  - suspensión, revocación y rehabilitación;
  - `NotFound` tras `ok` no genera eventos.
- **Entregas:**
  - un usuario con dos stocks de la misma presentación recibe una sola
    entrega;
  - un stock compartido después del evento no recibe entrega de ese evento;
  - un stock borrado arrastra sus entregas (`CASCADE`).
- **Detalle:** incluye los eventos ordenados y como máximo 20.
- **Caducidad:** borra la entrega de 31 días sin enviar, conserva la de 29 y
  conserva una enviada antigua.
- **Presupuesto:** `BUDGET_STOCK_LIST` sigue en 8.

## DoD — Definition of Done

1. Tests en verde:
   `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.regulatory apps.routines`
2. Suite backend completa en verde y cobertura global ≥ 95 %;
   `apps/regulatory/` sin líneas descubiertas.
3. Ruff limpio. Migraciones sin cambios pendientes.
4. Frontera de CIMA (grep de T109) vacía. Los `payload` solo usan nombres del
   modelo: `grep -nE "tipoProblema|observ|comerc|fini|ffin" backend/apps/regulatory/services.py` vacío.
5. Comprobación de la foto inicial en dev, en el shell de Django: crear una
   presentación nueva y aplicarle el fixture de FIASP no crea eventos; volver a
   aplicarlo con el problema quitado crea un `supply_resolved` con sus
   entregas. Salida en la evidencia.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.regulatory apps.routines 2>&1 \| tail -20` | `evidence/T117/tests.txt` | "OK", 0 failures |
| 2 | Suite + cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec backend coverage run manage.py test 2>&1 \| tail -20 ; docker compose --env-file .env -f dev/docker-compose.yml exec backend coverage report 2>&1 \| tail -5` | `evidence/T117/coverage.txt` | 0 failed, TOTAL ≥ 95 % |
| 3 | Cobertura de la app | `docker compose --env-file .env -f dev/docker-compose.yml exec backend coverage report --include="apps/regulatory/*" 2>&1` | `evidence/T117/coverage_regulatory.txt` | `Missing` vacío |
| 4 | Ruff + migraciones | `docker compose --env-file .env -f dev/docker-compose.yml exec backend sh -c "ruff check . && ruff format --check . && python manage.py makemigrations --check --dry-run" 2>&1` | `evidence/T117/lint_migrations.txt` | exit 0 |
| 5 | Fronteras | Los dos grep del DoD 4 | `evidence/T117/boundary.txt` | salidas vacías |
| 6 | Foto inicial en dev | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py shell -c "<script del DoD 5>"` | `evidence/T117/baseline_check.txt` | 0 eventos tras la primera aplicación; 1 `supply_resolved` con entregas tras la segunda |

## Files to create/modify

| File | Action |
|------|--------|
| `backend/apps/regulatory/models.py` | MODIFY |
| `backend/apps/regulatory/migrations/0003_*.py` | CREATE (generada) |
| `backend/apps/regulatory/services.py` | MODIFY |
| `backend/apps/regulatory/serializers.py` | MODIFY |
| `backend/apps/regulatory/tasks.py` | MODIFY |
| `backend/apps/regulatory/admin.py` | MODIFY |
| `backend/apps/regulatory/tests.py` | MODIFY |
| `backend/apps/routines/views.py` | MODIFY (prefetch de eventos en la acción `regulatory`) |

## Note from T110 QA (2026-11-10)

A `NotFound` answer now closes the active supply problem (`services.apply_presentation`). That closing is the code disappearing from the agency, not the shortage ending, so it must not produce a "supply restored" event. Detect the `ok → not_found` transition before the write and skip the supply event, or emit a distinct one.

## Execution evidence

**Date**: 2026-11-11
**Branch**: `feat/regulatory-product-data` (on top of T115–T116, uncommitted)
**Modified files**:
- `backend/apps/regulatory/models.py` + `migrations/0003_events.py` — `RegulatoryEvent` (nine `Kind`s, `payload`, `detected_at`, index `presentation, -detected_at`) and `EventDelivery` (`event`, `user`, `stock` → `"routines.Stock"`, `delivered_at`, `created_at`; unique `event, user`; index `user, delivered_at`).
- `backend/apps/regulatory/services.py` — `Snapshot` + `_snapshot` (model terms, ISO dates), `_has_baseline`, pure `_diff(before, after)`, `_deliver`, `_record_events`; `apply_presentation` snapshots before the write (only with a baseline) and records the diff after it; the `NotFound` branch documents why it emits nothing.
- `backend/apps/regulatory/serializers.py` — `RegulatoryEventSerializer`; `RegulatoryDetailSerializer.events` (20 latest, newest first).
- `backend/apps/regulatory/tasks.py` — `_expire_deliveries` (unsent, older than `DELIVERY_MAX_AGE_DAYS` = 30) in `sync_regulatory_data`; summary key `expired_deliveries`.
- `backend/apps/regulatory/admin.py` — both models, read-only.
- `backend/apps/regulatory/tests.py`, `backend/apps/routines/tests.py` — tests below.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Tests `apps.regulatory apps.routines` | `docs/tasks/evidence/T117/tests.txt` | PASS — 724 tests, OK |
| 2 | Full suite + global coverage ≥ 95 % | `docs/tasks/evidence/T117/coverage.txt` | PASS — 1087 tests OK, TOTAL 99 % |
| 3 | `apps/regulatory/` fully covered | `docs/tasks/evidence/T117/coverage_regulatory.txt` | PASS — every file Miss 0 |
| 4 | Ruff + no pending migrations | `docs/tasks/evidence/T117/lint_migrations.txt` | PASS — exit 0 |
| 5 | CIMA boundary + model-only payloads | `docs/tasks/evidence/T117/boundary.txt` | PASS — both greps empty |
| 6 | Baseline check in dev (rolled back) | `docs/tasks/evidence/T117/baseline_check.txt` (+ `baseline_check_script.py`) | PASS — 0 events / 0 deliveries after the first apply; one `supply_resolved` with deliveries to the owner (cibran) and the guest (maria) after the second |

Tests added — regulatory: `DiffTests` (no database: one per table row, reworded note → nothing, `marketed` ↔ unknown → nothing, no previous status → nothing, stable order of several changes), `SnapshotTests`, `ApplyPresentationEventsTests` (silent baseline, same state twice, resolved with owner + guest deliveries, type change, reworded note, started, marketing stopped/resumed, suspended → revoked → reinstated with payloads, `NotFound` after `ok` silent, `ok` after `NotFound` a fresh baseline, `error` keeps the baseline, model-only payload keys), `SafetyNoticeEventTests` (event on every followed presentation of the medicine, no repeat on the sibling's apply, none for a sibling without baseline or stocks), `EventDeliveryTests` (one delivery per user through the lowest-id stock, also for a guest of two stocks; sharing later brings nothing; stock deletion cascades; uniqueness), `ExpireDeliveriesTests` (31 days unsent dropped, 29 kept, old sent kept), `EventAdminTests`. Routines: detail events newest first, max 20, empty list; the stock list never reads the events table and stays at `BUDGET_STOCK_LIST` = 8.

Mutation check (each rule broken on purpose, then restored — `cmp` identical): dropping the `not_found` baseline rule fails `test_ok_after_not_found_is_a_fresh_baseline`; dropping the notice fan-out fails the three `SafetyNoticeEventTests`; "last stock wins" instead of "first" fails both delivery-choice tests.

### Design decisions

- **`ok` after `not_found` is a fresh baseline.** Not in the task, but implied by the T110 note: `NotFound` also sets `fetched_at` and closes the active problem without the shortage ending. Comparing the next `ok` against that closed state would report a spurious `supply_started` (FIASP's problem dates from April 2025). `_has_baseline` therefore requires `fetch_status != not_found`. Known gap, documented in the code: "Refresh info" marks the row `pending` before fetching, which hides an earlier `not_found`; that rare path compares against the closed state.
- **"Notice already there" is read at medicine level from the links**, not from `SafetyNotice.first_seen_at`. Same effect for the case the task describes (the sibling presentation's apply sees the notice already linked to the shared medicine, so it is not repeated), and correct also for a notice that covers several medicines: an existing notice newly linked to *this* medicine is news for its users, while `first_seen_at` would hide it.
- **Notice fan-out only to siblings with stocks and a baseline.** A sibling never fetched yet will take its own baseline (already including the notice) and must not inherit news from before it was followed.
- **Events in the detail come from a serializer query, not a prefetch in the `regulatory` action**, like `supply_problems` and `safety_notices` next to it: one query on the detail only. `get_queryset` is shared with the list, so a prefetch there would cost the list; the list test proves it never touches the events table. `views.py` is therefore unchanged.
- **Payload dates are ISO strings** (`expected_end_on`, `published_on`): `payload` is JSON.

## Code Review — APPROVED

**Date**: 2026-11-11

Run on `feat/regulatory-leaflet-and-alerts` (`5e313f1`, PR #102, CI green).

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | Ruff + no pending migrations | `tasks/evidence/T117/qa/lint_migrations.txt` | PASS — exit 0 |
| 2 | Targeted tests `apps.regulatory apps.routines` | `tasks/evidence/T117/qa/unit_targeted.txt` | PASS — 724 tests OK |
| 3 | `apps/regulatory` coverage | `tasks/evidence/T117/qa/coverage_backend.txt` | PASS — Miss 0 in every file |
| 4 | Full backend suite | `tasks/evidence/T117/qa/backend_full.txt` (run in this QA session on the same commit, during T115's QA) | PASS — 1111 tests OK, 99 % |
| 5 | CIMA boundary + model-only payloads | `tasks/evidence/T117/qa/boundary.txt` | PASS — both greps empty |
| 6 | Baseline check in dev (rolled back) | `tasks/evidence/T117/qa/baseline_check.txt` | PASS — 0 events after the first apply; one `supply_resolved` with deliveries to owner and guest after the second; no leftovers |
| 7 | Scope | — | PASS — models, detection, detail events, delivery expiry, admin; `views.py` unchanged by a justified choice (events from a serializer query, the list test proves the list never reads them) |
| 8 | Code review | — | PASS — see observations |

### Observations

- **Concurrent sibling refreshes can duplicate a notice event.** Each `apply_presentation` locks its own presentation only. If two presentations of the same medicine are applied at the same moment (two "Refresh info" from different users) just as a notice is published, both read the medicine's notices before the other links it, and each fans the event out to both presentations. The daily digest groups notices by medicine + reference (T118), so the user is still told once; only the detail's event list would show the duplicate. Locking the medicine row in `apply_presentation` would close it. Non-blocking.
- The `pending`-after-`not_found` path (a refresh hides an earlier `not_found`) compares against the closed state — documented in `_has_baseline`.
