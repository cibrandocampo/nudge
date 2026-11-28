# T113 — Sección «Información del medicamento» en la página de producto

## Context

Plan: [docs/plans/regulatory-product-data.md](../plans/regulatory-product-data.md),
secciones 3, 6 y 7.

Con T111 y T112, un stock con CN ya tiene su resumen `regulatory` y su
propuesta de nombre. Falta **mostrar** al usuario lo que dice la AEMPS. Esta
tarea añade a `pages/StockDetailPage.jsx` una sección, justo después de la
tarjeta de cabecera (hoy la cabecera ocupa `StockDetailPage.jsx:316-412`), con:

- el nombre oficial y la fuente: «Fuente: AEMPS (CIMA) · actualizado el …»;
- etiquetas de estado de suministro, comercialización y autorización;
- el problema de suministro activo: su tipo traducido, la nota literal de la
  AEMPS en su idioma (`lang`), las fechas y el enlace;
- los problemas pasados y las notas de seguridad;
- el botón **«Actualizar información»**, solo para el propietario y solo con
  conexión;
- los estados `pending` («Consultando la AEMPS…»), `not_found` y `error`.

API disponible (T111):

- `GET /api/stock/{id}/regulatory/` → detalle: el resumen más `agency_url`,
  `presentation_name`, `supply_problems[]`
  (`native_type, severity, note, started_on, expected_end_on, first_seen_at,
  resolved_at, active`) y `safety_notices[]`
  (`reference, native_kind, title, url, published_on`). Devuelve `404` con
  `{"code":"no_national_code"}` si el stock no tiene código.
- `POST /api/stock/{id}/regulatory/refresh/` → `202` con el stock. Solo el
  propietario. Activa la propuesta de nombre y encola la consulta (no la repite
  si la última fue hace menos de 60 s).

**Esperar a la consulta.** La consulta a CIMA es asíncrona: tras crear o
editar, el stock vuelve con `regulatory.fetch_status === 'pending'`. Si no se
vuelve a pedir, el usuario no ve nada (ni la propuesta de T112) hasta recargar.
El repo no usa todavía `refetchInterval` en ningún sitio, así que este sondeo
es el primero.

**Frontera de la agencia.** El frontend solo usa campos del modelo. Las
etiquetas de suministro se traducen por `(source, native_type)` con claves
`regulatory.supply.<source>.<tipo>` y una genérica
`regulatory.supply.unknown`. El color sale de `severity`, nunca del tipo.

**Restricciones E2E** (memoria del proyecto y `e2e/tests/helpers/stocks.js`):

- `addLot` usa el **primer** `input[type="number"]` de la página: la sección no
  puede añadir ninguno.
- Los nombres accesibles de los botones no pueden coincidir con
  `Edit`, `Delete stock`, `Save` ni `Create`.
- `e2e/screenshots.js:267` captura la página de Metformin, cuyo GTIN no es
  español y por tanto no tiene sección. Esa captura no debería cambiar.
- La CSP prohíbe `style=""` en el marcado, pero los estilos en props de React
  sí valen. Usa CSS Modules.

**Note from T112:** the name offer on `StockDetailPage` is hidden after an
Escape/X dismissal under the key `stockId:fetched_at`. A refresh that finishes
with a new `fetched_at` therefore shows the offer again by itself — the button
only has to make the stock query refetch (the polling of Step 1 does it).

**Dependencies**: T112.

## Objective

Al terminar, la página de un stock con CN muestra una sección «Información del
medicamento» con los datos de la AEMPS, legible en 375 px. Mientras la consulta
está pendiente, la página vuelve a pedir el stock cada pocos segundos y deja de
hacerlo al terminar o pasado un minuto. El propietario puede pulsar
«Actualizar información», que vuelve a consultar y reabre la propuesta de
nombre de T112. Un stock sin CN no muestra nada nuevo. Todo cubierto por tests
y traducido.

## Step 1 — Sondeo mientras la consulta está pendiente

En `hooks/useStock.js`, `useStock(id)` acepta un `refetchInterval` en función
del dato: 3000 ms mientras `data?.regulatory?.fetch_status === 'pending'`, y si
no, `false`.

El tope de un minuto se lleva en la página con un `useRef` que guarda cuándo
empezó la espera; pasado el minuto, el intervalo vuelve a `false`. Así, con la
red desactivada (E2E), la página no sondea para siempre. Documenta la decisión
en el hook.

Comprueba que `refreshRestoredCache` y la persistencia no interfieren: el
intervalo solo existe mientras la página está montada.

## Step 2 — Hook del detalle

`hooks/useRegulatoryDetail.js`:

- `useQuery(['stock', id, 'regulatory'], …)`, activo solo cuando
  `stock.regulatory` existe y `fetch_status === 'ok'`;
- `GET /stock/{id}/regulatory/`;
- cuando el `fetched_at` del resumen cambia, la clave de la query se invalida,
  para no mostrar un detalle anterior a la última consulta (un `useEffect`
  sobre `fetched_at`);
- se persiste como el resto, así que la sección se lee sin conexión.

## Step 3 — Mutación `useRefreshRegulatory`

`hooks/mutations/useRefreshRegulatory.js`: `useMutation` normal, **sin cola**,
igual que el pin, y documenta por qué: refrescar sin conexión no tiene sentido.

- `POST /stock/{id}/regulatory/refresh/`;
- con éxito, escribe el stock devuelto en `['stock', id]` y en `['stock']`, e
  invalida `['stock', id, 'regulatory']`;
- el sondeo del Step 1 se activa solo si el estado vuelve a `pending`. Si el
  backend no encoló porque la última consulta fue hace menos de 60 s, el
  estado no cambia y no hay sondeo: es correcto.

## Step 4 — Componente `RegulatoryInfoSection`

`components/RegulatoryInfoSection.jsx` + `RegulatoryInfoSection.module.css`.
Recibe `stock`, `isOwner`, `reachable`. Se renderiza en `StockDetailPage` justo
después de la tarjeta de cabecera y **solo si `stock.regulatory` no es
`null`**.

Contenido, en este orden:

1. Título `regulatory.title` («Información del medicamento») y la fuente:
   `regulatory.sourceLine` con `{{source}}` = `display_name` y `{{date}}` =
   `fetched_at` formateado con las utilidades de fecha del repo.
2. **Estado de la consulta.**
   - `pending` → `regulatory.pending` con un indicador discreto.
   - `not_found` → `regulatory.notFound` («La AEMPS no tiene este código»).
   - `error` → `regulatory.error`, y debajo la última información buena si
     existe.
3. Con `ok`:
   - nombre oficial (`official_name`) y nombre de la presentación;
   - etiquetas:
     - suministro: `regulatory.supply.none` si no hay problema activo, y si
       lo hay, la etiqueta del tipo con tono según `severity`;
     - comercialización: `regulatory.marketed.yes|no`;
     - autorización: `regulatory.status.authorised|suspended|revoked`.

     Reutiliza los estilos de etiqueta o chip existentes
     (`styles/forms.module.css` `.formChip`, `styles/cards.module.css`) y los
     tokens de `index.css`. No inventes variables: `--c-accent` no existe.
   - **Problema activo**: la etiqueta del tipo
     (`regulatory.supply.<source>.<native_type>`, o
     `regulatory.supply.unknown` si la clave no existe; compruébalo con
     `i18n.exists`). Debajo, la nota literal en un elemento con
     `lang={regulatory.language}`. Las URL que contenga se convierten en
     enlaces partiendo el **texto plano**, nunca interpretando HTML: un
     componente pequeño `LinkifiedText` que divide por
     `/(https?:\/\/[^\s]+)/` y renderiza `<a href target="_blank"
     rel="noopener noreferrer">`. Fechas de inicio y fin prevista.
   - **Problemas pasados**: una lista plegable con el patrón de botón con
     `aria-expanded` y chevron (`StockLotsList.jsx:84`,
     `InventoryAlertBanner`), con tipo y fechas.
   - **Notas de seguridad**: título enlazado a `url`, con su fecha y `lang`.
   - Enlace «Ver en {{source}}» a `agency_url`, en una pestaña nueva.
4. Botón **`regulatory.refresh`** («Actualizar información»), solo si
   `isOwner`. Desactivado sin conexión (`reachable === false`), con el texto
   de ayuda `regulatory.refreshOffline`, y mientras la mutación está en curso.
   Si se pierde la conexión entre el render y el clic, `OfflineError` muestra
   el mismo texto de ayuda.
5. Nota final pequeña `regulatory.disclaimer`: información orientativa de la
   AEMPS; ante cualquier duda, consulta a un profesional. Va con el texto de
   `attribution` de la API.

## Step 5 — Etiquetas de suministro

En los tres idiomas, una clave por tipo de CIMA,
`regulatory.supply.aemps.1` … `regulatory.supply.aemps.12`, más
`regulatory.supply.unknown` y `regulatory.supply.none`. Usa como base el
significado oficial de cada tipo documentado en
`docs/tasks/evidence/T109/research.md`: un texto corto en lenguaje de paciente
(por ejemplo, tipo 4 → «Desabastecimiento temporal»; tipo 2 → «Solo en
hospitales»). Si en T109 algún tipo quedó sin confirmar, su etiqueta describe
lo observado sin inventar.

Resto de claves de la sección, con el prefijo `regulatory.`: `title`,
`sourceLine`, `pending`, `notFound`, `error`, `marketed.yes`, `marketed.no`,
`status.authorised`, `status.suspended`, `status.revoked`, `activeProblem`,
`expectedEnd`, `since`, `pastProblems`, `safetyNotices`, `viewOnSource`,
`refresh`, `refreshOffline`, `disclaimer`.

## Step 6 — Tests

- `components/__tests__/RegulatoryInfoSection.test.jsx`, un concepto por test:
  - **Estados de la consulta**: `pending`, `not_found` y `error` con y sin
    datos previos.
  - **Etiquetas con `ok`**:
    - suministro sin problema, con `warning` y con `danger` (clase de tono);
    - no comercializado;
    - suspendido y revocado.
  - **Problema activo**:
    - etiqueta del tipo conocido;
    - un tipo desconocido cae en `unknown`;
    - la nota lleva el `lang` correcto;
    - la URL de la nota es un enlace, y un `<b>` en la nota sale como texto,
      no como HTML.
  - **Listas**:
    - los problemas pasados se pliegan y despliegan;
    - las notas de seguridad aparecen enlazadas.
  - **«Actualizar información»**:
    - solo para el propietario;
    - desactivado sin conexión;
    - pulsarlo envía el POST y desactiva el botón mientras está en curso;
    - `OfflineError` muestra el texto de ayuda.
- `pages/__tests__/StockDetailPage.test.jsx`:
  - un stock sin `regulatory` no renderiza la sección;
  - con `pending`, el stock se vuelve a pedir; con temporizadores falsos,
    cuando el handler pasa a `ok` la sección muestra los datos y el sondeo
    se para;
  - el sondeo se para al minuto si sigue en `pending`;
  - un refresco con `name_offer_pending` acaba abriendo la propuesta de T112
    (handler con estado);
  - la sección no añade ningún `input[type="number"]`.
- `hooks/mutations/__tests__/useRefreshRegulatory.test.js`: el cuerpo, las
  cachés y la invalidación.
- `test/mocks/handlers.js`: handlers por defecto para
  `GET /stock/:id/regulatory/` y `POST …/regulatory/refresh/`.

## DoD — Definition of Done

1. Tests afectados en verde:
   `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/RegulatoryInfoSection.test.jsx src/pages/__tests__/StockDetailPage.test.jsx src/hooks/mutations/__tests__/useRefreshRegulatory.test.js src/hooks/__tests__`
2. `RegulatoryInfoSection.jsx`, `useRegulatoryDetail.js`,
   `useRefreshRegulatory.js`, `useStock.js` y `StockDetailPage.jsx` sin líneas
   descubiertas.
3. Suite completa con cobertura y los umbrales en verde
   (`--coverage.reportsDirectory=/tmp/coverage-t113`).
4. Lint y formato limpios.
5. Paridad i18n: los tres idiomas con las mismas claves, y las doce
   `regulatory.supply.aemps.N` presentes en los tres.
6. Frontera de la agencia: el frontend no accede a campos de CIMA:
   `grep -rnE "\.(nregistro|psum|comerc|observ|tipoProblemaSuministro|presentaciones|detalleProblemaSuministro)\b|['\"](nregistro|psum|comerc|observ|tipoProblemaSuministro|presentaciones|detalleProblemaSuministro)['\"]" frontend/src --include=*.js --include=*.jsx` vacío.
   (Corregido en la ejecución: el patrón original `…|observ` sin delimitar
   coincidía con `observer`/`observe` en 30 sitios ajenos.)
7. Sin estilos en línea en el marcado nuevo:
   `grep -n "style=\"" frontend/src/components/RegulatoryInfoSection.jsx` vacío.
8. E2E de la página de producto en verde (`chromium-dev`, `--retries=0`):
   `inventory.spec.js`, `stock-expiry.spec.js`, `offline-detail-hydration.spec.js`
   y `helpers.smoke.spec.js`.
9. Comprobación en el navegador (dev, 375 px y 1280 px), con la semilla:
   - «Fast-acting insulin» muestra el problema de suministro tipo 1 en tono
     peligro, con la nota y su enlace a la AEMPS;
   - «Hidroferol drops» muestra sus notas de seguridad;
   - «Metformin 850mg» no tiene sección;
   - **con red real**: «Actualizar información» en «Ibuprofen 600mg» pasa
     por «Consultando la AEMPS…» y vuelve con fecha nueva.

   Capturas en la evidencia. Después vuelve a ejecutar la semilla.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests afectados | Comando del DoD 1 `2>&1` | `evidence/T113/unit.txt` | 0 failed |
| 2 | Cobertura de los ficheros tocados | `npx vitest run --coverage --coverage.reportsDirectory=/tmp/coverage-t113-files --coverage.include=…` (los cinco ficheros del DoD 2) | `evidence/T113/coverage_files.txt` | `Uncovered Line #s` vacío |
| 3 | Suite + cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t113 2>&1` | `evidence/T113/coverage.txt` | umbrales superados, 0 failed |
| 4 | Lint + formato | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend sh -c "npm run lint && npm run format:check" 2>&1` | `evidence/T113/lint.txt` | exit 0 |
| 5 | Paridad i18n | Script `node -e` como el de T112, con la lista `regulatory.supply.aemps.1`…`12` | `evidence/T113/i18n.txt` | tamaños iguales, `true true` |
| 6 | Frontera de la agencia | grep del DoD 6 | `evidence/T113/boundary.txt` | salida vacía |
| 7 | Sin `style=""` | grep del DoD 7 | `evidence/T113/no_inline_style.txt` | salida vacía |
| 8 | E2E de la página de producto | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:15173 -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test inventory.spec stock-expiry offline-detail-hydration helpers.smoke --project=chromium-dev --retries=0 2>&1` | `evidence/T113/e2e.txt` | 0 failed |
| 9 | Revisión en el navegador | Navegador, dev, a 375 px y 1280 px | `evidence/T113/visual/*.png` | los cuatro casos del DoD 9 |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/RegulatoryInfoSection.jsx` | CREATE |
| `frontend/src/components/RegulatoryInfoSection.module.css` | CREATE |
| `frontend/src/components/LinkifiedText.jsx` | CREATE |
| `frontend/src/hooks/useStock.js` | MODIFY |
| `frontend/src/hooks/useRegulatoryDetail.js` | CREATE |
| `frontend/src/hooks/mutations/useRefreshRegulatory.js` | CREATE |
| `frontend/src/pages/StockDetailPage.jsx` | MODIFY |
| `frontend/src/i18n/en.json` | MODIFY |
| `frontend/src/i18n/es.json` | MODIFY |
| `frontend/src/i18n/gl.json` | MODIFY |
| `frontend/src/test/mocks/handlers.js` | MODIFY |
| `frontend/src/components/__tests__/RegulatoryInfoSection.test.jsx` | CREATE |
| `frontend/src/pages/__tests__/StockDetailPage.test.jsx` | MODIFY |
| `frontend/src/hooks/mutations/__tests__/useRefreshRegulatory.test.js` | CREATE |

## Execution evidence

**Date**: 2026-11-10
**Branch**: `feat/regulatory-product-data` (with T109–T112, uncommitted)
**Modified files**:
- `frontend/src/components/RegulatoryInfoSection.jsx` + `.module.css` — the "Medicine information" section:
  - official name, the pack part of the presentation, and the source line;
  - fetch states: pending (first fetch / refresh keeping the last data), not found, and error (with or without previous data);
  - chips for supply, marketing and authorisation;
  - the active problem: translated type, the verbatim note in its language with its URL linked, and dates;
  - past problems (collapsible) and safety notices (links in their language);
  - the agency link, the owner-only "Refresh info" button, and the disclaimer with the attribution.
- `frontend/src/components/LinkifiedText.jsx` — plain text with URLs as safe links, never parsed as HTML.
- `frontend/src/hooks/useStock.js` — opt-in `pollWhilePending`, with a pure `regulatoryPollInterval` (3 s, capped at 1 min, reset per wait).
- `frontend/src/hooks/useRegulatoryDetail.js` — detail query, enabled once there is data; refetched when `fetched_at` moves, but not on mount.
- `frontend/src/hooks/mutations/useRefreshRegulatory.js` — online-only refresh that writes the returned stock into both caches.
- `frontend/src/pages/StockDetailPage.jsx` — polls (`pollWhilePending: true`) and renders the section after the header card, only for stocks with `regulatory`.
- `frontend/src/i18n/{en,es,gl}.json` — 36 keys (577 per locale). The labels for supply types 1–12 come from CIMA's canonical texts (T109 research §2); type 8, never observed, uses the generic label.
- `frontend/src/test/mocks/handlers.js` — default handlers for detail (404 `no_national_code`) and refresh.
- **Backend** `backend/apps/routines/views.py` + `tests.py`:
  - "Refresh info" marks the presentation `pending` when it enqueues a fetch, and only if fetching is enabled;
  - refresh tests run with `REGULATORY_FETCH_ENABLED=True`, plus 2 new tests (marked pending; disabled → nothing marked or enqueued).
- Tests:
  - `RegulatoryInfoSection.test.jsx` (new, 29) and `LinkifiedText.test.jsx` (new, 5);
  - `useRefreshRegulatory.test.jsx` (new, 4) and `useStock.test.jsx` (+4, poll interval);
  - `StockDetailPage.test.jsx`: +4 integration tests (absent without a code, no number input, pending → ok polling stops, refresh → pending → new data → detail refetched → name offer again), and one assertion adjusted because the official name now also shows in the section.
- `docs/tasks/T119_*.md` — inventory alerts must rely on `fetched_at`, not on `fetch_status === 'ok'` (see decisions).

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Affected tests | `docs/tasks/evidence/T113/unit.txt` | PASS — 19 files, 427 tests |
| 2 | Touched files fully covered | `docs/tasks/evidence/T113/coverage_files.txt` | PASS — `Uncovered Line #s` empty for all six |
| 3 | Full suite + thresholds | `docs/tasks/evidence/T113/coverage.txt` (raw: `coverage_raw.txt`) | PASS — 110 files, 2049 tests, thresholds met |
| 4 | Lint + format | `docs/tasks/evidence/T113/lint.txt` | PASS — exit 0 |
| 5 | i18n parity, 12 supply types | `docs/tasks/evidence/T113/i18n.txt` | PASS — `[577, 577, 577] true true` |
| 6 | Agency boundary | `docs/tasks/evidence/T113/boundary.txt` | PASS — no match (see the grep correction below) |
| 7 | No `style=""` markup | `docs/tasks/evidence/T113/no_inline_style.txt` | PASS — no match |
| 8 | E2E product-page specs | `docs/tasks/evidence/T113/e2e.txt` | PASS — 15 passed, `--retries=0`, 0 backend reloads during the run |
| 9 | Browser check, 375 px and 1280 px, plus live refresh | `docs/tasks/evidence/T113/visual_check.txt`, `visual/*.png` | PASS — FIASP danger problem with its AEMPS link; Hidroferol 2 notices; Metformin no section. Live: "Refresh info" → "Consulting AEMPS (CIMA)…" → real CIMA data → name offer back |
| — | Backend after the refresh change | `docs/tasks/evidence/T113/backend.txt`, `ruff.txt` | PASS — 971 tests, `routines/views.py` 100 %, TOTAL 99 % |

### Design decisions

- **"Refresh info" marks the presentation `pending` (backend change, not in the task).** As designed in T111, the refresh answered with the previous `ok` state, so the client could not tell a fetch was in flight or when it ended: nothing polled, and nothing changed until a reload. Now an enqueued fetch sets `pending`; the task always writes the outcome (`ok` / `not_found` / `error`). With fetching disabled nothing is marked, since nothing would clear it. A skipped refresh (one less than 60 s ago) changes nothing and polls nothing.
- **Consequence for T119**, written into that task: the inventory alerts must hold the last good data during `pending`/`error`, so they key on `fetched_at`, not on `fetch_status === 'ok'`; otherwise every refresh would make the banner flicker.
- **Polling is opt-in and lives in the hook** (`useStock(id, { pollWhilePending })`) rather than in a page `useRef`. The edit form also uses `useStock`, and its effect re-fills the fields from every new stock, so a poll there would erase what is being typed. The interval decision is a pure function, so the one-minute cap is tested with injected clocks instead of fake timers on React Query + MSW.
- **The presentation shows only what it adds** ("5 cartuchos de 1,6 ml") when it extends the official name. The first browser check printed the same 60-character upper-case name twice, one under the other.
- **Agency-boundary grep corrected.** The DoD pattern `…|observ` without delimiters matched `observer`/`observe` in 30 unrelated files. It now looks for CIMA field *access* (`.campo` or a quoted `'campo'`), and the DoD text was updated. A URL in a test fixture containing `?nregistro=` is data, not a field.

### Noticed, not changed (outside this task)

- **The header card truncates a product name at 375 px when it has a category pill** (`Ibuprofen 600n…` in `visual/375-3-ibuprofen-refreshing.png`). It comes from the existing header layout, which this task does not touch, and is reported to the user rather than fixed silently.

## Code Review — APPROVED

**Date**: 2026-11-10
**Reviewed on**: `feat/regulatory-product-data` at `8fce4be` (PR #101), plus the uncommitted T110 QA fix (backend only).

### QA verification

| # | Phase | Deliverable | Evidence | Result |
|---|-------|------------|----------|--------|
| 1 | 3.1 | Backend lint / format | `docs/tasks/evidence/T113/qa/ruff_check.txt`, `ruff_format.txt` | PASS |
| 2 | 3.1 | Frontend lint + format (DoD 4) | `docs/tasks/evidence/T113/qa/lint_format.txt` | PASS — exit 0 |
| 3 | 3.2 | Affected tests, plus `LinkifiedText.test.jsx` (DoD 1) | `docs/tasks/evidence/T113/qa/unit.txt` | PASS — 19 files, 427 tests |
| 4 | 3.2b | Coverage of the five DoD files plus `LinkifiedText.jsx` (DoD 2) | `docs/tasks/evidence/T113/qa/coverage_files.txt` | PASS — `Uncovered Line #s` empty in all six |
| 5 | 3.3 | Full suite with coverage thresholds (DoD 3) | `docs/tasks/evidence/T113/qa/coverage_full.txt` | PASS — 2049 tests; 98.86 / 97.28 / 98.64 / 99.56, no threshold error |
| 6 | 3.3 | Backend full suite | `docs/tasks/evidence/T113/qa/backend_full.txt` | PASS — 972 OK |
| 7 | 3.4 | E2E product page, plus `regulatory.spec`, `chromium-dev`, `--retries=0` (DoD 8) | `docs/tasks/evidence/T113/qa/e2e.txt` | PASS — 23 passed, 0 failed/flaky, no backend reload |
| 8 | 3.5 | i18n parity + `regulatory.supply.aemps.1…12` (DoD 5) | `docs/tasks/evidence/T113/qa/dod_i18n.txt` | PASS — `[577, 577, 577] true true` |
| 9 | 3.5 | Agency boundary in the frontend (DoD 6) | `docs/tasks/evidence/T113/qa/dod_boundary.txt` | PASS — empty |
| 10 | 3.5 | No `style=""` (DoD 7) | `docs/tasks/evidence/T113/qa/dod_no_inline_style.txt` | PASS — empty (also checked `LinkifiedText.jsx`) |
| 11 | 3.5 | Browser at 375 px and 1280 px, live refresh (DoD 9) | `docs/tasks/evidence/T113/qa/dod_browser.txt`, `visual/*.png` (8 captures) | PASS — see below |
| 12 | 4.1 | Scope | — | PASS |
| 13 | 4.2 | Code review | — | PASS — no blockers |

Browser results (DoD 9), both widths:

- **Insulin:** problem and chip in the `danger` tone; the agency note is linkified to `https://www.aemps.gob.es/informa/…`; started 10 Apr 2025, expected end 28 Feb 2027.
- **Hidroferol:** 2 safety notices, newest first.
- **Metformin:** no section.
- **Ibuprofen, live, 375 px:**
  - the refresh POST answered 202;
  - "Consulting AEMPS (CIMA)…" showed (`375-04-ibuprofen-pending.png`) and cleared, with no error;
  - `fetched_at` went from 14:31:46 to 14:31:49 with status `ok`.

  The source line reads "updated 10 Nov 2026" both times, because it shows the day only. The new timestamp is proven from the DB. The seed was re-run afterwards.

### Observations

- The section is agency-neutral in practice:
  - the labels come from `regulatory.supply.<source>.<type>`, with an `unknown` fallback;
  - agency text is shown verbatim and tagged `lang`;
  - `LinkifiedText` builds links only for `http(s)` and renders markup literally (tested).
- *Minor, non-blocking:* for supply type 1 the heading ("See the AEMPS information note") and the agency's own note ("Consultar Nota Informativa: …") say the same thing twice. That is accepted: the note is the agency's text, shown verbatim.
- *Minor, non-blocking (hardening):* `SafetyNotice.url` is used as an `href` exactly as CIMA sends it. The source is trusted, and React 19 neutralises `javascript:` URLs. Still, the client could keep only `http(s)` URLs in `_parse_notice`, as `LinkifiedText` already does for notes.
