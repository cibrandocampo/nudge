# T116 — Prospecto en el frontend: acordeón de secciones

## Context

Plan: [docs/plans/regulatory-product-data.md](../plans/regulatory-product-data.md),
secciones 7 (Leaflet) y 8.

T115 expone `GET /api/stock/{id}/leaflet/`, que responde de tres maneras:

- `200` con `{sections: [{key, title, html}], source_url, fetched_at, language}`.
  El HTML ya llega **saneado** en el backend: sin estilos, scripts ni eventos;
  con imágenes solo `data:` y con enlaces `https` que llevan `rel` y `target`.
- `404` con `{"code": "leaflet_pending"}` si el prospecto aún no se ha
  descargado.
- `404` con `{"code": "no_national_code"}` si el stock no tiene CN.

El usuario quiere leer el prospecto **sin sentir que sale de la app**. La
opción elegida es un acordeón dentro de la sección «Información del
medicamento» (`components/RegulatoryInfoSection.jsx`, T113): un botón por
sección del prospecto, que se carga al abrirlo por primera vez y queda guardado
en la caché persistente, así que después se lee sin conexión. Si no hay
secciones, solo aparece el enlace «Ver el prospecto en {{source}}».

Puntos del código actual que hay que respetar:

- **Acordeón**: en el repo no hay un componente genérico. El patrón es un
  botón con `aria-expanded` y un `Icon` de chevron, con los estilos de
  `cards.groupHeader` (`StockLotsList.jsx:84`, `InventoryAlertBanner`,
  `SettingsPage.jsx:627-633`).
- **HTML remoto**: el único `dangerouslySetInnerHTML` actual está en
  `IconsSprite.jsx:17`. Este sería el segundo, y solo es aceptable porque el
  backend sanea el HTML. Documéntalo en el componente: nunca se renderiza aquí
  HTML que no venga de ese endpoint.
- **CSP** (`csp.spec.js`, proyecto `chromium-preview`): falla con cualquier
  violación. El HTML saneado no trae `style=""`; los estilos del prospecto
  (tablas, imágenes, márgenes) van en un CSS Module y se aplican a los
  descendientes del contenedor.
- **Persistencia**: todas las queries se guardan en IndexedDB (`maxAge` 30
  días). Un prospecto ocupa unas decenas de KB; es aceptable.

**Dependencies**: T113, T115.

## Objective

Al terminar, la sección del medicamento incluye «Prospecto»: un acordeón con
las secciones de CIMA en el estilo de la app, que se carga al abrir la primera
y se lee sin conexión después. Muestra estados de carga, «prospecto aún no
disponible» y error, y el enlace a la fuente. La CSP de preview sigue sin
violaciones con el prospecto abierto, y todo está cubierto por tests y
traducido.

## Step 1 — Hook `useLeaflet`

`hooks/useLeaflet.js`:

- `useQuery(['stock', id, 'leaflet'], …)`, con `enabled` controlado por quien
  lo usa: solo cuando el usuario abre el acordeón por primera vez;
- con un `404 leaflet_pending`, el estado es «pendiente», no un error;
- `staleTime` largo (24 h): el prospecto cambia muy poco. Se invalida cuando
  cambia el `fetched_at` del resumen regulatorio, que es lo que pasa tras un
  refresco.

## Step 2 — Componente `LeafletAccordion`

`components/LeafletAccordion.jsx` + `LeafletAccordion.module.css`:

- **Cabecera.** Un botón «Prospecto» (`regulatory.leaflet.title`) con
  `aria-expanded`. Al abrirse por primera vez, activa la query.
- **Estados:**
  - cargando → `regulatory.leaflet.loading`;
  - pendiente → `regulatory.leaflet.pending`;
  - error → `regulatory.leaflet.error` con un botón para reintentar;
  - sin secciones → solo el enlace.
- **Secciones.** Un botón por sección con `aria-expanded` y
  `aria-controls`, y el `title` como texto. Solo una abierta a la vez: abrir
  una cierra la anterior y lleva el foco y el desplazamiento a su cabecera
  (`scrollIntoView({block: 'start'})`).
- **Contenido.** `<div className={styles.leafletHtml} lang={language}
  dangerouslySetInnerHTML={{__html: section.html}} />`, con un comentario
  que explique por qué es seguro (saneado en
  `backend/apps/regulatory/sanitize.py`) y que no se debe usar con otro
  origen.
- **Enlace.** «Ver el prospecto en {{source}}» (`regulatory.leaflet.viewSource`)
  a `source_url`, `target="_blank" rel="noopener noreferrer"`, siempre al
  final.
- **CSS del contenido** (`.leafletHtml`, que afecta a los descendientes):
  - tipografía y márgenes con los tokens de `index.css`;
  - `img { max-width: 100%; height: auto }`;
  - tablas con `overflow-x: auto` en un contenedor, para que una tabla ancha
    no desborde los 375 px: si hace falta, envuélvela con un pequeño
    post-proceso en el render que no toque el HTML, o usa `display: block` en
    la tabla;
  - enlaces con el color de enlace de la app.

`RegulatoryInfoSection` lo renderiza después de las notas de seguridad, solo
cuando `fetch_status === 'ok'`.

## Step 3 — i18n

Con el prefijo `regulatory.leaflet.`: `title`, `loading`, `pending`, `error`,
`retry` y `viewSource`, en los tres idiomas.

## Step 4 — CSP

Amplía `e2e/tests/csp.spec.js` (proyecto preview): con user1, abre «Fast-acting
insulin», contesta la propuesta de nombre si aparece, abre «Prospecto» y una
sección con imagen o tabla. La spec ya falla ante cualquier violación; el
recorrido nuevo solo tiene que pasar por esa pantalla.

Los datos del prospecto vienen de la semilla (T115), porque en E2E la red está
apagada.

## Step 5 — Tests

`components/__tests__/LeafletAccordion.test.jsx`, un concepto por test:

- cerrado no pide nada, y al abrirlo hace una sola petición;
- los estados de carga, pendiente (`404 leaflet_pending`), error con
  reintento y sin secciones (solo el enlace);
- abrir una sección muestra su HTML con el `lang` correcto, y abrir otra
  cierra la primera;
- `aria-expanded` y `aria-controls` correctos;
- el enlace a la fuente lleva `rel` y `target`;
- un `fetched_at` nuevo en el resumen vuelve a pedir el prospecto;
- en `RegulatoryInfoSection.test.jsx`: el acordeón solo aparece con
  `fetch_status === 'ok'`.

En `test/mocks/handlers.js`, un handler por defecto para
`GET /stock/:id/leaflet/` con dos secciones pequeñas.

## DoD — Definition of Done

1. Tests afectados en verde:
   `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/LeafletAccordion.test.jsx src/components/__tests__/RegulatoryInfoSection.test.jsx`
2. `LeafletAccordion.jsx`, `useLeaflet.js` y `RegulatoryInfoSection.jsx` sin
   líneas descubiertas.
3. Suite completa con cobertura y los umbrales en verde
   (`--coverage.reportsDirectory=/tmp/coverage-t116`).
4. Lint y formato limpios.
5. Paridad i18n con las seis claves nuevas presentes en los tres idiomas.
6. `dangerouslySetInnerHTML` solo en `IconsSprite.jsx` y `LeafletAccordion.jsx`:
   `grep -rln "dangerouslySetInnerHTML" frontend/src --include=*.jsx | grep -v __tests__`.
7. `csp.spec.js` en verde en `chromium-preview`, con el recorrido nuevo
   (pila preview levantada y reiniciada tras el build).
8. Comprobación en el navegador (dev, 375 px y 1280 px), con la semilla:
   - el prospecto de FIASP se abre por secciones;
   - las tablas no desbordan a 375 px;
   - tras abrirlo una vez, sin conexión (DevTools › Offline) vuelve a leerse
     después de recargar.

   Capturas en la evidencia.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests afectados | Comando del DoD 1 `2>&1` | `evidence/T116/unit.txt` | 0 failed |
| 2 | Cobertura de los ficheros tocados | `npx vitest run --coverage --coverage.reportsDirectory=/tmp/coverage-t116-files --coverage.include=src/components/LeafletAccordion.jsx --coverage.include=src/hooks/useLeaflet.js --coverage.include=src/components/RegulatoryInfoSection.jsx …` | `evidence/T116/coverage_files.txt` | `Uncovered Line #s` vacío |
| 3 | Suite + cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t116 2>&1` | `evidence/T116/coverage.txt` | umbrales superados |
| 4 | Lint + formato | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend sh -c "npm run lint && npm run format:check" 2>&1` | `evidence/T116/lint.txt` | exit 0 |
| 5 | Paridad i18n | Script `node -e` como el de T112, con las seis claves `regulatory.leaflet.*` | `evidence/T116/i18n.txt` | `true true` |
| 6 | HTML remoto acotado | grep del DoD 6 | `evidence/T116/inner_html.txt` | solo `IconsSprite.jsx` y `LeafletAccordion.jsx` |
| 7 | CSP | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test csp.spec --project=chromium-preview --retries=0 2>&1` | `evidence/T116/csp.txt` | 0 failed |
| 8 | Revisión en el navegador | Navegador, dev, a 375 px y 1280 px, más la prueba sin conexión | `evidence/T116/visual/*.png` | los tres puntos del DoD 8 |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/LeafletAccordion.jsx` | CREATE |
| `frontend/src/components/LeafletAccordion.module.css` | CREATE |
| `frontend/src/hooks/useLeaflet.js` | CREATE |
| `frontend/src/components/RegulatoryInfoSection.jsx` | MODIFY |
| `frontend/src/i18n/en.json` | MODIFY |
| `frontend/src/i18n/es.json` | MODIFY |
| `frontend/src/i18n/gl.json` | MODIFY |
| `frontend/src/test/mocks/handlers.js` | MODIFY |
| `frontend/src/components/__tests__/LeafletAccordion.test.jsx` | CREATE |
| `frontend/src/components/__tests__/RegulatoryInfoSection.test.jsx` | MODIFY |
| `e2e/tests/csp.spec.js` | MODIFY |

## Execution evidence

**Date**: 2026-11-10
**Branch**: `feat/regulatory-product-data` (on top of T115, uncommitted)
**Modified files**:
- `frontend/src/hooks/useLeaflet.js` — new. `['stock', id, 'leaflet']`, `enabled` from the caller; `404 leaflet_pending` → `{ pending: true }` (data, not error; `staleTime` 0 so it is asked again); otherwise `staleTime` 24 h; invalidated (exact key) when the summary's `fetched_at` moves, first render excluded — the `useRegulatoryDetail` pattern.
- `frontend/src/components/LeafletAccordion.jsx` + `.module.css` — new. "Patient leaflet" disclosure (`aria-expanded`), states loading / pending + retry / error + retry / no sections (link only); one section open at a time with `aria-expanded` + `aria-controls`; the opened header is scrolled to (`scrollIntoView({block: 'start'})`, `scroll-margin-top` clears the sticky app header) and focused; content through `dangerouslySetInnerHTML` with the safety comment pointing at `backend/apps/regulatory/sanitize.py`; `lang` from the response; source link last, `target="_blank" rel="noopener noreferrer"`. All leaflet styling via `.leafletHtml` descendant rules (tokens, `img {max-width:100%}`, `table {display:block; overflow-x:auto}`, links in `--c-primary`).
- `frontend/src/components/RegulatoryInfoSection.jsx` — renders the accordion after the safety notices when `fetch_status === 'ok'`.
- `frontend/src/i18n/{en,es,gl}.json` — `regulatory.leaflet.{title,loading,pending,error,retry,viewSource}`.
- `frontend/src/test/mocks/handlers.js` — default `GET /stock/:id/leaflet/` with two small sections.
- `frontend/src/components/__tests__/LeafletAccordion.test.jsx` — new, 17 tests; `RegulatoryInfoSection.test.jsx` — 2 tests (accordion only with `ok`).
- `e2e/tests/csp.spec.js` — "the leaflet renders under the CSP": reset seed, user1, Fast-acting insulin, keep the name, open the leaflet and its last section (pack image + table).

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Affected tests | `docs/tasks/evidence/T116/unit.txt` | PASS — 2 files, 48 tests |
| 2 | Touched files fully covered | `docs/tasks/evidence/T116/coverage_files.txt` | PASS — `LeafletAccordion.jsx`, `RegulatoryInfoSection.jsx`, `useLeaflet.js` 100 % statements/branches/lines |
| 3 | Full suite + thresholds | `docs/tasks/evidence/T116/coverage.txt` | PASS — 111 files, 2075 tests; 98.88 / 97.31 / 98.66 / 99.57 |
| 4 | Lint + format | `docs/tasks/evidence/T116/lint.txt` | PASS — exit 0 |
| 5 | i18n parity + six keys | `docs/tasks/evidence/T116/i18n.txt` | PASS — 584 keys each, `true true` |
| 6 | Remote HTML confined | `docs/tasks/evidence/T116/inner_html.txt` | PASS — only `IconsSprite.jsx` and `LeafletAccordion.jsx` |
| 7 | CSP on preview (rebuilt + restarted) | `docs/tasks/evidence/T116/csp.txt` | PASS — 4 passed, incl. the leaflet walk |
| 8 | Browser, dev, 375 / 1280 px + offline | `docs/tasks/evidence/T116/visual/*.png`, `measurements.json`, `t116visual.mjs` | PASS — FIASP opens by sections; at 375 px no horizontal page scroll (scrollWidth 375), the table fits (275 px, ends at x=325), image 225 px; opened header lands under the sticky bar (top 56) with focus; offline + reload: 7 sections, a section opens from the persisted cache under the "No connection" banner |

### Design decisions

- **Pending is answered with "Retry", not polled.** A leaflet stays pending only seconds after a first link (or forever with fetching off, as in CI); a bounded poll would add timers for a rare state. "Retry" asks again, and `staleTime` 0 for pending means any remount asks too.
- **`enabled` follows the accordion's open state.** Reopening uses the cache; a closed accordion with a stale leaflet costs nothing.
- **Known cost of the `['stock', id, …]` key** (kept as the task specifies): stock mutations invalidate the `['stock']` prefix, so with the leaflet open a consumption on the same page refetches it (~50 KB). Accepted for the cleanup it buys (`removeQueries(['stock', id])` on delete takes the leaflet with it).

### Observations

- CIMA's leaflets come from Word: bullets are a literal "•" followed by non-breaking spaces, which renders as a wide gap after each bullet (`375-03`, `1280-01`). Content, not markup; left as the agency wrote it.

## Code Review — APPROVED

**Date**: 2026-11-11

Run on `feat/regulatory-leaflet-and-alerts` (`5e313f1`, PR #102, CI green).

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | ESLint + Prettier | `tasks/evidence/T116/qa/lint_format.txt` | PASS |
| 2 | Affected tests | `tasks/evidence/T116/qa/unit.txt` | PASS — 2 files, 48 tests |
| 3 | `LeafletAccordion.jsx`, `useLeaflet.js`, `RegulatoryInfoSection.jsx` covered | `tasks/evidence/T116/qa/coverage_frontend.txt` | PASS — 100 % statements, branches and lines, no uncovered lines |
| 4 | Full suite + thresholds | `tasks/evidence/T116/qa/frontend_full.txt` | PASS — 112 files, 2101 tests; 98.89 / 97.33 / 98.66 / 99.57 |
| 5 | i18n parity + six keys | `tasks/evidence/T116/qa/i18n.txt` | PASS — 589 each, `true true` |
| 6 | `dangerouslySetInnerHTML` confined | `tasks/evidence/T116/qa/inner_html.txt` | PASS — `IconsSprite.jsx`, `LeafletAccordion.jsx` |
| 7 | CSP on preview (restarted, rebuilt) | `tasks/evidence/T116/qa/csp.txt` | PASS — 4 passed, the leaflet walk included |
| 8 | Browser 375 / 1280 + offline | `tasks/evidence/T116/qa/visual/*.png`, `measurements.txt` | PASS — sections open one at a time, header lands at 56 px under the sticky bar with focus; table 275 px inside 375 (page scrollWidth 375), image 225 px; offline + reload opens a section from the persisted cache (the screenshot shows the "No connection" banner; the script's `offlineBanner: false` is its own regex not matching that wording) |
| 9 | Scope and code review | — | PASS — the HTML is rendered only from the leaflet endpoint, with the safety comment; titles go through React as text; `lang` from the response |

### Observations

- Known cost kept from execution: under the `['stock', id, 'leaflet']` key, a stock mutation on the same page refetches an open leaflet (~50 KB). Acceptable; a dedicated key would avoid it.
- The Word-made bullets of CIMA leaflets ("•" plus non-breaking spaces) leave a wide gap: agency content, left as written.
