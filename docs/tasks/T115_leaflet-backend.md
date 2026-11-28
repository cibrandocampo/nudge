# T115 — Prospecto en el backend: descarga, saneado, almacenamiento y endpoint

## Context

Plan: [docs/plans/regulatory-product-data.md](../plans/regulatory-product-data.md),
secciones 2, 4 (`MedicineLeaflet`) y 8.

Fase 2. CIMA ofrece el prospecto de casi todos los medicamentos dividido en
secciones HTML (≈99,5 % en las muestras):

- `GET docSegmentado/secciones/2?nregistro={n}` → la lista de secciones,
  `[{seccion, titulo, orden}]`. Para FIASP son 7: de «0 Introducción» a
  «6 Contenido del envase…».
- `GET docSegmentado/contenido/2?nregistro={n}&seccion={s}` con
  `Accept: text/html` → el HTML de esa sección. Sin esa cabecera devuelve
  texto plano.

El HTML tiene **966 atributos `style=""`** en el prospecto de FIASP, imágenes
como `data:` URI, y ni scripts ni clases. Pesa unos 110 KB por medicamento.

La app lo mostrará dentro de Nudge (T116), así que el backend tiene que
**sanearlo**: es HTML de terceros que acabará en `dangerouslySetInnerHTML`.
Además, la CSP de producción (`frontend/nginx-security-headers.conf`) bloquea
cualquier `style=""` del marcado y las imágenes que no sean `'self'` o `data:`.

El prospecto se guarda en **su propia tabla**, `MedicineLeaflet`, para que
ningún listado lo cargue a través de un join. En el repo no hay backend de
caché configurado (`CACHES` sin definir), y el volumen es pequeño.

Cuándo se descarga:
- cuando el medicamento es nuevo, al terminar su primera consulta;
- cuando tiene más de 30 días, en la sincronización diaria;
- con «Actualizar información» (`regulatory_refresh`, T111).

**Dependencies**: T111.

## Objective

Al terminar, `clients/aemps.py` tiene `fetch_leaflet` y `parse_leaflet`, y
`apps/regulatory/sanitize.py` limpia el HTML con una lista blanca estricta.
`MedicineLeaflet` guarda las secciones ya limpias, la tarea `fetch_leaflet` las
descarga en los tres momentos del plan, y `GET /api/stock/{id}/leaflet/` las
devuelve. La semilla incluye prospectos reales y todo está probado sin red,
también con HTML hostil.

## Step 1 — Dependencia `nh3`

Añade `nh3` a `backend/requirements.txt`, con la política del repo: la última
versión dentro de su major y `~=`. Reconstruye `backend` y `celery`.

## Step 2 — Saneado (`apps/regulatory/sanitize.py`)

Función `sanitize_leaflet_html(html: str) -> str` con `nh3.clean`. Es
independiente de la agencia.

- **Etiquetas permitidas:** `p, br, strong, b, em, i, u, sub, sup, ul, ol, li,
  table, thead, tbody, tr, td, th, h1–h6, img, a, span, div`.
- **Atributos permitidos:**
  - `td`/`th`: `colspan`, `rowspan`;
  - `img`: `src`, `alt`;
  - `a`: `href`.

  Ninguno más: `style`, `class`, `id`, `name` y todos los `on*` se eliminan.
- **`img`:** solo `src` con `data:image/(png|jpe?g|gif|webp);base64,`. Cualquier
  otra imagen se elimina entera.
- **`a`:** solo `href` `http://` o `https://`. Se añade
  `rel="noopener noreferrer"` y `target="_blank"` (`link_rel` y un
  `attribute_filter` de `nh3`). `javascript:` y `data:` en enlaces se eliminan.
- **`script`, `style`, `iframe`, `object`, `form`, `svg`, `math`:** se
  eliminan con su contenido.
- Se compactan los `span` y `div` que se quedan vacíos tras quitar los
  estilos, siempre que se pueda hacer sin un parser adicional. Si no, se
  dejan: no afectan a la seguridad.

## Step 3 — Cliente (`clients/aemps.py`)

- `parse_leaflet(secciones: list, contenidos: dict[str, str]) -> list[dict]`:
  devuelve `[{"key": seccion, "title": titulo, "html": <html crudo>}]`
  ordenado por `orden`. El saneado **no** va aquí, sino en el servicio: es
  independiente de la agencia.
- `fetch_leaflet(nregistro) -> list[dict] | None`:
  1. `FetchDisabled` si la red está apagada.
  2. `GET docSegmentado/secciones/2`.
  3. Lista vacía o 204 → `None`, que significa que no hay prospecto por
     secciones.
  4. Si no, un `GET docSegmentado/contenido/2` por sección con
     `Accept: text/html`. `_get_json` solo sabe pedir JSON, así que hace falta
     una variante `_get_text`, con la misma sesión, los mismos tiempos de
     espera y la misma pausa entre llamadas.
- Añade `secciones_<nregistro>.json` y `contenido_<nregistro>_<s>.html` de
  FIASP (`1161160012`) y de Hidroferol gotas a
  `test_data/aemps/`, grabados con `curl`, y apúntalos en el `README.md`.

## Step 4 — Modelo `MedicineLeaflet`

Campos del plan §4:

| Campo | Definición |
|-------|------------|
| `medicine` | `OneToOneField(Medicine, on_delete=CASCADE, related_name="leaflet")` |
| `sections` | `JSONField(default=list)` |
| `source_url` | `URLField(max_length=500, blank=True)` |
| `fetched_at` | `DateTimeField` |

`source_url` se rellena con `Medicine.leaflet_url`. Crea la migración y
registra el modelo en el admin, en solo lectura, sin mostrar el HTML en el
listado.

## Step 5 — Servicio y tarea

- `services.apply_leaflet(medicine_id, sections: list | None)`:
  - sanea cada `html` con `sanitize_leaflet_html`;
  - hace `update_or_create` de `MedicineLeaflet` con `fetched_at=now`;
  - con `None`, guarda `sections=[]`: hay registro, pero no secciones, y el
    frontend mostrará el enlace;
  - todo dentro de `transaction.atomic()`.
- `tasks.fetch_leaflet(medicine_id)`: mismos reintentos y tratamiento de
  `FetchDisabled`, `UpstreamUnavailable` y `UpstreamPayloadError` que
  `fetch_presentation` (T110). Si fallan todos los reintentos, se conserva el
  prospecto anterior.
- **Disparadores:**
  1. En `apply_presentation`, cuando el medicamento se crea, o cuando no tiene
     `leaflet`, encola `fetch_leaflet` con `on_commit`.
  2. `sync_regulatory_data`: tras refrescar, recorre los medicamentos con
     presentaciones enlazadas cuyo `leaflet.fetched_at` tenga más de 30 días,
     o que no tengan prospecto, y lo descarga de forma síncrona, uno a uno,
     aislando los errores.
  3. `regulatory_refresh` (T111) encola también `fetch_leaflet` para su
     medicamento, con el mismo umbral de 60 s.

## Step 6 — Endpoint

`@action(detail=True, methods=["get"], url_path="leaflet")` en `StockViewSet`,
visible para el propietario y los invitados:

| Caso | Respuesta |
|------|-----------|
| Sin presentación o sin medicamento | `404` `{"code": "no_national_code"}` |
| Con medicamento pero sin prospecto todavía | `404` `{"code": "leaflet_pending"}` |
| Con prospecto | `200` `{"sections": [...], "source_url": "...", "fetched_at": "...", "language": "es"}` |

Usa `select_related("presentation__medicine__leaflet")` **solo en esta
acción**, no en `get_queryset`: el listado no debe cargar prospectos.

## Step 7 — Semilla

En `_create_regulatory` (T111), aplica también el prospecto de FIASP y el de
Hidroferol desde sus fixtures (`parse_leaflet` y después `apply_leaflet`), sin
red. Añade `MedicineLeaflet` al `_wipe()`.

## Step 8 — Tests

- **`sanitize_leaflet_html`**, un test por vector:
  - desaparecen `<script>alert(1)</script>`, `<img src=x onerror=…>`,
    `<a href="javascript:…">`, `<a href="data:text/html,…">`,
    `<iframe>`, `<svg onload>`, `<style>` y `<math>`;
  - desaparecen `style="…"` y `class="…"`;
  - una `img` `data:image/png;base64,…` se conserva y una `img` `https://…` se
    elimina;
  - los enlaces `https` llevan `rel` y `target`;
  - las tablas conservan `colspan`.
  - Sobre los fixtures reales de FIASP: `style=`, `on\w+=` y `javascript:` no
    aparecen en la salida (con expresión regular), y el texto «Qué es Fiasp»
    sigue presente.
- **`parse_leaflet`:** orden por `orden`, y títulos y claves correctos.
- **`fetch_leaflet`:** la secuencia de llamadas, el `Accept: text/html` en
  los contenidos, que una lista vacía da `None` y que con la red apagada lanza
  `FetchDisabled`.
- **`apply_leaflet`:** guarda el HTML saneado, actualiza en lugar de duplicar,
  y con `None` guarda `sections=[]`.
- **Disparadores:**
  - un medicamento nuevo encola el prospecto y uno con prospecto no lo hace
    (`captureOnCommitCallbacks`);
  - la sincronización refresca el de 31 días y deja el de 29;
  - `regulatory_refresh` encola el prospecto.
- **Endpoint:** los tres casos de la tabla del Step 6, y que un extraño
  recibe `404`.
- **Presupuesto:** `BUDGET_STOCK_LIST` sigue en 8, y el SQL del listado no
  menciona la tabla del prospecto.

## DoD — Definition of Done

1. Tests en verde:
   `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.regulatory apps.routines apps.core`
2. Suite backend completa en verde y cobertura global ≥ 95 %;
   `apps/regulatory/` sin líneas descubiertas.
3. Ruff limpio. Migraciones sin cambios pendientes.
4. `nh3` fijado en `requirements.txt`.
5. Frontera de CIMA: mismo grep que en T109, vacío. `sanitize.py` no menciona
   CIMA (`grep -niE "cima|aemps" backend/apps/regulatory/sanitize.py` vacío).
6. El listado no carga prospectos: test del Step 8, y
   `grep -n "leaflet" backend/apps/routines/views.py` solo aparece en la
   acción `leaflet`.
7. Semilla aplicada sin errores con la red apagada, y los dos prospectos
   presentes.
8. Comprobación con red real en dev: «Actualizar información» sobre
   «Ibuprofen 600mg» crea su `MedicineLeaflet`, y
   `GET /api/stock/<id>/leaflet/` devuelve secciones sin `style=` (compruébalo
   con `grep -c 'style='` sobre la respuesta, que debe dar `0`).

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.regulatory apps.routines apps.core 2>&1 \| tail -20` | `evidence/T115/tests.txt` | "OK", 0 failures |
| 2 | Suite + cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec backend coverage run manage.py test 2>&1 \| tail -20 ; docker compose --env-file .env -f dev/docker-compose.yml exec backend coverage report 2>&1 \| tail -5` | `evidence/T115/coverage.txt` | 0 failed, TOTAL ≥ 95 % |
| 3 | Cobertura de la app | `docker compose --env-file .env -f dev/docker-compose.yml exec backend coverage report --include="apps/regulatory/*" 2>&1` | `evidence/T115/coverage_regulatory.txt` | `Missing` vacío |
| 4 | Ruff + migraciones | `docker compose --env-file .env -f dev/docker-compose.yml exec backend sh -c "ruff check . && ruff format --check . && python manage.py makemigrations --check --dry-run" 2>&1` | `evidence/T115/lint_migrations.txt` | exit 0 |
| 5 | Fronteras | grep de T109 y `grep -niE "cima\|aemps" backend/apps/regulatory/sanitize.py` | `evidence/T115/boundary.txt` | las dos salidas vacías |
| 6 | Listado sin prospecto | `grep -n "leaflet" backend/apps/routines/views.py` | `evidence/T115/views_leaflet.txt` | solo dentro de la acción `leaflet` |
| 7 | Prospecto real saneado | `curl` del DoD 8 `\| grep -c 'style='` | `evidence/T115/live_leaflet.txt` | `0`, con secciones presentes |

## Files to create/modify

| File | Action |
|------|--------|
| `backend/requirements.txt` | MODIFY |
| `backend/apps/regulatory/sanitize.py` | CREATE |
| `backend/apps/regulatory/clients/aemps.py` | MODIFY |
| `backend/apps/regulatory/models.py` | MODIFY |
| `backend/apps/regulatory/migrations/0002_medicineleaflet.py` | CREATE (generada) |
| `backend/apps/regulatory/services.py` | MODIFY |
| `backend/apps/regulatory/tasks.py` | MODIFY |
| `backend/apps/regulatory/admin.py` | MODIFY |
| `backend/apps/regulatory/tests.py` | MODIFY |
| `backend/apps/regulatory/test_data/aemps/*` | CREATE (secciones y contenidos) |
| `backend/apps/regulatory/test_data/aemps/README.md` | MODIFY |
| `backend/apps/routines/views.py` | MODIFY |
| `backend/apps/core/management/commands/seed.py` | MODIFY |

## Execution evidence

**Date**: 2026-11-10
**Branch**: `feat/regulatory-product-data` (on top of PR #101, uncommitted)
**Modified files**:
- `backend/requirements.txt` — `nh3~=0.3.7` (latest of its 0.3 line); `backend` and `celery` rebuilt.
- `backend/apps/regulatory/sanitize.py` — new. `sanitize_leaflet_html` with `nh3.clean`: the Step 2 allowlist, `img` only with a `data:image/(png|jpe?g|gif|webp);base64,` source (any other image removed entirely), `a` only with an `http(s)` `href` plus `rel="noopener noreferrer"` and `target="_blank"`, `script/style/iframe/object/form/svg/math` removed with their content. Agency-neutral.
- `backend/apps/regulatory/clients/aemps.py` — `parse_leaflet`, `parse_recorded_leaflet` (for the seed, like `parse_recorded`), `fetch_leaflet`; `_get_json` split into `_get` (status handling, per-call `Accept`) + `_get_json` + `_get_text`. Module docstring records the leaflet behaviour of CIMA.
- `backend/apps/regulatory/models.py` + `migrations/0002_medicineleaflet.py` — `MedicineLeaflet` (plan §4) and `Medicine.leaflet_url` (see decisions).
- `backend/apps/regulatory/services.py` — `apply_leaflet`, `refresh_leaflet`, `enqueue_leaflet_fetch`, `enqueue_refresh`; `apply_presentation` stores `leaflet_url` and enqueues the leaflet of a medicine that has none (`enqueue_leaflet=True` by default); `refresh_presentation` passes the flag through.
- `backend/apps/regulatory/tasks.py` — `fetch_leaflet` task (same retries and error handling as `fetch_presentation`); `sync_regulatory_data` refreshes presentations with `enqueue_leaflet=False`, then `_refresh_leaflets` (missing or > `LEAFLET_MAX_AGE_DAYS` = 30, linked medicines only, one by one, errors isolated); summary gains `leaflets` / `leaflet_errors`.
- `backend/apps/regulatory/serializers.py` — `MedicineLeafletSerializer` (`sections`, `source_url`, `fetched_at`, `language`).
- `backend/apps/regulatory/admin.py` — `MedicineLeafletAdmin`, read-only: list shows medicine, section count, date; detail shows section titles, never the HTML.
- `backend/apps/routines/views.py` — `leaflet` action (`GET /api/stock/{id}/leaflet/`, owner + guests); `regulatory_refresh` calls `enqueue_refresh`.
- `backend/apps/core/management/commands/seed.py` — FIASP and Hidroferol leaflets from fixtures (`parse_recorded_leaflet` → `apply_leaflet`), no background fetch (`enqueue_leaflet=False`); `MedicineLeaflet` in `_wipe()`.
- `backend/apps/regulatory/test_data/aemps/` — `secciones_*.json` + `contenido_*_<s>.html` for FIASP (1161160012) and Hidroferol (55315), recorded with `curl`; README updated.
- `backend/apps/regulatory/tests.py`, `backend/apps/routines/tests.py` — tests below.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Tests `apps.regulatory apps.routines apps.core` | `docs/tasks/evidence/T115/tests.txt` | PASS — 747 tests, OK |
| 2 | Full suite + global coverage ≥ 95 % | `docs/tasks/evidence/T115/coverage.txt` | PASS — 1044 tests OK, TOTAL 99 % |
| 3 | `apps/regulatory/` fully covered (+ `routines/views.py`) | `docs/tasks/evidence/T115/coverage_regulatory.txt` | PASS — every file Miss 0, TOTAL 100 % |
| 4 | Ruff + no pending migrations | `docs/tasks/evidence/T115/lint_migrations.txt` | PASS — exit 0 |
| 5 | `nh3` pinned | `docs/tasks/evidence/T115/requirements_nh3.txt` | PASS — `nh3~=0.3.7` |
| 6 | CIMA boundary + `sanitize.py` agency-free | `docs/tasks/evidence/T115/boundary.txt` | PASS — no production file outside `clients/aemps.py` names CIMA fields (the two hits are fixture names in `routines/tests.py`, present at HEAD since T111); `sanitize.py` grep empty |
| 7 | List never loads leaflets | `docs/tasks/evidence/T115/views_leaflet.txt` + `test_the_list_never_touches_the_leaflet_table` | PASS — in `views.py` only the two import lines and the `leaflet` action; the list SQL never names `regulatory_medicineleaflet`, budget still 8 |
| 8 | Seed offline, two leaflets | `docs/tasks/evidence/T115/seed_offline.txt` | PASS — `REGULATORY_FETCH_ENABLED=False`: FIASP 7 sections, Hidroferol 7 sections; Ibuprofen without leaflet |
| 9 | Live check on Ibuprofen | `docs/tasks/evidence/T115/live_leaflet.txt` | PASS — 404 `leaflet_pending` → "Refresh info" → 200 with 7 sections ~2 s later; `grep -c 'style='` = 0; one single leaflet download (timestamped CIMA calls) |

Tests added (regulatory): `SanitizeLeafletHtmlTests` (one per vector + the real FIASP leaflet: no `style=`, no `on…=`, no `javascript:`, «Qué es Fiasp» kept, its `data:image/jpg` kept), `ParseLeafletTests`, `FetchLeafletTests` (call sequence with `Accept` per call, 204 / `[]` / "no sections" error → `None`, another error object untrusted, disabled → `FetchDisabled`), `ApplyLeafletTests`, `LeafletTriggerTests`, `FetchLeafletTaskTests`, `SyncLeafletTests` (missing fetched, 31 days refreshed, 29 days left, unlinked skipped, unavailable counted and old kept), `LeafletAdminTests`, seed assertions. Routines: `StockLeafletTests` (the three cases + guest 200 + stranger 404), refresh enqueue tests, list budget test.

### Design decisions

- **`Medicine.leaflet_url` added as a column.** The task fills `source_url` from `Medicine.leaflet_url`, but T110 only parsed it (`MedicineData.leaflet_url`) and never stored it. A column (in the same migration) keeps the services agency-neutral; reading it back out of `raw` would need CIMA field names outside the client. Existing medicines get it on their next refresh (the daily sync refreshes them all).
- **"No sectioned leaflet" as CIMA really says it.** Verified live: an unknown `nregistro` answers **200 `{"error": "No existen secciones…"}`**, not 204 or `[]`. All three mean `None`; any *other* error object raises `UpstreamPayloadError`, because storing it as "no sections" would wipe a good leaflet.
- **No duplicate downloads.** First live run showed two workers downloading Ibuprofen's leaflet in parallel: "Refresh info" enqueued it, and so did the presentation fetch once applied (the medicine had none). Now `enqueue_refresh` only enqueues a leaflet that is already stored (to refresh it); a missing one is left to `apply_presentation`. Covered end to end (`test_a_missing_leaflet_is_fetched_once_per_refresh`, red on the old logic); second live run: one download. Likewise the daily sync passes `enqueue_leaflet=False` (it fetches missing leaflets itself in the same run) and the seed too (it must never reach the agency — it runs before every E2E test).
- **`span` is unwrapped, not kept.** With every attribute stripped a `span` means nothing; leaving it out of the allowlist makes nh3 drop the tag and keep its text — the "compaction" of Step 2 without another parser. `div` stays (block structure). FIASP goes from 113 852 to 50 956 characters.
- **Images without a valid source are removed whole** by a regex over nh3's own output (always double-quoted attributes, so an `alt` with `>` is handled — tested).
- **Leaflet lookup in the action** is one `MedicineLeaflet` query (with `select_related("medicine")` for the language) instead of a `select_related("presentation__medicine__leaflet")` re-read of the stock: `get_object()` already loaded the stock and its medicine, so this is the same single join-free query and leaves `get_queryset` untouched.
- **Network guard in `regulatory/tests.py`.** A module-level patch makes any request that escapes the per-test patches fail with "A test reached the network". It caught four existing sync tests that would have downloaded live leaflets (fixed by patching `fetch_leaflet` in that class).
- **Celery must be restarted after editing tasks** (it does not autoreload): the first live check ran on a worker that predated `fetch_leaflet`.

## Code Review — APPROVED

**Date**: 2026-11-11

Run on `feat/regulatory-leaflet-and-alerts` (`5e313f1`, PR #102: T115–T120 in one commit, tree identical to the one T120 verified).

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | Ruff check + format | `tasks/evidence/T115/qa/ruff_check.txt`, `ruff_format.txt` | PASS |
| 2 | No pending migrations | `tasks/evidence/T115/qa/migrations.txt` | PASS — "No changes detected" |
| 3 | Targeted tests `apps.regulatory apps.routines apps.core` | `tasks/evidence/T115/qa/unit_targeted.txt` | PASS — 790 tests OK |
| 4 | Coverage of the app + `routines/views.py` | `tasks/evidence/T115/qa/coverage_backend.txt` | PASS — Miss 0 everywhere, 100 % |
| 5 | Full backend suite | `tasks/evidence/T115/qa/backend_full.txt` | PASS — 1111 tests OK, 99 % |
| 6 | CIMA boundary, agency-free sanitiser, list without leaflet, `nh3` pinned | `tasks/evidence/T115/qa/dod_boundary_views_req.txt` | PASS — boundary and sanitiser greps empty; `views.py` names the leaflet only in two imports and the action; `nh3~=0.3.7` |
| 7 | Seed offline, two leaflets | `tasks/evidence/T115/qa/dod_seed_offline.txt` | PASS — FIASP and Hidroferol 7 sections each, 0 `style=`; Ibuprofen without |
| 8 | Live leaflet (real CIMA) | `tasks/evidence/T115/qa/dod_live_leaflet.txt` | PASS — 404 `leaflet_pending` → refresh → 200 with 7 sections ~2 s later, `style=` 0, one single sections call (the duplicate-download fix holds) |
| 9 | Scope | — | PASS — every Step delivered; the extra `Medicine.leaflet_url` column is justified in the execution evidence |
| 10 | Code review | — | PASS — see observations |

### Observations

- **Leaflet task time limit.** `fetch_leaflet` runs 1 + N calls (8 for a typical leaflet) with a `(5, 15)` s timeout each, so a very slow CIMA can exceed `soft_time_limit=100`; `SoftTimeLimitExceeded` is not caught, so the task ends without a retry (the stored leaflet is kept and the monthly sync tries again). Non-blocking; a higher limit or catching it as `UpstreamUnavailable` would close it.
- **"No sections" detection relies on CIMA's wording** (`"No existen secciones"`); a reworded message would surface as an untrusted payload (logged, leaflet kept) rather than wrong data — the safe side. Documented in the client.
- `views.py` mentions the leaflet in two import lines besides the action (DoD 6 literally asks only the action); the real guarantee — the list SQL never touches `regulatory_medicineleaflet` — is tested.
