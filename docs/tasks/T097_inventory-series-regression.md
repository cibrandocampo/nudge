# T097 — Regresión completa de la serie

## Context

La serie T090-T096 reescribe la pantalla de inventario entera y toca ambos
helpers de e2e. Cada tarea verificó lo suyo, pero nadie ha ejecutado la suite
completa con **todo** dentro, ni comprobado que los gates de cobertura
aguantan con el volumen de código nuevo.

Además la suite tiene flakiness residual conocida bajo carga completa en
`chromium-dev`: `stock-expiry.spec` y `pendingbadge-mobile-visual.spec` fallan
~1 de cada pasada, un test distinto cada vez, y todos pasan en aislamiento. La
firma es un timeout de 30 s a nivel de test más
`browserContext.close: Failed to find context` al final de la ejecución
serie — latencia acumulada de backend/DB, no contención ni código de app. Es
importante saber distinguirla de una regresión real introducida por esta
serie.

Plan: `docs/plans/inventory-at-scale.md`.

**Dependencies**: T095, T096.

## Objective

Confirmar con evidencia que la serie entera está verde en los dos proyectos de
Playwright, que los gates de cobertura pasan, y que cualquier fallo
intermitente que aparezca está diagnosticado y no simplemente reintentado.

## Step 1 — Suite unitaria completa con cobertura

Ejecuta la suite de frontend con cobertura y **lee la línea del gate que
falla**, no solo el código de salida. Los umbrales no son uniformes:
statements, functions y lines a 95, **branches a 93**. El código de esta serie
es rico en ramas (prioridad de severidad, línea 2 condicional, predicados de
chip, matching de búsqueda), así que el gate de ramas es el candidato a
romperse.

Backend igual: `fail_under = 95` de cobertura de línea en `pyproject.toml`.

Si falta cobertura, **comprueba primero que la rama es alcanzable**. En pasadas
anteriores se encontraron tres ramas muertas (un guard sobre un valor ya
normalizado aguas arriba, un `catch (OfflineError)` sobre una mutación
encolable, y un `validate_<field>` de DRF que duplicaba un `MinValueValidator`
de modelo). Borrar la rama muerta es el arreglo correcto; escribirle un test
infla el número y deja código engañoso.

Para localizar exactamente qué falta: `npx vitest run --coverage
--coverage.reporter=json` y lee `coverage/coverage-final.json` — los conteos
`d.b[id]` emparejados con `d.branchMap[id].locations[i]` dan la línea y el
tipo de rama. El reporter `text` trunca los nombres de fichero y no sirve.

## Step 2 — Cobertura de parche

Codecov comenta en el PR con cobertura de **parche** (solo líneas cambiadas),
que es un gate distinto del global. Con una serie de este tamaño es fácil
pasar el global y suspender el parche.

Calcúlala en local antes de empujar, con el método de
`docs/../memory: measure-patch-coverage-locally` — cruzar
`coverage-final.json` con `git diff -U0` sobre la rama base.

## Step 3 — Suite e2e completa, los dos proyectos

`chromium-dev` contra `http://localhost:15173` y `chromium-preview` contra
`http://localhost:14173`.

Para `chromium-preview` hace falta levantar el servicio:
`docker compose --env-file .env -f dev/docker-compose.yml --profile preview up -d frontend-preview`.

Si el preview no responde en 14173 y sus logs terminan en un error de resolve
de Rolldown/Vite, es el volumen de node_modules obsoleto — es un error de
**build**, no de módulo ausente. Arreglo:

```
docker compose --env-file .env -f dev/docker-compose.yml --profile preview rm -sf frontend-preview
docker volume rm nudge-dev_frontend_preview_node_modules
docker compose --env-file .env -f dev/docker-compose.yml --profile preview up -d --build frontend-preview
```

Recuerda que hay **dos** volúmenes de node_modules y limpiar uno no limpia el
otro.

Ejecuta spec por spec con `--timeout` para no colgarte en un fallo largo, y
monta los tests (`-v "$PWD/e2e/tests":/e2e/tests`) si has editado specs sin
reconstruir la imagen.

## Step 4 — Tres pasadas sin reintentos

La suite completa de `chromium-dev`, **3 veces seguidas, sin `--retries`**,
según `test-discipline`.

Ante un fallo intermitente:

1. Aísla el test y ejecútalo solo, 10 veces. Si pasa 10/10, es la flakiness
   conocida por latencia; anótalo con la evidencia y no toques el test.
2. Si falla también en aislamiento, **es un bug real de esta serie o del
   test** — diagnostica la causa raíz antes de editar nada. El precedente:
   `unshare.spec` se atribuyó durante tiempo a latencia acumulada y resultó
   ser un bug real del helper (borraba la base IndexedDB equivocada,
   `nudge-query-cache` en vez de `keyval-store`, así que el persister nunca se
   limpiaba y React Query rehidrataba el snapshot viejo).
3. Nunca `test.skip`, nunca aflojar un assert, nunca subir un timeout para
   pasar a verde.

## Step 5 — Repaso manual de la pantalla

Con la seed cargada, en `http://localhost:15173/inventory` y en un viewport de
390 px:

- El banner de alertas plegado, desplegable, con enlaces que llevan al detalle
  correcto.
- Buscar por nombre parcial, por número de lote y con tildes.
- Cada chip de filtro con su recuento correcto, y el aplanado de grupos.
- Un producto fijado arriba y también en su grupo.
- Plegar un grupo, ir a un detalle, volver: sigue plegado y en la misma
  posición de scroll.
- El botón −1 abre el `LotPickerModal` sin navegar al detalle.

## DoD — Definition of Done

1. Suite unitaria de frontend en verde con los cuatro gates PASS (recuerda: ramas a 93).
2. Suite de backend en verde con `fail_under = 95` PASS.
3. Cobertura de parche calculada en local y por encima del umbral de Codecov.
4. Suite e2e completa en verde en `chromium-dev` **y** en `chromium-preview`.
5. Tres pasadas consecutivas de `chromium-dev` sin `--retries`, con el resultado de cada una registrado.
6. Cualquier fallo intermitente está diagnosticado por escrito como flakiness conocida (con la prueba de 10/10 en aislamiento) o arreglado en su raíz. Ningún `test.skip` ni assert aflojado ni timeout subido introducido en la serie.
7. Repaso manual del paso 5 completado, con capturas.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Cobertura frontend | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage 2>&1 \| tail -20` | `coverage_front.txt` | Los 4 gates PASS |
| 2 | Cobertura backend | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test 2>&1 \| tail -20` | `coverage_back.txt` | "OK", `fail_under` PASS |
| 3 | Cobertura de parche | Cruce de `coverage-final.json` con `git diff -U0 main...HEAD` | `patch_coverage.txt` | Por encima del umbral |
| 4 | E2E dev | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:15173 nudge-e2e npx playwright test --project=chromium-dev 2>&1 \| tail -20` | `e2e_dev.txt` | 0 failed |
| 5 | E2E preview | Igual con `BASE_URL=http://localhost:14173 --project=chromium-preview` | `e2e_preview.txt` | 0 failed |
| 6 | Estabilidad ×3 | Repetir el comando 4 tres veces sin `--retries` | `e2e_x3.txt` | 3/3 en verde, o flakiness diagnosticada |
| 7 | Sin skips nuevos | `git diff main...HEAD -- e2e/ frontend/src \| rg "test.skip\|\.only\|timeout:" 2>&1` | `no_skips.txt` | Sin skips ni timeouts introducidos |
| 8 | Repaso manual | Capturas del paso 5 | `manual/*.png` | Los 6 puntos verificados |

## Files to create/modify

| File | Action |
|------|--------|
| — | Ninguno esperado. Si la regresión destapa un fallo, se arregla en su fichero y se documenta aquí |

## Execution evidence

**Date**: 2026-08-11

**Modified files** (the regression itself changes no product code):
- `frontend/src/pages/__tests__/InventoryPage.test.jsx` — +2 tests covering the two
  mechanisms T096 built and left untested: the ResizeObserver that publishes the sticky
  offset, and the route guard that keeps the reset-to-top scroll out of the saved position.
- `frontend/src/pages/__tests__/StockDetailPage.test.jsx` — +1 test for the generic error
  toast on an unexpected pin failure.
- `frontend/src/utils/__tests__/stockAlerts.test.js` — +5 tests for `worstSeverity`.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Frontend suite, four gates: 97.65 / 95.26 / 96.75 / 98.59 vs 95 / 93 / 95 / 95 | `evidence/T097/coverage_front.txt` | PASS |
| 2 | Backend suite 759 tests OK; coverage 98%, `--fail-under=95` exit 0; `ruff` clean | `evidence/T097/coverage_back.txt` | PASS |
| 3 | Patch coverage **284/284 lines (100%)**, 299/300 branches (99.67%) | `evidence/T097/patch_coverage.txt` | PASS |
| 4 | Full e2e on `chromium-dev`: 98/98 | `evidence/T097/e2e_x3.txt` | PASS |
| 5 | Full e2e on `chromium-preview`: 18/18 | `evidence/T097/e2e_preview.txt` | PASS |
| 6 | Three consecutive dev runs, `--retries=0`: 98/98 each, zero flaky | `evidence/T097/e2e_x3.txt` | PASS |
| 7 | No `test.skip`, `.only` or timeout bump introduced anywhere in the series | `evidence/T097/no_skips.txt` | PASS |
| 8 | Manual walkthrough, six points, no JS errors | `evidence/T097/manual/*.png` | PASS |

Unit suite: **1790 tests, 104 files**. Lint and format clean.

Manual walkthrough at 390 px, seed loaded — every point checked by reading the DOM, not by
eyeballing a screenshot:

| Check | Observed |
|-------|----------|
| Alert banner collapsed, expands, rows link to the right product | 3 rows → `/inventory/24012`, `24011`, `24010`; first row navigated to `/inventory/24012` |
| Search by partial name, batch number and with an accent | `hidro`, `HID-A`, `hidró` → 1 row each |
| Chip counts, and grouping off while filtering | `All 11 · Attention 3 · Diabetes 3 · Home 2 · Medicine cabinet 4 · Travel 1 · No category 1`; Attention → 3 rows, 0 group boxes |
| A pinned product in Destacados and in its group | pinned section 1 row; "Hidroferol" appears twice on the page |
| Collapse and scroll survive a detail visit | still collapsed; scrollY 350 → 350 |
| −1 opens the picker without navigating | URL stays `/inventory`, 1 dialog |

**Console and page errors during the walkthrough: none.**

### Design decisions

- **The `chromium-preview` volume needed no intervention.** The known failure mode is a
  Rolldown resolve error at *build* time from a stale `nudge-dev_frontend_preview_node_modules`.
  The service built cleanly (276 modules), and the served bundle was checked to contain
  `stock-search`, `pinned-section`, `inventory-alert-banner` and `group-severity-dot` before
  trusting the run — a 200 on 14173 alone would not have proved the bundle was current.
- **Patch coverage was 97.18% on the first measurement and the gaps were worth closing, not
  waiving.** Two of them were the ResizeObserver offset and the scroll route guard — the two
  mechanisms T096 spent the most effort getting right, both invisible to every existing test
  because jsdom has no ResizeObserver and MemoryRouter never touches `window.location`. The
  tests stub the first and drive the second through `history.pushState`. That is coverage
  bought for the mechanism, not for the number.
- **One branch is left uncovered and judged**: `useToggleStockPin.js:82`, the `prev ? … : prev`
  guard in the unpin cache update. It is needed — without it an absent cache entry would gain a
  bogus `{ is_pinned: false }` row — but React Query does not invoke the updater in a way that
  exercises both sides from a test. Left in place with the reason recorded rather than deleted
  to make a number go up.
- **Zero flaky runs across three consecutive full passes**, so nothing had to be diagnosed
  against the known accumulated-latency signature. The flakiness this series did hit was all
  in T095/T096 and was traced to real causes (unstable locators, an intermediate render), not
  papered over with retries.
