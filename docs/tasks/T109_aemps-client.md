# T109 — Cliente de la AEMPS (CIMA) y formato estándar de datos

## Context

Plan: [docs/plans/regulatory-product-data.md](../plans/regulatory-product-data.md),
secciones «Principle», 2 y 3.

Nudge va a enlazar cada stock con los datos oficiales de su medicamento en
CIMA, la API pública de la AEMPS (`https://cima.aemps.es/cima/rest/`): nombre
oficial, estado de la autorización, problemas de suministro, notas de seguridad
y, en la fase 2, el prospecto. La clave es el **Código Nacional (CN)**, que va
dentro de los GTIN españoles: `0 847000 728514 4` → CN `728514`.

El principio del plan es **modelo de datos genérico, código solo para CIMA**.
Esta tarea crea la única pieza que conoce CIMA y el formato estándar que
devuelve:

- `apps/regulatory/clients/types.py` — el formato de salida, en términos del
  modelo (fechas ya convertidas, gravedad normalizada, URLs, JSON original). Es
  lo único que verá `services.py` (T110). Documenta además las cuatro funciones
  que expone un cliente. **No es una clase base ni un registro**: es una
  convención documentada.
- `apps/regulatory/clients/aemps.py` — el cliente de CIMA. Fuera de este
  fichero **nada** debe leer nombres de campos de CIMA ni el JSON original.

No hay modelos, ni base de datos, ni endpoints: eso es T110 y T111. Por eso el
cliente se prueba aislado, y las comprobaciones contra CIMA de esta tarea pueden
corregir el plan antes de crear las tablas.

Hechos verificados en vivo el 2026-11-09/10 (respuestas de prueba en el
scratchpad de la sesión de planificación, no versionadas):

- `GET medicamento?cn=728514` → 200 con el medicamento (`nregistro`, `nombre`,
  `estado {aut, susp?, rev?}` en ms, `notas`, `docs[]`, …) y
  `presentaciones[]`, donde cada una trae `cn`, `nombre`, `comerc`, `psum` y
  `detalleProblemaSuministro {cn, fini, ffin, activo, observ}`.
- **`detalleProblemaSuministro` no trae el tipo del problema.** Solo
  `GET psuministro/728514` devuelve `resultados[0].tipoProblemaSuministro`
  (aquí `1`). La forma `psuministro?cn=X` **ignora el filtro** y devuelve los
  921 problemas activos de España: no usarla nunca.
- `GET notas/80095` (Hidroferol) → lista de `{tipo, num, referencia, asunto,
  fecha, url}`.
- `medicamento?cn=<GTIN completo>` y `medicamento?cn=7285144` (7 dígitos) → 204
  sin cuerpo.
- Fechas en ms que corresponden a **medianoche de Europe/Madrid**
  (`1744236000000` = 2025-04-10 00:00 Madrid). Convertirlas como UTC da el día
  anterior.
- Estados vistos en `estado`: `aut` siempre; `susp` y `rev` en algunos
  (`medicamentos?practiv1=ibuprofeno&autorizados=0` lista suspendidos, por
  ejemplo `nregistro` `62258`).

**Dependencies**: None.

## Objective

Al terminar existe la app `apps/regulatory` (sin modelos todavía) con
`clients/types.py` y `clients/aemps.py`. El cliente convierte GTIN y CN
tecleados en CN, consulta CIMA de forma educada y devuelve datos en el formato
estándar, o «no encontrado». Su lógica de conversión está separada de la red
para que la semilla (T111) pueda usarla sobre JSON grabados. Está cubierto por
tests con respuestas reales grabadas, sin una sola llamada a la red. Las cinco
dudas abiertas sobre CIMA quedan resueltas y documentadas.

## Step 1 — Dependencia `requests` y app vacía

1. `requests` hoy solo llega como dependencia de `pywebpush`. Fíjalo
   explícitamente en `backend/requirements.txt` con la política del repo
   (última versión dentro de la major actual, operador `~=` como el resto).
   Consulta la versión disponible con
   `docker compose --env-file .env -f dev/docker-compose.yml exec backend pip index versions requests`.
   Reconstruye las imágenes:
   `docker compose --env-file .env -f dev/docker-compose.yml up -d --build backend celery`.
2. Crea `backend/apps/regulatory/` con `__init__.py`, `apps.py`
   (`RegulatoryConfig`, `name = "apps.regulatory"`), `models.py` vacío,
   `tests.py` y el paquete `clients/` (`__init__.py`, `types.py`, `aemps.py`).
   Regístrala en `INSTALLED_APPS` (`backend/nudge/settings.py`, junto a las
   otras `apps.*`).

## Step 2 — Interruptor de red

`REGULATORY_FETCH_ENABLED` controla **solo** las llamadas a la red. Convertir
códigos (`code_from_gtin`, `normalize_code`) y `parse_*` funcionan siempre:
si se apagaran con la red, la validación del campo CN se rompería en E2E.

- `backend/nudge/settings.py`:
  `REGULATORY_FETCH_ENABLED = env.bool("REGULATORY_FETCH_ENABLED", default=True)`.
- En el bloque de modo test de `settings.py` (donde se fuerzan
  `CELERY_TASK_ALWAYS_EAGER` y el backend de email) y en
  `backend/nudge/test_settings.py`: `REGULATORY_FETCH_ENABLED = False`. Así, una
  llamada que un test olvide simular falla de forma visible en vez de salir a
  internet.
- `.github/workflows/ci.yml`, paso «Write the dev stack's .env» del job
  `test-e2e`: añade `REGULATORY_FETCH_ENABLED=false`.
- `.env.example`: la variable, comentada, con una línea explicando qué hace.
- `docs/configuration.md`: una fila para la variable, con el mismo formato que
  las demás.

## Step 3 — Formato estándar (`clients/types.py`)

Dataclasses congeladas, sin Django (mismo estilo que
`apps/routines/exceptions.py`):

```python
@dataclass(frozen=True)
class SupplyProblemData:
    native_type: str            # "1" … "12" en CIMA; siempre texto
    severity: str               # "warning" | "danger"
    note: str
    started_on: date | None
    expected_end_on: date | None

@dataclass(frozen=True)
class SafetyNoticeData:
    reference: str
    native_kind: str
    title: str
    url: str
    published_on: date | None

@dataclass(frozen=True)
class MedicineData:
    code: str                   # nregistro
    name: str
    authorized_on: date | None
    suspended_on: date | None
    revoked_on: date | None
    agency_url: str
    leaflet_url: str
    safety_notices: tuple[SafetyNoticeData, ...]
    raw: dict

@dataclass(frozen=True)
class PresentationData:
    code: str                   # CN
    name: str
    marketed: bool | None
    supply: SupplyProblemData | None   # solo el problema ACTIVO
    medicine: MedicineData
    raw: dict

class NotFound: ...                     # o un singleton NOT_FOUND
```

Y las excepciones del cliente:

| Excepción | Cuándo | ¿Se reintenta? (T110) |
|-----------|--------|-----------------------|
| `FetchDisabled` | `REGULATORY_FETCH_ENABLED` es falso | No |
| `UpstreamUnavailable` | Timeout, error de conexión, HTTP 5xx, 429 | Sí |
| `UpstreamPayloadError` | JSON inválido o sin los campos obligatorios | No |

El docstring del módulo documenta el contrato de un cliente (las cuatro
funciones del Step 4 y qué devuelven), indicando que hoy solo existe
`aemps.py` y que no hay mecanismo de selección entre clientes a propósito.

## Step 4 — Cliente (`clients/aemps.py`)

Constantes: `SOURCE = "aemps"`, `DISPLAY_NAME = "AEMPS (CIMA)"`,
`LANGUAGE = "es"`, `ATTRIBUTION` (texto del Step 6) y `BASE_URL`.

**Funciones de código (puras):**

- `code_from_gtin(gtin: str) -> str | None`: devuelve `gtin[7:13]` si el GTIN
  tiene 14 dígitos y empieza por `0847000`; si no, `None`. No vuelve a validar
  el dígito de control del GTIN, porque ya lo hace `is_valid_gtin` en el
  serializer.
- `normalize_code(text: str) -> str | None`: quita espacios. Acepta `728514`,
  `7285144` y `728514.4`. Devuelve los 6 primeros dígitos, o `None` si no es
  un CN. Valida el 7.º dígito **solo** si el Step 6 confirma un algoritmo.

**Conversión (pura, sin red):**

`parse_presentation(cn, medicamento, psuministro=None, notas=None)
-> PresentationData | NotFound`, que recibe los JSON ya decodificados:

| CIMA | Formato estándar | Regla |
|------|------------------|-------|
| `presentaciones[]` cuyo `cn == cn` | — | Si no está → `NotFound` |
| `nregistro`, `nombre` | `medicine.code`, `medicine.name` | Tal cual (texto) |
| `estado.aut/susp/rev` | `authorized_on/suspended_on/revoked_on` | ms → `date` en Europe/Madrid |
| — | `medicine.agency_url` | Página pública de CIMA del medicamento; comprueba el formato real de la URL en la web de CIMA |
| `docs[]` con `tipo == 2` | `medicine.leaflet_url` | `urlHtml` si existe, si no `url`; `""` si no hay |
| `notas` (lista) | `safety_notices` | `referencia, tipo, asunto, url, fecha` |
| presentación `nombre`, `comerc` | `name`, `marketed` | |
| presentación `psum` y `detalleProblemaSuministro.activo` | `supply` | **Solo si los dos son verdaderos**. Tipo de `psuministro.resultados[0].tipoProblemaSuministro`; `observ` → `note`; `fini/ffin` → fechas de Madrid |
| tipo | `severity` | Tabla `SEVERITY_BY_TYPE` del plan (1, 3, 4, 7, 8 → `danger`; 2, 5, 6, 9, 10, 11, 12 → `warning`); un tipo desconocido → `danger` |

Si falta un campo obligatorio (`nregistro`, `nombre`, `presentaciones`) →
`UpstreamPayloadError`. Si hay problema activo pero no llega `psuministro`, o
llega sin el tipo → `UpstreamPayloadError`: no se guardan datos a medias.

**Red:**

`fetch(cn) -> PresentationData | NotFound`:

1. `FetchDisabled` si el interruptor está apagado.
2. `GET medicamento?cn={cn}`. 204 → `NotFound`.
3. Si la presentación tiene un problema activo → `GET psuministro/{cn}`.
4. Si el medicamento tiene `notas: true` → `GET notas/{nregistro}`.
5. `parse_presentation(...)`.

Cliente HTTP educado:
- una `requests.Session` a nivel de módulo;
- timeout `(5, 15)` segundos;
- cabecera `User-Agent: Nudge (+https://github.com/cibrandocampo/nudge)`, sin
  email ni datos personales;
- 0,2 s mínimo entre llamadas consecutivas;
- ninguna llamada en paralelo.

Todo pasa por una única función interna `_get_json(path, params) -> dict | None`
(`None` = 204), que es el punto que simulan los tests. Las excepciones de
`requests` y los 5xx/429 se convierten en `UpstreamUnavailable`.

`fetch_leaflet` **no** se implementa aquí: es T115.

## Step 5 — Fixtures grabados

En `backend/apps/regulatory/test_data/aemps/`, respuestas reales descargadas
con `curl` desde el host (no hace falta Python), con nombres descriptivos:

| Fichero | Caso |
|---------|------|
| `medicamento_728514.json`, `psuministro_728514.json` | FIASP: problema de suministro activo, tipo 1 |
| `medicamento_<cn>.json`, `notas_<nregistro>.json` | Una presentación de Hidroferol gotas (`nregistro` `55315`; busca su CN con `presentaciones?nregistro=55315`): notas de seguridad, sin problema |
| `medicamento_<cn>.json` | Un medicamento con `estado.susp` |
| `medicamento_<cn>.json` | Un medicamento con `estado.rev` |
| `medicamento_<cn>.json` | Un medicamento sin `docs` de prospecto |

Para encontrar casos, usa `medicamentos?…&autorizados=0`. Formatea el JSON con
`jq .`. Anota en `test_data/aemps/README.md` qué es cada fichero, la URL exacta
y la fecha de descarga.

## Step 6 — Comprobaciones contra CIMA

Resuelve cada punto con fuentes reales: la documentación oficial de la API de
CIMA (busca el PDF «CIMA REST API» en `cima.aemps.es`), el aviso legal de la
AEMPS y llamadas reales. Escribe el resultado, con las fuentes, en
`docs/tasks/evidence/T109/research.md`, y refléjalo en comentarios de
`aemps.py`.

1. **¿El 7.º dígito del CN es de control?** ¿Con qué algoritmo? Contrasta el
   algoritmo con al menos 10 CN reales cuyo dígito impreso conozcas por una
   fuente fiable. Si no puedes confirmarlo, `normalize_code` acepta los 7
   dígitos **sin validar** el último, y se documenta.
2. **Significado oficial de los tipos de suministro 1–12**, incluido el 8, que
   no hemos visto. Si alguno contradice la gravedad del plan, corrige
   `SEVERITY_BY_TYPE` y la tabla del plan
   (`docs/plans/regulatory-product-data.md` §3).
3. **¿La `referencia` de una nota es única?** Recorre las notas de varios
   medicamentos (Hidroferol, y otros con `notas: true`). Si no lo es, la clave
   pasa a ser `url`, y se corrige el plan (§4, `SafetyNotice`).
4. **¿Al levantar una suspensión desaparece `estado.susp`?** Busca un
   medicamento que estuvo suspendido y volvió a estar autorizado. Si CIMA
   conserva `susp`, documenta qué regla distingue «suspendido» de
   «rehabilitado» (por ejemplo, comparar fechas) y deja escrita esa regla en
   el docstring de `MedicineData`. T110 la usará en `Medicine.status`.
5. **Condiciones de reutilización de los datos de CIMA y AEMPS.** Busca el
   aviso legal y las condiciones de reutilización. Anota qué se permite, si
   hace falta citar la fuente y con qué texto. Ese texto es `ATTRIBUTION`.
   **Si las condiciones prohíben el uso previsto** (mostrar los datos en la
   app y notificar cambios), para y avisa al usuario antes de seguir con la
   serie.

## Step 7 — Tests (`apps/regulatory/tests.py`)

Los tests simulan `apps.regulatory.clients.aemps._get_json` con
`unittest.mock.patch` y cargan los fixtures del Step 5. Ninguno sale a la red.
Una clase por función, un concepto por test:

- `code_from_gtin`:
  - GTIN español → CN;
  - GTIN no español (`05705244020856`, `09506000134376`) → `None`;
  - cadena vacía o con longitud distinta de 14 → `None`.
- `normalize_code`:
  - `728514`, `7285144` y `728514.4` → `728514`;
  - con espacios;
  - letras, 5 dígitos u 8 dígitos → `None`;
  - dígito de control inválido → `None`, solo si el Step 6 lo confirma.
- `parse_presentation`:
  - FIASP: `supply` con tipo `"1"`, `severity="danger"` y fechas de Madrid
    exactas (2025-04-10, y la de `ffin`);
  - Hidroferol: notas convertidas y `supply` vacío;
  - suspendido y revocado: sus fechas;
  - medicamento sin prospecto: `leaflet_url == ""`;
  - CN que no está en `presentaciones[]` → `NotFound`;
  - falta `nregistro` → `UpstreamPayloadError`;
  - problema activo sin `psuministro` → `UpstreamPayloadError`;
  - tipo desconocido (`"99"`) → `danger`;
  - `psum` verdadero con `activo` falso → sin problema.
- `fetch`:
  - interruptor apagado → `FetchDisabled`, sin llamar a `_get_json`;
  - 204 → `NotFound`;
  - secuencia de llamadas para FIASP (`medicamento` y `psuministro`, sin
    `notas`) y para Hidroferol (`medicamento` y `notas`, sin `psuministro`);
  - `requests.Timeout` y HTTP 503 → `UpstreamUnavailable`.
- `_get_json`:
  - envía el `User-Agent` y el timeout;
  - respeta la pausa mínima (simula `time.monotonic` y `time.sleep`).

## DoD — Definition of Done

1. Tests de la app en verde:
   `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.regulatory`
2. Suite backend completa en verde y cobertura global ≥ 95 %:
   `docker compose --env-file .env -f dev/docker-compose.yml exec backend coverage run manage.py test` y `coverage report`.
3. `apps/regulatory/clients/types.py` y `apps/regulatory/clients/aemps.py` sin
   líneas descubiertas (`coverage report --include="apps/regulatory/*"`).
4. Ruff limpio: `ruff check .` y `ruff format --check .`.
5. Ningún nombre de campo de CIMA fuera del cliente:
   `grep -rnE "nregistro|presentaciones|detalleProblemaSuministro|tipoProblemaSuministro|psum|comerc" backend/apps --include=*.py | grep -v "apps/regulatory/clients/aemps.py" | grep -v "apps/regulatory/tests.py"` vacío.
6. `requests` fijado en `backend/requirements.txt`.
7. `REGULATORY_FETCH_ENABLED` en `settings.py`, en los dos sitios del modo
   test, en el `.env` de CI, en `.env.example` y en `docs/configuration.md`.
8. `docs/tasks/evidence/T109/research.md` responde a las cinco preguntas del
   Step 6, con fuentes. El plan está corregido donde una respuesta lo
   contradiga.
9. `test_data/aemps/README.md` describe cada fixture con su URL y fecha.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests de la app | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.regulatory 2>&1 \| tail -20` | `evidence/T109/regulatory_tests.txt` | "OK", 0 failures |
| 2 | Suite + cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec backend coverage run manage.py test 2>&1 \| tail -20 ; docker compose --env-file .env -f dev/docker-compose.yml exec backend coverage report 2>&1 \| tail -5` | `evidence/T109/coverage.txt` | 0 failed, TOTAL ≥ 95 % |
| 3 | Cobertura del cliente | `docker compose --env-file .env -f dev/docker-compose.yml exec backend coverage report --include="apps/regulatory/*" 2>&1` | `evidence/T109/coverage_regulatory.txt` | `types.py` y `aemps.py` al 100 %, columna `Missing` vacía |
| 4 | Ruff | `docker compose --env-file .env -f dev/docker-compose.yml exec backend sh -c "ruff check . && ruff format --check ." 2>&1` | `evidence/T109/ruff.txt` | exit 0 |
| 5 | Frontera de CIMA | `grep -rnE "nregistro\|presentaciones\|detalleProblemaSuministro\|tipoProblemaSuministro\|psum\|comerc" backend/apps --include=*.py \| grep -v "apps/regulatory/clients/aemps.py" \| grep -v "apps/regulatory/tests.py"` | `evidence/T109/boundary.txt` | salida vacía |
| 6 | Interruptor de red | `grep -rn "REGULATORY_FETCH_ENABLED" backend/nudge .github/workflows/ci.yml .env.example docs/configuration.md` | `evidence/T109/fetch_switch.txt` | presente en settings (normal y test), test_settings, CI, `.env.example` y configuration.md |
| 7 | Comprobaciones contra CIMA | Investigación del Step 6 | `evidence/T109/research.md` | cinco respuestas con fuentes |

## Files to create/modify

| File | Action |
|------|--------|
| `backend/requirements.txt` | MODIFY |
| `backend/apps/regulatory/__init__.py` | CREATE |
| `backend/apps/regulatory/apps.py` | CREATE |
| `backend/apps/regulatory/models.py` | CREATE (vacío) |
| `backend/apps/regulatory/clients/__init__.py` | CREATE |
| `backend/apps/regulatory/clients/types.py` | CREATE |
| `backend/apps/regulatory/clients/aemps.py` | CREATE |
| `backend/apps/regulatory/tests.py` | CREATE |
| `backend/apps/regulatory/test_data/aemps/*.json` | CREATE |
| `backend/apps/regulatory/test_data/aemps/README.md` | CREATE |
| `backend/nudge/settings.py` | MODIFY |
| `backend/nudge/test_settings.py` | MODIFY |
| `.github/workflows/ci.yml` | MODIFY |
| `.env.example` | MODIFY |
| `docs/configuration.md` | MODIFY |
| `docs/plans/regulatory-product-data.md` | MODIFY (solo si el Step 6 contradice el plan) |

## Execution evidence

**Date**: 2026-11-10
**Branch**: `feat/regulatory-product-data`, cut from `origin/main` (`bb3b462`). PR #100 (`fix/lot-unavailable-message-main`) is independent and untouched.
**Modified files**:
- `backend/requirements.txt` — `requests~=2.34` pinned explicitly (was only transitive via pywebpush); backend and celery images rebuilt.
- `backend/apps/regulatory/__init__.py`, `apps.py` — new app `apps.regulatory`, registered in `INSTALLED_APPS`.
- `backend/apps/regulatory/clients/types.py` — standard output shape (`PresentationData`, `MedicineData`, `SupplyProblemData`, `SafetyNoticeData`, `NOT_FOUND`) and client errors (`FetchDisabled`, `UpstreamUnavailable`, `UpstreamPayloadError`); documents the four-function client convention.
- `backend/apps/regulatory/clients/aemps.py` — the CIMA client: `code_from_gtin`, `normalize_code` (validates the 7th digit), `parse_presentation` (pure, reusable by the seed), `fetch`, polite `_get_json` (session, timeouts, User-Agent, 0.2 s throttle), `SEVERITY_BY_TYPE`.
- `backend/apps/regulatory/tests.py` — 61 tests, no network.
- `backend/apps/regulatory/test_data/aemps/*.json` + `README.md` — 8 recorded CIMA answers.
- `backend/nudge/settings.py` — app registered; `REGULATORY_FETCH_ENABLED` (default True) and forced False in the test-run block.
- `backend/nudge/test_settings.py` — `REGULATORY_FETCH_ENABLED = False`.
- `.github/workflows/ci.yml` — `REGULATORY_FETCH_ENABLED=false` in the E2E stack `.env`.
- `.env.example`, `docs/configuration.md` — the new variable documented.
- `docs/tasks/T1{09..20}_*.md` — coverage command corrected to `coverage run manage.py test` (pytest is not installed; CI uses the Django runner).

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | App tests | `docs/tasks/evidence/T109/regulatory_tests.txt` | PASS — 61 tests, OK |
| 2 | Full suite + coverage ≥ 95 % | `docs/tasks/evidence/T109/coverage.txt` (raw: `full_suite_raw.txt`) | PASS — 851 tests OK, TOTAL 99 % |
| 3 | Client coverage | `docs/tasks/evidence/T109/coverage_regulatory.txt` | PASS — `types.py` and `aemps.py` 100 %, `Missing` empty |
| 4 | Ruff | `docs/tasks/evidence/T109/ruff.txt` | PASS — all checks passed, 98 files formatted |
| 5 | CIMA boundary | `docs/tasks/evidence/T109/boundary.txt` | PASS — empty |
| 6 | Fetch switch | `docs/tasks/evidence/T109/fetch_switch.txt` | PASS — settings (normal + test), test_settings, CI, `.env.example`, configuration.md |
| 7 | CIMA research | `docs/tasks/evidence/T109/research.md` | PASS — five answers with sources |
| 8 | `requests` pinned | `docs/tasks/evidence/T109/requirements.txt` | PASS — `requests~=2.34` |
| 9 | Fixtures described | `backend/apps/regulatory/test_data/aemps/README.md` | PASS |
| — | Live sanity check (beyond DoD) | `docs/tasks/evidence/T109/live_fetch.txt` | PASS — FIASP type 1 danger 2025-04-10→2027-02-28, Hidroferol 2 notices, `111111` NOT_FOUND |

### Research outcomes (details in `research.md`)

1. **CN check digit**: GS1 mod-10 over `0847000` + CN6. Confirmed on six real CNs (FIASP plus five from BotPlus). The AEMPS FAQ example (NTIN `08470008722513` ↔ `872251.3`) turned out illustrative: that NTIN is not a valid GS1 code. A first draft cited it as proof; its test failed, which triggered the six-code verification.
2. **Supply types**: each type has one canonical text (from all 921 active problems). The plan's severity table matches; type 8 is not observed and is `danger`.
3. **`referencia`**: unique and 1:1 with `url` over 84 notices; free-text formatting.
4. **Suspension lifted**: CIMA exposes current state only (no authorised medicine carries `susp`/`rev`); status rule unchanged.
5. **Reuse**: allowed citing the origin and the date of the data (AEMPS legal notice). `ATTRIBUTION` set; nothing blocks the series.

No plan correction was needed from the five answers.

### Design decisions

- **No `models.py` yet.** The task listed an empty one, but Django does not need it and a module whose only content would be "coming in T110" is a placeholder. T110 creates it.
- **"No leaflet" fixture synthesised.** No real medicine without a `tipo == 2` document was found in several samples, so the tests build the case by removing `docs` from the FIASP fixture (documented in the fixtures README).
- **Local GS1 helper.** `aemps._gs1_check_digit` duplicates the arithmetic of `routines.serializers.is_valid_gtin`. Importing a DRF serializer module into the client would invert the dependency between apps, so the helper stays local. If a third copy is ever needed, the arithmetic moves to `apps.core`.
- **One shared `requests.Session`** at module level, so connections are reused across a sync run. `_get_json` is the only transport entry point, and the one the tests patch.

### Finding for the plan (not acted on — needs the user)

The AEMPS defines two ways of carrying the CN on a pack (research §1):

- **NTIN-coded packs** (`0847000…`) carry the CN inside the product code. This is what the plan assumes for every Spanish pack.
- **GTIN-coded packs**, which use the manufacturer's own GTIN, carry the CN only in **AI 712** of the DataMatrix.

With today's plan, a GTIN-coded Spanish pack links only if the owner types the CN by hand. The frontend parser already extracts AI 712 (`parseGs1().nhrn`). Wiring it into the scan reconcile (AI 712 → `national_code`) is a small plan change, but it needs a decision before T111/T112.

**Resolution (2026-11-10):** the user approved reading AI 712. The plan
(`docs/plans/regulatory-product-data.md` — facts table, decision "CN from the
scan", §4 rule 2, §7 "CN from the scan", critical files) and the tasks are
updated:

- **T112** gains a step to wire `spanishCnFromNhrn` into `reconcileStockFromLot`.
- **T111** documents that a scanned CN goes through the same serializer path
  as a typed one.

No backend code changes: `normalize_code` already validates the 7-digit CN
that AI 712 carries.

## Code Review — APPROVED

**Date**: 2026-11-10
**Reviewed on**: `feat/regulatory-product-data` at `8fce4be` (PR #101). The client was later extended by T111 (`parse_recorded`); T109's DoD is verified against the current code.

### QA verification

| # | Phase | Deliverable | Evidence | Result |
|---|-------|------------|----------|--------|
| 1 | 3.1 | Backend lint | `docs/tasks/evidence/T109/qa/ruff_check.txt` | PASS — all checks passed |
| 2 | 3.1 | Backend format | `docs/tasks/evidence/T109/qa/ruff_format.txt` | PASS — 109 files formatted |
| 3 | 3.1 | Frontend lint | `docs/tasks/evidence/T109/qa/eslint.txt` | PASS — exit 0 |
| 4 | 3.1 | Frontend format | `docs/tasks/evidence/T109/qa/prettier.txt` | PASS |
| 5 | 3.2 | Unit tests `apps.regulatory` | `docs/tasks/evidence/T109/qa/unit_regulatory.txt` | PASS — 138 tests OK |
| 6 | 3.2b | Coverage of the client | `docs/tasks/evidence/T109/qa/coverage_backend.txt` | PASS — `types.py` and `aemps.py` 100 %, Miss 0 |
| 7 | 3.3 | Backend full suite | `docs/tasks/evidence/T109/qa/backend_full.txt` | PASS — 971 tests OK |
| 8 | 3.3 | Frontend full suite | `docs/tasks/evidence/T109/qa/frontend_full.txt` | PASS — 110 files, 2049 tests |
| 9 | 3.4 | E2E | — | N/A — backend-only task, no UI change (the full E2E also passed in PR #101's CI) |
| 10 | 3.5 | Global coverage ≥ 95 % (DoD 2) | `docs/tasks/evidence/T109/qa/dod_coverage_total.txt` | PASS — 99 % |
| 11 | 3.5 | CIMA boundary (DoD 5) | `docs/tasks/evidence/T109/qa/dod_boundary.txt` | PASS — no violations |
| 12 | 3.5 | `requests` pinned (DoD 6) | `docs/tasks/evidence/T109/qa/dod_requirements.txt` | PASS — `requests~=2.34` |
| 13 | 3.5 | Fetch switch in its five places (DoD 7) | `docs/tasks/evidence/T109/qa/dod_fetch_switch.txt` | PASS — settings (normal + test), test_settings, CI, `.env.example`, configuration.md |
| 14 | 3.5 | Research answers with sources (DoD 8) | `docs/tasks/evidence/T109/qa/dod_research.txt` | PASS — five sections, sources cited |
| 15 | 3.5 | Fixtures described (DoD 9) | `docs/tasks/evidence/T109/qa/dod_fixtures.txt` | PASS — 10 JSON files, 10 README entries |
| 16 | 4.1 | Scope | — | PASS — every step delivered. `models.py` deliberately not created (placeholder avoided; T110 created it) |
| 17 | 4.2 | Code review | — | PASS — no blockers |

### Observations

- The client is careful where it matters:
  - half-understood payloads raise `UpstreamPayloadError` instead of being stored;
  - Madrid dates are pinned by exact-value tests;
  - a wrong 7th CN digit is rejected;
  - the `User-Agent` carries no personal data.
- The research was rigorous: the AEMPS FAQ example was caught as illustrative because a test failed against it, and the algorithm was then confirmed on six real CNs.
- *Minor, non-blocking:* `clients/types.py` documents `fetch_leaflet` as part of a client's contract, but `aemps.py` exposes it only from T115. Fine once T115 lands; worth checking in T115's QA.
- *For T110's QA, not this task:* `RefreshPresentationTests.test_untrusted_payload_is_recorded_not_raised` triggers an ERROR log without `assertLogs`, so `Untrusted payload for presentation …` leaks into every test run's output. The repo convention captures intentional ERROR logs.
- *Environment, not code:* the backend test run prints JWT `InsecureKeyLengthWarning` because the local `.env` secret key is 26 bytes. It does not affect the result.
