# T119 — Alertas regulatorias en el inventario y apertura desde la notificación

## Context

Plan: [docs/plans/regulatory-product-data.md](../plans/regulatory-product-data.md),
sección 7 (Inventory y Service worker).

Faltan dos piezas de la fase 3 en el frontend:

1. **Inventario.** El usuario decidió que los problemas regulatorios activos
   aparezcan también en el banner de alertas del inventario y en el filtro
   «Atención», no solo en la página del producto: así el aviso sigue a la
   vista cuando ya se descartó el push. Hoy:
   - el banner es `components/InventoryAlertBanner.jsx`, usado en
     `pages/InventoryPage.jsx:259`;
   - la lógica está en `utils/stockAlerts.js`:
     - `needsAttention(stock)` (`:34`) controla el banner y el chip
       «Atención» (`utils/stockSearch.js:57`);
     - `worstSeverity` (`:51`) da el color del grupo;
     - `buildStockAlerts(stocks, today)` (`:90`) devuelve, por stock,
       `{stock, severity, labels: [{key, params, tone}]}`.
   - El listado `['stock']` ya trae `regulatory` con `supply_severity`,
     `marketed`, `status` y `fetch_status` (T111).
2. **Notificación.** T118 envía el resumen con `data.stock_id` (un solo
   producto) o `data.path = "/inventory"` (varios). Hoy `frontend/src/sw.js`,
   en `notificationclick` (`:179-199`), solo entiende `routine_id`; con
   cualquier otra cosa abre `/`. La página de producto es `/inventory/{id}`
   (`App.jsx:69`). No hay tests del service worker: para probar el enrutado,
   la decisión de URL sale a una función pura importable.

Las notas de seguridad **no** van al banner: son noticias, no un estado que
dura. Se ven en el push y en la página del producto.

**Dependencies**: T118.

## Objective

Al terminar, un stock con un problema de suministro activo, que ya no se
comercializa, o con la autorización suspendida o revocada, aparece en el banner
del inventario con su etiqueta y tono, entra en el filtro «Atención» y marca el
color de su grupo. Pulsar el resumen push abre el producto o el inventario,
según su `data`. Todo cubierto por tests y traducido.

## Step 1 — `utils/stockAlerts.js`

Las alertas regulatorias se basan solo en campos del modelo, y **solo cuando
hay datos**: `stock.regulatory?.fetched_at` no nulo y `fetch_status` distinto
de `not_found`. **No** se exige `fetch_status === 'ok'`: desde T113,
«Actualizar información» pone la presentación en `pending` mientras la
consulta está en curso (o `error` si falla), y en ambos casos los datos de la
última consulta buena siguen siendo válidos; exigir `ok` haría parpadear el
banner en cada refresco. Sin `fetched_at` (nunca consultado) o con
`not_found` no hay alerta.

| Condición | Clave | Tono |
|-----------|-------|------|
| `supply_severity === 'danger'` | `inventory.alertSupplyProblem` | `danger` |
| `supply_severity === 'warning'` | `inventory.alertSupplyLimited` | `warning` |
| `marketed === false` | `inventory.alertNotMarketed` | `warning` |
| `status === 'suspended'` | `inventory.alertAuthorizationSuspended` | `danger` |
| `status === 'revoked'` | `inventory.alertAuthorizationRevoked` | `danger` |

- `needsAttention` es verdadero si se cumple cualquiera de ellas.
- `worstSeverity` las tiene en cuenta.
- `buildStockAlerts` añade sus etiquetas después de las de stock y caducidad,
  sin cambiar el orden de las existentes.
- Actualiza el docstring del módulo.

## Step 2 — Enrutado del service worker

1. Crea `src/swRouting.js` con la función pura
   `notificationTargetUrl(data, action)`:
   - conserva exactamente el comportamiento actual de `routine_id` y
     `mark-done`;
   - con `stock_id` → `/inventory/${stock_id}`;
   - con `path` que empiece por `/` (y no por `//`) → ese `path`;
   - cualquier otra cosa → `/`.
2. `sw.js` la importa y la usa. El resto del handler (reutilizar una ventana
   abierta o abrir una nueva) no cambia.
3. Comprueba que Vite empaqueta el import dentro del SW: el build de preview
   genera `sw.js` sin imports sin resolver. Abre `dist/sw.js` o revisa la
   salida de `npm run build`.

## Step 3 — i18n

En los tres idiomas: `inventory.alertSupplyProblem`,
`inventory.alertSupplyLimited`, `inventory.alertNotMarketed`,
`inventory.alertAuthorizationSuspended` e
`inventory.alertAuthorizationRevoked`. Textos cortos que quepan en el banner a
375 px.

## Step 4 — Tests

- `utils/__tests__/stockAlerts.test.js`, un test por fila de la tabla del
  Step 1, y además:
  - sin `fetched_at`, con `not_found` o con `regulatory: null` no hay alerta; con `pending` o `error` y `fetched_at`, la alerta de la última consulta buena se mantiene;
  - una alerta regulatoria sola hace verdadero `needsAttention`;
  - `worstSeverity` sube a `danger` con `supply_severity === 'danger'`;
  - las etiquetas de stock y caducidad conservan su orden y van primero.
- `components/__tests__/InventoryAlertBanner.test.jsx`: un stock con problema
  de suministro aparece en el banner con su etiqueta.
- `utils/__tests__/stockSearch.test.js` (o donde se prueba el chip): el filtro
  «Atención» incluye un stock con alerta solo regulatoria.
- `__tests__/swRouting.test.js`:
  - `routine_id` con y sin `mark-done` (el comportamiento actual);
  - `stock_id` → `/inventory/{id}`;
  - `path` válido;
  - `path` `//evil.com` → `/`;
  - `path` sin barra inicial → `/`;
  - vacío → `/`.

## DoD — Definition of Done

1. Tests afectados en verde:
   `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/utils/__tests__/stockAlerts.test.js src/components/__tests__/InventoryAlertBanner.test.jsx src/utils/__tests__/stockSearch.test.js src/__tests__/swRouting.test.js`
2. `stockAlerts.js` y `swRouting.js` sin líneas descubiertas.
3. Suite completa con cobertura y los umbrales en verde
   (`--coverage.reportsDirectory=/tmp/coverage-t119`).
4. Lint y formato limpios.
5. Paridad i18n con las cinco claves nuevas en los tres idiomas.
6. El build de producción del SW no deja imports sin resolver:
   `docker compose --env-file .env -f dev/docker-compose.yml exec frontend sh -c "npm run build >/dev/null && grep -c 'swRouting' dist/sw.js"`
   devuelve `0`, porque el código va incluido y no importado.
7. E2E del inventario en verde (`chromium-dev`, `--retries=0`):
   `inventory.spec.js`, `inventory-search.spec.js`, `inventory-groups.spec.js`
   e `inventory-pinned.spec.js`. Con la semilla, «Fast-acting insulin» aparece
   en el banner: si alguna spec cuenta las filas del banner o del filtro
   «Atención», diagnostica y ajusta la spec solo si el recuento cambió
   legítimamente.
8. Comprobación en el navegador (dev, 375 px):
   - el banner muestra «Fast-acting insulin» con la etiqueta de suministro;
   - el chip «Atención» lo incluye;
   - pulsar una notificación de prueba con `data.stock_id`, enviada desde el
     shell con `send_push_notification`, abre su página.

   Capturas en la evidencia.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Tests afectados | Comando del DoD 1 `2>&1` | `evidence/T119/unit.txt` | 0 failed |
| 2 | Cobertura de los ficheros tocados | `npx vitest run --coverage --coverage.reportsDirectory=/tmp/coverage-t119-files --coverage.include=src/utils/stockAlerts.js --coverage.include=src/swRouting.js …` | `evidence/T119/coverage_files.txt` | `Uncovered Line #s` vacío |
| 3 | Suite + cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t119 2>&1` | `evidence/T119/coverage.txt` | umbrales superados |
| 4 | Lint + formato | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend sh -c "npm run lint && npm run format:check" 2>&1` | `evidence/T119/lint.txt` | exit 0 |
| 5 | Paridad i18n | Script `node -e` como el de T112, con las cinco claves `inventory.alert*` nuevas | `evidence/T119/i18n.txt` | `true true` |
| 6 | SW empaquetado | Comando del DoD 6 | `evidence/T119/sw_build.txt` | `0` |
| 7 | E2E del inventario | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:15173 -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test inventory --project=chromium-dev --retries=0 2>&1` | `evidence/T119/e2e.txt` | 0 failed |
| 8 | Revisión en el navegador | Navegador, dev, a 375 px | `evidence/T119/visual/*.png` | banner, chip y apertura desde la notificación |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/utils/stockAlerts.js` | MODIFY |
| `frontend/src/swRouting.js` | CREATE |
| `frontend/src/sw.js` | MODIFY |
| `frontend/src/i18n/en.json` | MODIFY |
| `frontend/src/i18n/es.json` | MODIFY |
| `frontend/src/i18n/gl.json` | MODIFY |
| `frontend/src/utils/__tests__/stockAlerts.test.js` | MODIFY |
| `frontend/src/components/__tests__/InventoryAlertBanner.test.jsx` | MODIFY |
| `frontend/src/utils/__tests__/stockSearch.test.js` | MODIFY |
| `frontend/src/__tests__/swRouting.test.js` | CREATE |
| `e2e/tests/inventory*.spec.js` | MODIFY (solo si el diagnóstico lo justifica) |

## Execution evidence

**Date**: 2026-11-11
**Branch**: `feat/regulatory-product-data` (on top of T115–T118, uncommitted)
**Modified files**:
- `frontend/src/utils/stockAlerts.js` — new `regulatoryLabels(stock)` (the Step 1 table, only with data: `fetched_at` set and not `not_found`; `pending`/`error` keep the last good verdict); `needsAttention` and `worstSeverity` include it; `buildStockAlerts` appends its labels after the stock and expiry ones; doc comments updated.
- `frontend/src/swRouting.js` — new `notificationTargetUrl(data, action)`: routine (+ `mark-done`) exactly as before, `stock_id` → `/inventory/{id}`, same-origin `path` (starts with `/`, not `//`) → that path, anything else → `/`.
- `frontend/src/sw.js` — `notificationclick` uses it; the window reuse / open logic is unchanged.
- `frontend/src/i18n/{en,es,gl}.json` — the five `inventory.alert*` keys.
- Tests: `utils/__tests__/stockAlerts.test.js`, `components/__tests__/InventoryAlertBanner.test.jsx`, `utils/__tests__/stockSearch.test.js` (additions), `__tests__/swRouting.test.js` (new).
- No E2E spec needed a change.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Affected tests | `docs/tasks/evidence/T119/unit.txt` | PASS — 4 files, 81 tests |
| 2 | `stockAlerts.js`, `swRouting.js` fully covered | `docs/tasks/evidence/T119/coverage_files.txt` | PASS — 100 % statements/branches/lines |
| 3 | Full suite + thresholds | `docs/tasks/evidence/T119/coverage.txt` | PASS — 112 files, 2101 tests; 98.89 / 97.33 / 98.66 / 99.57 |
| 4 | Lint + format | `docs/tasks/evidence/T119/lint.txt` | PASS — exit 0 |
| 5 | i18n parity + five keys | `docs/tasks/evidence/T119/i18n.txt` | PASS — 589 keys each, `true true` |
| 6 | SW bundles the routing | `docs/tasks/evidence/T119/sw_build.txt` | PASS — `grep -c swRouting dist/sw.js` = 0, the `inventory/${…stock_id}` route is inlined, no `import` left |
| 7 | Inventory E2E (`chromium-dev`, `--retries=0`) | `docs/tasks/evidence/T119/e2e.txt` | PASS — 20 passed; no backend reload during the run (24 → 24) |
| 8 | Browser, dev, 375 px | `docs/tasks/evidence/T119/visual/*.png`, `report.json`, `t119visual.mjs`, `../push_payload.txt` | PASS — banner row "Fast-acting insulin · Supply problem" (`375-01`); the Attention chip lists it (`375-02`); a digest notification shown by the app's real service worker and clicked opens `/inventory/102695`, its page (`375-03`, under the seed's pending name offer) |

**How DoD 8's notification was driven.** Headless Chromium has no push service or notification tray to click. The payload is the backend's own: `notify_regulatory_digest` with `webpush` patched to capture its `data` (`push_payload.txt`). The script then hands it to the app's real service worker as a `push` event — `sw.js` shows the notification (title, body, `data.stock_id`, `tag` read back from `getNotifications`) — and dispatches `notificationclick` on that notification; the page navigates to `/inventory/102695`. Needed `chromium.launch({ channel: 'chromium' })`: Playwright's default `chromium-headless-shell` reports the notification permission as `denied` even when granted.

### Design decisions

- **The alert gate is "has data", not `ok`** (as the task specifies): a refresh in flight or failed keeps the banner steady.
- **Supply and authorisation take one label each** (`else if`): `supply_severity` and `status` are single values; marketing is independent and can add its own.
- **A `mark-done` action without a routine falls through to `stock_id`/`path`** instead of `/`. No such notification exists (only routine notifications carry actions); every case the old handler handled maps the same.

## Code Review — APPROVED

**Date**: 2026-11-11

Run on `feat/regulatory-leaflet-and-alerts` (`5e313f1`, PR #102, CI green).

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | ESLint + Prettier | `tasks/evidence/T119/qa/lint_format.txt` | PASS |
| 2 | Affected tests | `tasks/evidence/T119/qa/unit.txt` | PASS — 4 files, 81 tests |
| 3 | `stockAlerts.js`, `swRouting.js` covered | `tasks/evidence/T119/qa/coverage_frontend.txt` | PASS — 100 %, no uncovered lines |
| 4 | Full suite + thresholds | `tasks/evidence/T119/qa/frontend_full.txt` (same commit, run in T116's QA this session) | PASS — 2101 tests, thresholds met |
| 5 | i18n parity + five keys | `tasks/evidence/T119/qa/i18n.txt` | PASS — 589 each, `true true` |
| 6 | SW bundles the routing | `tasks/evidence/T119/qa/sw_build.txt` | PASS — 0 `swRouting` mentions, the `inventory/${…stock_id}` route inlined |
| 7 | Inventory E2E (`chromium-dev`, `--retries=0`) | `tasks/evidence/T119/qa/e2e.txt` | PASS — 20 passed |
| 8 | Browser, 375 px | `tasks/evidence/T119/qa/visual/*.png`, `report.txt`, `push_payload.txt` | PASS — banner row "Fast-acting insulin · Supply problem"; the Attention chip lists it; the backend's own digest payload, shown by the real service worker and clicked, opens `/inventory/105458` |
| 9 | Scope and code review | — | PASS — alert gate on data presence (not `ok`), labels after stock/expiry, routine routing unchanged, `//host` rejected |

### Observations

- **A click in the very page load that installed the service worker does nothing** (no `clients.claim()`, `navigate()` rejects an uncontrolled client, no `openWindow` fallback). Pre-existing on `main`, routine notifications included; found and documented in T120. Worth a small `/fix`.
