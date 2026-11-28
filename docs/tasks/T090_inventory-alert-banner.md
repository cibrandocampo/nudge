# T090 — Banner único de alertas agrupado por producto

## Context

`InventoryPage` abre con cuatro bloques `StockAlertCard` (líneas 146-214) que
listan cada producto en problema. Las de caducidad emiten un badge **por
lote** (`flatMap` en :165 y :200), así que un producto con tres lotes tocados
sale tres veces. Con 3 productos el bloque ocupa 240 px; con 20 y la mitad
afectados, entre 600 y 900 px — una pantalla entera antes del primer
producto. Y es información duplicada: todos esos productos aparecen abajo con
su punto y su borde de color.

Plan: `docs/plans/inventory-at-scale.md`, fase 1.

**Dependencies**: None.

## Objective

Un solo banner plegado por defecto que resume cuántos productos requieren
atención. Al desplegarlo muestra **una fila por producto** (no por lote), y
cada fila navega a `/inventory/:id`. Los cuatro `StockAlertCard` desaparecen.

## Step 1 — `utils/stockAlerts.js`

Nuevo módulo que colapsa las cuatro categorías actuales en una lista por
producto. Toda la lógica de clasificación sale de `InventoryPage` y vive aquí.

```js
// buildStockAlerts(stocks, today) → [{ stock, severity, labels }]
//   severity: 'danger' | 'warning'   (danger gana si el producto tiene ambos)
//   labels:   array de claves i18n ya resueltas por el llamante, o de
//             descriptores { key, params } — decide el implementador, pero
//             el módulo NO importa i18next: recibe/devuelve datos, no texto.
```

Reglas de composición, en este orden dentro de `labels`:

1. `stock_severity === 'critical'` → etiqueta de stock crítico, con
   `quantity_available`.
2. `expiry_severity === 'reached'` → etiqueta con el **número de lotes**
   alcanzados (no uno por lote).
3. `stock_severity === 'low'` → etiqueta de stock bajo, con
   `estimated_depletion_date` si existe.
4. `expiry_severity === 'soon'` → etiqueta con el número de lotes próximos y
   la fecha **más cercana** de entre ellos.

Un producto con dos problemas produce **una** entrada con dos etiquetas.
`severity` es `'danger'` si alguna etiqueta es de tipo danger.

Orden de la lista: `danger` antes que `warning`, y dentro de cada bloque
alfabético por `stock.name`.

Reutiliza el conteo de lotes que hoy hace `lotsByExpirySeverity`
(`InventoryPage.jsx:26-36`): mueve esa función a este módulo, no la dupliques.

## Step 2 — `InventoryAlertBanner.jsx`

Componente nuevo en `frontend/src/components/`, con su `.module.css`.

- **Plegado** (estado inicial, siempre): una fila con icono de aviso, el
  recuento (`t('inventory.alertBannerSummary', { count })`) y un chevron.
  Testid `inventory-alert-banner`.
- **Desplegado**: una fila por producto. Cada fila es un `<Link>` a
  `/inventory/${stock.id}` con punto de severidad, nombre y sus etiquetas.
  Testid `inventory-alert-row` con `data-severity`.
- El estado plegado/desplegado es `useState` local y **no se persiste**: es un
  vistazo, no un modo. No añadas `localStorage`.
- Si no hay alertas el componente devuelve `null` y la página no reserva
  espacio.
- Sigue el registro visual de `AlertBanner.jsx` (que ya existe para el aviso
  de push) en la medida en que encaje; no dupliques su CSS si puedes
  reutilizar `cards.module.css`.

## Step 3 — Cablear en `InventoryPage` y retirar lo viejo

- Sustituye el bloque `{hasAlerts && (...)}` completo (:146-214) por
  `<InventoryAlertBanner stocks={stocks} today={today} />`.
- Borra `StockAlertCard.jsx` y `StockAlertCard.module.css`: su único
  importador es `InventoryPage` (verificado — no hay otro).
- Borra de `InventoryPage` la función `lotsByExpirySeverity` (movida en el
  paso 1) y los imports que queden huérfanos (`StockAlertCard`,
  `lotExpirySeverity`, `formatShortDate` si ya no se usan).

## Step 4 — i18n

Claves nuevas en **los tres** ficheros (`en`, `es`, `gl`), objetos planos con
claves punteadas. Retira las claves de los cuatro bloques que desaparecen
(`inventory.criticalStockAlert`, `inventory.expiryReachedAlert`,
`inventory.lowStockAlert`, `inventory.expiringSoonAlert` y sus `*Item`)
**solo si** no las usa nadie más — compruébalo con `rg` antes de borrar.

La paridad entre los tres locales es DoD: verifica con
`set(json.load(...))` por locale que los tres tienen exactamente el mismo
conjunto de claves.

## Step 5 — Tests

- `utils/__tests__/stockAlerts.test.js` **nuevo**: agrupación por producto,
  producto con dos problemas → una entrada con dos etiquetas, orden por
  severidad y luego alfabético, lista vacía.
- `components/__tests__/InventoryAlertBanner.test.jsx` **nuevo**: plegado por
  defecto, despliega al pulsar, cada fila enlaza al detalle correcto, devuelve
  `null` sin alertas.
- Borra `components/__tests__/StockAlertCard.test.jsx`.
- `pages/__tests__/InventoryPage.test.jsx`: actualiza los asserts que buscan
  `alert-box` y los cuatro testids de alerta.

**Sin impacto en e2e**: ninguno de los testids de alerta aparece en
`e2e/tests/` (verificado). Basta con una pasada de humo de `inventory.spec.js`
para confirmar que la página sigue montando.

## DoD — Definition of Done

1. `rg -c "StockAlertCard" frontend/src` devuelve 0 y los dos ficheros del componente no existen.
2. `rg "alert-box|critical-stock-alert|expiry-reached-alert|low-stock-alert|expiring-soon-alert" frontend/src` sin resultados.
3. Un producto con stock crítico **y** caducidad alcanzada produce una sola fila en el banner, con dos etiquetas (cubierto por test unitario).
4. Paridad i18n: los tres locales con idéntico conjunto de claves.
5. `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage` con gates PASS (recuerda: ramas al 93, el resto al 95).
6. `inventory.spec.js` en verde en `chromium-dev`.
7. `npm run lint -- --max-warnings 0` y `npm run format:check` limpios.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Componente retirado | `rg -c "StockAlertCard" frontend/src ; ls frontend/src/components/StockAlertCard.* 2>&1` | `removed.txt` | 0 referencias, ficheros ausentes |
| 2 | Testids viejos fuera | `rg "alert-box\|critical-stock-alert\|expiry-reached-alert\|low-stock-alert\|expiring-soon-alert" frontend/src e2e 2>&1` | `old_testids.txt` | Sin resultados |
| 3 | Paridad i18n | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend node -e "const f=['en','es','gl'].map(l=>Object.keys(require('./src/i18n/'+l+'.json')).sort()); console.log(JSON.stringify(f[0])===JSON.stringify(f[1]) && JSON.stringify(f[1])===JSON.stringify(f[2]), f[0].length)"` | `i18n_parity.txt` | `true` + nº de claves |
| 4 | Cobertura | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage 2>&1 \| tail -15` | `coverage.txt` | Gates PASS |
| 5 | E2E humo | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:15173 -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test inventory --project=chromium-dev 2>&1 \| tail -5` | `e2e_inventory.txt` | 0 failed |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/utils/stockAlerts.js` | CREATE |
| `frontend/src/utils/__tests__/stockAlerts.test.js` | CREATE |
| `frontend/src/components/InventoryAlertBanner.jsx` | CREATE |
| `frontend/src/components/InventoryAlertBanner.module.css` | CREATE |
| `frontend/src/components/__tests__/InventoryAlertBanner.test.jsx` | CREATE |
| `frontend/src/components/StockAlertCard.jsx` | DELETE |
| `frontend/src/components/__tests__/StockAlertCard.test.jsx` | DELETE |
| `frontend/src/pages/InventoryPage.jsx` | MODIFY |
| `frontend/src/pages/__tests__/InventoryPage.test.jsx` | MODIFY |
| `frontend/src/i18n/{en,es,gl}.json` | MODIFY |

## Execution evidence

**Date**: 2026-08-11

**Modified files**:
- `frontend/src/utils/stockAlerts.js` — CREATE. `buildStockAlerts` collapses the four
  categories into one entry per stock; `lotsByExpirySeverity` moved here from the page.
- `frontend/src/components/InventoryAlertBanner.jsx` — CREATE. Collapsed summary +
  expandable list of per-product rows linking to `/inventory/:id`.
- `frontend/src/components/InventoryAlertBanner.module.css` — CREATE.
- `frontend/src/pages/InventoryPage.jsx` — MODIFY. 69 lines of alert JSX and the local
  `lotsByExpirySeverity` replaced by one `<InventoryAlertBanner />`; orphaned imports removed.
- `frontend/src/styles/cards.module.css` — MODIFY. `.alertsSection` deleted (orphaned).
- `frontend/src/components/StockAlertCard.jsx` and `__tests__/StockAlertCard.test.jsx` — DELETE.
  The task listed a `StockAlertCard.module.css` too; it never existed (the component drew
  entirely from `cards.module.css`). Row removed from the file table above.
- `frontend/src/utils/__tests__/stockAlerts.test.js` — CREATE (17 tests).
- `frontend/src/components/__tests__/InventoryAlertBanner.test.jsx` — CREATE (8 tests).
- `frontend/src/pages/__tests__/InventoryPage.test.jsx` — MODIFY. The 8-test
  "4 severity-driven blocks" describe replaced by 4 tests covering the page↔banner seam.
- `frontend/src/i18n/{en,es,gl}.json` — MODIFY. 11 old keys out, 9 new in, per locale.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | `StockAlertCard` fully retired, 0 references | `evidence/T090/removed.txt` | PASS |
| 2 | Old alert testids absent from `frontend/src` and `e2e` | `evidence/T090/old_testids.txt` | PASS |
| 3 | Two-problem product → one row, two labels | `evidence/T090/coverage.txt` (unit tests) + `inventory-expanded.png` | PASS |
| 4 | i18n parity across en/es/gl — 510 keys each | `evidence/T090/i18n_parity.txt` | PASS |
| 5 | Coverage gates (97.51 / 95.03 / 96.5 / 98.52 vs 95 / 93 / 95 / 95) | `evidence/T090/coverage.txt` | PASS |
| 6 | `inventory.spec.js` green on `chromium-dev` (5/5) | `evidence/T090/e2e_inventory.txt` | PASS |
| 7 | `lint --max-warnings 0` + `format:check` clean | `evidence/T090/lint_format.txt` | PASS |
| 8 | Real app, 390px viewport, collapsed and expanded | `evidence/T090/inventory-{collapsed,expanded}.png` | PASS |

Full suite: **1684 tests, 100 files, all passing**. `stockAlerts.js` at 100% on all
four metrics. The CSS module guard (`cssModuleReferences.test.js`) is green, covering
the classes that moved out of the deleted stylesheet.

### Design decisions

- **`quantity_available` for the low-stock label, where the old card used `quantity`.**
  A deliberate, visible change. The depletion estimate excludes expired lots from the
  burn rate (T164), so pairing "10 u." (which counts them) with "until 15 May" (which
  does not) misstated the position. Both labels in the merged row now quote the same
  figure the date is derived from.
- **Labels are descriptors (`{ key, params, tone }`), not text.** Keeps `stockAlerts.js`
  free of i18next so it is testable without a translation runtime, and leaves date
  formatting at the render boundary where `formatShortDate` already lives.
- **A severity no lot backs drops the row entirely.** The server judges expiry on its
  own `date.today()` and the client on UTC midnight, so they can disagree about a lot
  expiring exactly today. Rendering a row with a name and no reason would be worse than
  omitting it. Reachable branch, covered by test.
- **Rows are two lines, not one.** First attempt put name and labels side by side;
  flexbox sizes the label column from its max-content width before handing space back,
  so the product name — the thing you identify it by — was what truncated
  ("Glucose monitor se…"). A two-row grid with the dot spanning both reads both in full.
- **Plural keys use i18next `_one`/`_other`**, matching the existing convention in
  `routine.interval.*` and `offline.synced*`. Only the `count`-bearing keys need it;
  `qty`-bearing ones do not pluralise.
- **The banner is warning-toned regardless of the worst severity inside.** Its job is
  "there is something to look at"; which items are red is what the rows and the list
  below say. A red banner would overstate every time one product runs out.
- **`.alertsSection` deleted from `cards.module.css`.** Orphaned by this change;
  `cardStockBadge` was checked and kept, since `RoutineCard` and `HistoryEntryCard`
  still use it.
