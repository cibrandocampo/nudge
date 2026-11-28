# T118 — Push diario con los cambios regulatorios

## Context

Plan: [docs/plans/regulatory-product-data.md](../plans/regulatory-product-data.md),
sección 9 (Digest).

T117 genera una `EventDelivery` por usuario y evento, con `delivered_at` nulo.
Esta tarea las **envía**:

- una sola notificación por usuario y día, a su `daily_notification_time`;
- como una notificación aparte del aviso diario de rutinas.

Cómo funciona hoy el pipeline (`backend/apps/notifications/`):

- `check_notifications` (`tasks.py:22`) se ejecuta cada 5 minutos desde beat.
  Recorre los usuarios activos con suscripciones push y, para cada uno,
  calcula `now_local` con su `timezone` y llama a `_check_daily_heads_up`.
- `_check_daily_heads_up` (`tasks.py:159-211`) construye `target_dt` con
  `daily_notification_time` y sale si
  `abs(now_local - target_dt) > DAILY_WINDOW_MINUTES*60`
  (`DAILY_WINDOW_MINUTES = 5`). Esta tarea es el **segundo uso** de esa
  ventana horaria: extráela a un helper.
- El control de duplicados de rutinas va **por rutina**
  (`NotificationState.last_daily_notification`). Para el resumen regulatorio
  la deduplicación la dan las propias entregas: una entrega enviada tiene
  `delivered_at`.
- `push.py`:
  - `send_push_notification(user, *, title, body, type, data=None, actions=None)`;
  - las constantes `TYPE_*` (`push.py:14-20`);
  - `_MSGS` con claves planas por idioma `en`/`es`/`gl`, y `_m(user, key, **kw)`.
- El service worker (`frontend/src/sw.js:165`) usa como `tag` el `type`, así
  que un resumen nuevo sustituye al anterior si sigue visible. El enrutado al
  pulsar es T119.

Reglas del resumen:

- **Contenido.** Una entrega es una línea («FIASP: problema de suministro»),
  con estas reglas:
  - una nota de seguridad que llegó a varias presentaciones del mismo
    medicamento se cuenta **una vez**: se agrupa por
    (`medicine_id`, `payload.reference`);
  - con un único cambio, el título es «Novedades de tu medicamento» y el cuerpo
    es esa línea;
  - con varios, el cuerpo es «N cambios en tus medicamentos» seguido de los
    nombres.
- **Nombre que se muestra.** El nombre del **stock** del usuario
  (`delivery.stock.name`), no el oficial: es el nombre que él reconoce.
- **`data`:**
  - `{"stock_id": id}` si todas las entregas son del mismo stock;
  - si no, `{"path": "/inventory"}`.
- **Concurrencia.** Las entregas pendientes del usuario se bloquean
  (`select_for_update`) dentro de una transacción, se envía el push y se
  marcan con `delivered_at`. Dos ejecuciones de `check_notifications` en la
  misma ventana no envían dos veces.
- **Sin suscripciones.** `check_notifications` ya solo recorre usuarios con
  suscripciones. Las entregas de los demás caducan a los 30 días (T117).

**Dependencies**: T117.

## Objective

Al terminar, cada usuario con push recibe, a su hora de aviso diario, una única
notificación con los cambios regulatorios pendientes. Está traducida a su
idioma, la misma nota no aparece dos veces, lleva `data` para abrir el producto
o el inventario, y no se repite. La ventana horaria es un helper compartido por
el aviso de rutinas y el resumen. Todo probado con el tiempo inyectado, como
los tests actuales de `CheckDailyHeadsUpTest`.

## Step 1 — Helper de la ventana horaria

En `apps/notifications/tasks.py`, extrae
`_within_daily_window(user, now_local) -> bool` de `_check_daily_heads_up`.
Úsalo en las dos funciones. El comportamiento del aviso de rutinas **no
cambia**: sus tests actuales deben seguir en verde sin tocarlos.

## Step 2 — `_check_regulatory_digest`

`_check_regulatory_digest(user, now_utc, now_local)`:

1. Si no está dentro de la ventana, termina.
2. Dentro de `transaction.atomic()`, toma
   `EventDelivery.objects.select_for_update().filter(user=user, delivered_at__isnull=True)`
   con `select_related("event__presentation__medicine", "stock")`.
3. Sin entregas, termina.
4. Construye las líneas aplicando la agrupación de notas y las pasa a
   `notify_regulatory_digest`.
5. Marca todas las entregas con `delivered_at=now_utc`.
6. Si el envío lanza una excepción, la transacción se revierte y las entregas
   siguen pendientes para el día siguiente. Documenta esa decisión.

`check_notifications` lo llama justo después de `_check_daily_heads_up`, con la
misma gestión de errores por usuario: un fallo con un usuario no detiene al
resto.

## Step 3 — `push.py`

- `TYPE_REGULATORY_DIGEST = "regulatory_digest"`.
- `notify_regulatory_digest(user, lines: list[tuple[str, str]], data: dict)`.
  Cada línea es `(nombre_del_stock, clave_de_evento)`.
- En `_MSGS`, para `en`, `es` y `gl`:
  - `regulatory_digest_title_one`
  - `regulatory_digest_title_many`
  - `regulatory_digest_body_many`, con `{count}` y `{names}`
  - una clave por cada uno de los nueve `kind`, con el prefijo
    `regulatory_event_` (por ejemplo, «problema de suministro», «suministro
    restablecido», «nueva nota de seguridad», «ya no se comercializa»,
    «autorización suspendida»…)

  Textos breves, comprensibles para un paciente.
- Los nombres de la lista se recortan: como mucho tres y «…» si hay más,
  dentro del límite razonable de una notificación.

## Step 4 — Tests (`apps/notifications/tests.py`)

Con el tiempo inyectado como argumento, como `CheckDailyHeadsUpTest`, y
`patch("apps.notifications.push.send_push_notification")`. Un concepto por
test:

- **Ventana horaria:**
  - `_within_daily_window` dentro, en el borde de ±5 min y fuera;
  - el aviso de rutinas sigue igual (los tests existentes, sin modificar).
- **Resumen:**
  - fuera de la ventana no envía;
  - sin entregas no envía;
  - con una entrega usa el título `one`, `data.stock_id` y la clave del evento
    traducida al idioma del usuario (un caso en `es` y otro en `gl`);
  - con varias de distintos stocks usa el título `many`, el recuento y
    `data.path = "/inventory"`;
  - la misma nota en dos presentaciones del mismo medicamento cuenta una vez;
  - tras enviar, las entregas tienen `delivered_at`, y una segunda llamada en
    la misma ventana no envía;
  - si `send_push_notification` lanza una excepción, las entregas siguen
    pendientes;
  - un usuario no recibe las entregas de otro.
- **`check_notifications`:** con un usuario a su hora y una entrega pendiente,
  llama a `notify_regulatory_digest` una vez.

## DoD — Definition of Done

1. Tests en verde:
   `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.notifications apps.regulatory`
2. Los tests existentes de `CheckDailyHeadsUpTest` pasan **sin modificarlos**:
   `git diff --stat backend/apps/notifications/tests.py` solo muestra
   adiciones, y `git diff backend/apps/notifications/tests.py | grep "^-" | grep -v "^---"`
   sale vacío.
3. Suite backend completa en verde y cobertura global ≥ 95 %;
   `apps/notifications/tasks.py` y `push.py` sin líneas descubiertas nuevas.
4. Ruff limpio.
5. Paridad de `_MSGS`: los tres idiomas tienen las mismas claves (un test lo
   comprueba comparando los conjuntos de claves).
6. Comprobación en dev con push real:
   - crea una `EventDelivery` pendiente para user1 desde el shell;
   - pon su `daily_notification_time` dos minutos más tarde;
   - con una suscripción push activa en el navegador, llega una notificación
     «Novedades de tu medicamento» en el siguiente ciclo de
     `check_notifications`.

   Captura y logs de celery en la evidencia. Después restaura la semilla.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.notifications apps.regulatory 2>&1 \| tail -20` | `evidence/T118/tests.txt` | "OK", 0 failures |
| 2 | Tests de rutinas sin tocar | `git diff backend/apps/notifications/tests.py \| grep "^-" \| grep -v "^---"` | `evidence/T118/tests_untouched.txt` | salida vacía |
| 3 | Suite + cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec backend coverage run manage.py test 2>&1 \| tail -20 ; docker compose --env-file .env -f dev/docker-compose.yml exec backend coverage report 2>&1 \| tail -5` | `evidence/T118/coverage.txt` | 0 failed, TOTAL ≥ 95 % |
| 4 | Cobertura de notifications | `docker compose --env-file .env -f dev/docker-compose.yml exec backend coverage report --include="apps/notifications/*" 2>&1` | `evidence/T118/coverage_notifications.txt` | sin líneas nuevas en `Missing` |
| 5 | Ruff | `docker compose --env-file .env -f dev/docker-compose.yml exec backend sh -c "ruff check . && ruff format --check ." 2>&1` | `evidence/T118/ruff.txt` | exit 0 |
| 6 | Push real en dev | Procedimiento del DoD 6 y `docker compose --env-file .env -f dev/docker-compose.yml logs celery --since 10m 2>&1 \| grep -i regulatory` | `evidence/T118/live_push.txt`, `evidence/T118/visual/push.png` | notificación recibida, entregas marcadas |

## Files to create/modify

| File | Action |
|------|--------|
| `backend/apps/notifications/tasks.py` | MODIFY |
| `backend/apps/notifications/push.py` | MODIFY |
| `backend/apps/notifications/tests.py` | MODIFY |

## Execution evidence

**Date**: 2026-11-11
**Branch**: `feat/regulatory-product-data` (on top of T115–T117, uncommitted)
**Modified files**:
- `backend/apps/notifications/tasks.py` — `_within_daily_window(user, now_local)` extracted from `_check_daily_heads_up` (which now calls it; behaviour unchanged); `_digest_lines` (one line per change, a safety notice counted once per medicine + reference); `_check_regulatory_digest(user, now_utc, now_local)` (window → lock the user's pending deliveries with `select_for_update(of=("self",))` → lines + `data` → `notify_regulatory_digest` → mark `delivered_at`; a raise rolls back and leaves them pending); `check_notifications` calls it right after the heads-up, in its own `try/except` so one user's failure does not stop the run.
- `backend/apps/notifications/push.py` — `TYPE_REGULATORY_DIGEST`; `_MSGS` gains the digest titles/body and the nine `regulatory_event_*` texts in `en`/`es`/`gl` (wording aligned with the app's own `regulatory.*` strings); `notify_regulatory_digest(user, lines, data)` — one change spelled out ("Insulina rápida: suministro restablecido"), several counted with up to three distinct stock names, then "…".
- `backend/apps/notifications/tests.py` — additions only (see tests_untouched).

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Tests `apps.notifications apps.regulatory` | `docs/tasks/evidence/T118/tests.txt` | PASS — 386 tests, OK |
| 2 | Existing tests untouched | `docs/tasks/evidence/T118/tests_untouched.txt` | PASS — 280 insertions, 0 deletions; the `^-` grep is empty |
| 3 | Full suite + global coverage ≥ 95 % | `docs/tasks/evidence/T118/coverage.txt` | PASS — 1111 tests OK, TOTAL 99 % |
| 4 | Notifications coverage | `docs/tasks/evidence/T118/coverage_notifications.txt` | PASS — `tasks.py` and `push.py` 100 % (the 9 lines `tasks.py` already left uncovered at HEAD are now covered too) |
| 5 | Ruff | `docs/tasks/evidence/T118/ruff.txt` | PASS — exit 0 |
| 6 | `_MSGS` parity | `PushMessageParityTest` + `test_every_event_kind_has_a_text_in_every_language` | PASS |
| 7 | Real push through the dev pipeline | `docs/tasks/evidence/T118/live_setup.txt`, `live_setup_run2.txt`, `live_push.txt` | PASS — see below; no OS screenshot (see decisions) |

**Live check (DoD 6).** A real change through the real detection (FIASP's recorded answer applied to cibran's "Fast-acting insulin" without, then with, its problem), `daily_notification_time` set two minutes ahead, then the untouched beat cycle of `check_notifications` in the restarted `celery` worker. Both runs: `Regulatory digest sent to user cibran (1 changes)` and `Push delivered … type=regulatory_digest` in the celery log, the delivery marked `delivered_at` at that second. Run 2, decrypted from the bytes the push service received:
`{"title": "News about your medicine", "body": "Fast-acting insulin: supply problem", "type": "regulatory_digest", "data": {"stock_id": 102612}}` (cibran's language is `en`). Seed restored afterwards (0 subscriptions, 0 events, 0 deliveries).

Tests added — `WithinDailyWindowTest` (at, ±5 min edges, outside); `CheckRegulatoryDigestTest` (outside window, no deliveries, one change in `es` and in `gl` with `data.stock_id`, several stocks → `many` + count + `/inventory`, several changes on one stock → that stock, one notice on two presentations counted once and both marked, two notices = two, sent → marked and a second call in the window sends nothing, a raising send leaves them pending, another user's deliveries untouched); `NotifyRegulatoryDigestTest` (three names then "…", a stock named once, every kind has text in every language); `PushMessageParityTest`; `CheckNotificationsRegulatoryDigestTest` (one digest for a user at their time; a failing digest is logged and the run goes on); `CheckNotificationsEdgeCasesTest` (pre-existing gaps of `tasks.py`: invalid timezone with a subscription, a shared routine processed once, a failing routine logged, a reminder recipient with an invalid timezone).

### Design decisions

- **A stand-in push service instead of a browser.** Dev had no subscription (the seed wipes them) and a real one needs a browser granting notification permission. The check created a subscription for cibran with freshly generated P-256 keys whose endpoint is a tiny HTTP receiver inside the compose network: everything else is production code — beat, `check_notifications`, `pywebpush` with the real VAPID keys, `aes128gcm` encryption — and decrypting with the subscription's private key shows exactly what the service worker would get. What it does not show is the OS drawing it; the service worker already renders every `type` the same way (`tag` = `type`, T119 routes the click).
- **A raise rolls back; an absorbed failure counts as sent.** `send_push_notification` swallows per-subscription errors (and is a no-op without VAPID keys), as for every other notification type, so only an unexpected exception keeps the deliveries pending for the next day; stale ones expire after 30 days (T117).
- **`select_for_update(of=("self",))`** locks only the delivery rows, so the joined tables never block and the clause stays valid if a nullable join is added later.
- **The digest has its own `try/except` in `check_notifications`**, as the task asks; the heads-up call keeps its existing behaviour (out of scope).
- **Pre-existing uncovered lines of `tasks.py` covered** (four added tests), since the file is modified by this task and QA requires it fully covered.

## Code Review — APPROVED

**Date**: 2026-11-11

Run on `feat/regulatory-leaflet-and-alerts` (`5e313f1`, PR #102, CI green).

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | Ruff | `tasks/evidence/T118/qa/ruff.txt` | PASS |
| 2 | Tests `apps.notifications apps.regulatory` | `tasks/evidence/T118/qa/unit_targeted.txt` | PASS — 386 tests OK |
| 3 | Existing tests untouched (diff vs `origin/main`) | `tasks/evidence/T118/qa/tests_untouched.txt` | PASS — 280 insertions, 0 deletions |
| 4 | `tasks.py` / `push.py` coverage | `tasks/evidence/T118/qa/coverage_backend.txt` | PASS — both 100 % |
| 5 | `_MSGS` parity | `tasks/evidence/T118/qa/msgs_parity.txt` | PASS |
| 6 | Full backend suite | `tasks/evidence/T118/qa/backend_full.txt` (same commit, this session) | PASS — 1111 OK, 99 % |
| 7 | Real push in dev (stand-in push service) | `tasks/evidence/T118/qa/live_setup.txt`, `live_push.txt` | PASS — a different case from the execution: `marketing_stopped`, user language `es` → decrypted `{"title": "Novedades de tu medicamento", "body": "Fast-acting insulin: ya no se comercializa", "data": {"stock_id": 105376}}`, delivery marked, one digest logged; seed restored |
| 8 | Scope and code review | — | PASS — window helper shared, heads-up behaviour unchanged (its tests untouched and green), deliveries locked and marked in one transaction, rollback on a raising send, a notice counted once |

### Observations

- **Found during this QA, not caused by T118: the embedded Celery beat can die and stay dead.** The first live attempt sent nothing: beat (run inside the worker with `-B`, schedule in `/tmp/celerybeat-schedule`) had crashed at 01:22 UTC with `sqlite3.OperationalError: locking protocol` while syncing its shelve (`tasks/evidence/T118/qa/beat_crash.txt`), and no scheduled task ran after it while the worker stayed up. A `restart celery` brought it back and the second attempt passed. The production `docker-compose.yml` uses the same `worker -B --schedule /tmp/celerybeat-schedule`, so there a crash would silently stop every scheduled job — routine notifications, the daily digest, the regulatory sync — until a restart. Worth its own `/fix` (a separate `beat` service with `restart: unless-stopped`, or a schedule store that is not Python 3.13's default `dbm.sqlite3`).
- A push that `send_push_notification` absorbs (endpoint error, no VAPID keys) counts as delivered, as for every other type — documented in `_check_regulatory_digest`.
