# T120 — Verificación final de la serie regulatoria

## Context

Plan: [docs/plans/regulatory-product-data.md](../plans/regulatory-product-data.md).

Con T109–T119 terminadas, la funcionalidad está completa:

- **Fase 1**: CN, catálogo, sección del producto y propuesta de nombre.
- **Fase 2**: el prospecto.
- **Fase 3**: detección de cambios, push diario, alertas en el inventario y
  enrutado del push.

Cada tarea ejecutó solo los tests que le correspondían. Esta tarea hace la
comprobación conjunta antes de `/push`:

- todas las suites;
- la E2E completa tres veces, en los dos proyectos;
- la CSP;
- las capturas;
- las reglas del plan que se pueden comprobar con grep;
- una prueba de extremo a extremo con CIMA real en dev.

Es la única de la serie que usa la red real a propósito.

Recordatorios de la memoria del proyecto:

- Para la suite completa (dev + preview) **no** pases `BASE_URL`.
- Antes de reiniciar el `frontend-preview` tras un build, reconstruye.
- Una edición de backend durante la E2E reinicia Django y tumba specs:
  comprueba `changed, reloading` en los logs.
- Las ejecuciones de cobertura de dos sesiones a la vez chocan en
  `/app/coverage`: usa un directorio propio.

**Dependencies**: T114, T116, T119.

## Objective

Al terminar hay evidencia de que:
- toda la serie está en verde en todas las capas, con los umbrales de
  cobertura;
- la E2E completa pasa tres veces seguidas sin reintentos;
- la CSP no tiene violaciones con la sección y el prospecto abiertos;
- las reglas del plan (frontera de CIMA, foto inicial, sin `updated_at` en
  segundo plano, presupuesto de consultas) se cumplen en el código;
- el flujo completo funciona contra la CIMA real: enlazar, consultar, mostrar,
  detectar un cambio y avisar.

## Step 1 — Suites y umbrales

1. Backend: suite completa con cobertura, ruff, y `makemigrations --check`.
2. Frontend: suite completa con cobertura (umbral de ramas 93), lint, formato,
   y paridad i18n de todas las claves.
3. Un build de producción del frontend sin avisos nuevos.

## Step 2 — Reglas del plan, comprobadas con grep

| Regla | Comprobación |
|-------|--------------|
| Frontera de CIMA en el backend | `grep -rnE "nregistro\|presentaciones\|detalleProblemaSuministro\|tipoProblemaSuministro\|psum\|comerc\|observ\|fini\|ffin" backend/apps --include=*.py \| grep -v "apps/regulatory/clients/aemps.py" \| grep -v "/tests.py"` vacío |
| Frontera de CIMA en el frontend | `grep -rnE "nregistro\|psum\|comerc\|tipoProblema\|observ" frontend/src --include=*.js --include=*.jsx` vacío |
| Nadie lee `raw` fuera del cliente | `grep -rnE "\.raw\[|\.raw\.get\(|\[\"raw\"\]\[" backend/apps --include=*.py \| grep -v "/tests.py"` vacío |
| Sin registro ni selección de clientes | `grep -rnE "get_client\|REGULATORY_PROVIDERS" backend/apps backend/nudge` vacío |
| Presupuesto de consultas | `grep -n "BUDGET_STOCK_LIST = 8" backend/apps/routines/tests.py` |
| HTML remoto acotado | `grep -rln "dangerouslySetInnerHTML" frontend/src --include=*.jsx \| grep -v __tests__` → solo `IconsSprite.jsx` y `LeafletAccordion.jsx` |

## Step 3 — E2E completa ×3 y CSP

- Pila con `--profile preview`, semilla recién aplicada y
  `REGULATORY_FETCH_ENABLED=false` en `backend` y `celery`.
- La suite completa tres veces seguidas, `--retries=0`, sin `BASE_URL`.
- `csp.spec.js` va incluida y recorre el prospecto (T116).
- Revisa los logs del backend en busca de reinicios.

## Step 4 — Capturas

Ejecuta `make screenshots`. Compara las capturas con las de `main`. Si alguna
cambia, explica por qué en la evidencia. Si el cambio es legítimo, actualízala
siguiendo la memoria del proyecto.

## Step 5 — Prueba de extremo a extremo con CIMA real (dev)

Con `REGULATORY_FETCH_ENABLED=true` y la semilla aplicada:

1. **Crear y consultar.** Como user1, crea un stock nuevo escribiendo el CN de
   un medicamento real comercializado que **no** esté en la semilla.
   - La página pasa por «Consultando la AEMPS…» y muestra los datos reales.
   - Aparece la propuesta de nombre; acéptala.
2. **Prospecto.** Abre el prospecto de ese stock y una sección.
3. **Detectar un cambio.** Simula un cambio sin esperar a CIMA:
   - en el shell, modifica el estado guardado de su presentación, por ejemplo
     crea un problema de suministro activo falso (`SupplyProblem`) y fija
     `supply_severity`;
   - ejecuta `sync_regulatory_data` a mano (`.apply()` en el shell).

   La sincronización compara con CIMA, donde el problema no existe, y genera
   un `supply_resolved` con su entrega para user1.
4. **Push.** Pon el `daily_notification_time` de user1 dos minutos más tarde,
   con una suscripción push activa. Llega «Novedades de tu medicamento» y, al
   pulsarla, se abre el producto.
5. Restaura la semilla.

Guarda capturas y la salida del shell en la evidencia.

## Step 6 — Revisión visual

En dev, a 375 px y 1280 px, recorre:
- la sección de «Fast-acting insulin», «Hidroferol drops» e «Ibuprofen
  600mg»;
- el prospecto;
- el banner del inventario.

Comprueba en el modo claro de la app que el contraste de los tonos `warning` y
`danger` es legible y que ningún texto desborda.

## DoD — Definition of Done

1. Suite backend en verde, cobertura ≥ 95 %, ruff limpio y migraciones sin
   cambios pendientes.
2. Suite frontend en verde con los umbrales, lint y formato limpios, i18n con
   paridad completa, y build sin avisos nuevos.
3. Las seis comprobaciones del Step 2 pasan.
4. E2E completa (los dos proyectos) en verde tres veces seguidas,
   `--retries=0`, sin reinicios del backend durante las ejecuciones.
5. Capturas revisadas, con cada cambio explicado.
6. Los cinco pasos del Step 5 completados contra la CIMA real, con evidencia.
7. Revisión visual sin defectos, o con los defectos corregidos y vueltos a
   verificar.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Backend | `docker compose --env-file .env -f dev/docker-compose.yml exec backend sh -c "coverage run manage.py test && coverage report && ruff check . && ruff format --check . && python manage.py makemigrations --check --dry-run" 2>&1 \| tail -30` | `evidence/T120/backend.txt` | 0 failed, TOTAL ≥ 95 %, exit 0 |
| 2 | Frontend | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend sh -c "npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t120 && npm run lint && npm run format:check && npm run build" 2>&1 \| tail -40` | `evidence/T120/frontend.txt` | umbrales superados, exit 0 |
| 3 | Paridad i18n | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend node -e "const l=['en','es','gl'].map(x=>new Set(Object.keys(require('./src/i18n/'+x+'.json'))));console.log(l.map(s=>s.size), l.every(s=>[...l[0]].every(k=>s.has(k))))"` | `evidence/T120/i18n.txt` | tamaños iguales, `true` |
| 4 | Reglas del plan | Los seis comandos del Step 2 | `evidence/T120/plan_rules.txt` | cada uno con su resultado esperado |
| 5 | E2E ×3 | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --retries=0 2>&1` (×3) | `evidence/T120/e2e_run{1,2,3}.txt` | 0 failed en las tres |
| 6 | Sin reinicios del backend | `docker compose --env-file .env -f dev/docker-compose.yml logs backend --since 45m 2>&1 \| grep -c "changed, reloading"` | `evidence/T120/backend_reloads.txt` | 0 |
| 7 | Capturas | `make screenshots` y un diff con las de `main` | `evidence/T120/screenshots.md` | cada cambio explicado |
| 8 | Extremo a extremo con CIMA real | Procedimiento del Step 5 | `evidence/T120/live_e2e.md`, `evidence/T120/visual/live_*.png` | los cinco pasos completados |
| 9 | Revisión visual | Navegador, dev, a 375 px y 1280 px | `evidence/T120/visual/*.png` | sin defectos pendientes |

## Files to create/modify

| File | Action |
|------|--------|
| `docs/tasks/evidence/T120/*` | CREATE (evidencia) |
| `docs/screenshots/*` | MODIFY (solo si cambian legítimamente) |
| Cualquier fichero de la serie | MODIFY (solo para corregir un defecto encontrado aquí, con su test) |

## Execution evidence

**Date**: 2026-11-11
**Branch**: `feat/regulatory-product-data` — PR #101 (phase 1, pushed) + T115–T119 (uncommitted)
**Modified files**: `docs/screenshots/inventory.png` (regenerated, see screenshots.md). No code change was needed.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Backend: suite + coverage + ruff + migrations | `docs/tasks/evidence/T120/backend.txt` | PASS — 1111 tests OK, TOTAL 99 %, ruff clean, no pending migrations, exit 0 |
| 2 | Frontend: suite + thresholds + lint + format + build | `docs/tasks/evidence/T120/frontend.txt`, `build_warnings.txt` | PASS — 112 files / 2101 tests, 98.89 / 97.33 (branches, threshold 93) / 98.66 / 99.57; lint and Prettier clean; build OK. Its two warnings (chunk > 500 kB, `inlineDynamicImports` deprecation) also come out of a build of `main` with the same `node_modules` — none new; main chunk +24.85 kB (+6.17 kB gzip) for the three phases |
| 3 | i18n parity | `docs/tasks/evidence/T120/i18n.txt` | PASS — 589 / 589 / 589, `true` |
| 4 | Plan rules (six greps) | `docs/tasks/evidence/T120/plan_rules.txt` | PASS — rules 3–6 as expected. The literal patterns of rules 1–2 match substrings of ordinary words ("inde**fini**tely", "**comerc**ializa" in the push texts, "**observ**er"/"**observ**ation") and a test fixture URL; the same greps with whole words (`-w`, tests excluded) are empty |
| 5 | Full E2E ×3, both projects, `--retries=0`, no `BASE_URL` | `docs/tasks/evidence/T120/e2e_run{1,2,3}.txt` | PASS — 136 passed in each (114 dev + 22 preview), the CSP leaflet walk included; fetching off in `backend` and `celery` through a compose override (`fetch-off.override.yml`, `.env` untouched), preview rebuilt |
| 6 | No backend reload during the runs | `docs/tasks/evidence/T120/backend_reloads.txt` | PASS — 0 before, 0 after |
| 7 | Screenshots | `docs/tasks/evidence/T120/screenshots.md` | PASS — pixel diff vs `HEAD`: only `inventory.png` really changed ("Attention 4", "4 products need attention": the insulin's supply problem, T119) and is kept; nine date/time-only diffs restored |
| 8 | End to end against the real CIMA | `docs/tasks/evidence/T120/live_e2e.md`, `visual/live_*.png` | PASS — create with a real CN not in the seed (Paracetamol Cinfa 1 g, CN 662025) → "Consulting…" → real data → name accepted → leaflet (7 sections) → faked problem + sync → one `supply_resolved` with its delivery → digest pushed at the daily time → its click opens the product → seed restored |
| 9 | Visual review, 375 + 1280 px, light theme | `docs/tasks/evidence/T120/visual/{375,1280}-*.png`, `review_report.json` | PASS — inventory banner, the insulin / Hidroferol / Ibuprofen sections, the leaflet: no element right of the viewport, page width = viewport in all 10 views; text legible |

### Observations (no defect of this series; for the user to decide)

- **Notification click on the first page load.** `sw.js` never calls `clients.claim()`, so the page that first installs the worker is not controlled until a reload, and `WindowClient.navigate()` rejects for it — the click does nothing, with no `openWindow` fallback. Same handler on `main`, routine notifications included; any later visit (or the app closed) works. A fix would be a `.catch(() => clients.openWindow(url))` or claiming clients on activation.
- **Tone contrast.** `--c-danger` #ef4444 is 3.76:1 and `--c-warning` #ca8a04 2.94:1 on white — below WCAG AA (4.5:1) for small text, though legible in the screenshots. App-wide tokens since #31, already used by the banner's stock/expiry labels before this series; changing them is a palette decision for the whole app.
- **Ibuprofen in the seed has no leaflet** (by design, T115): its section shows "The leaflet is not available yet. Retry" until refreshed.

## Code Review — APPROVED

**Date**: 2026-11-11

Run on `feat/regulatory-leaflet-and-alerts` (`5e313f1`, PR #102, CI green: backend, frontend, E2E, codecov/patch).

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | Backend suite, coverage, ruff, migrations | `tasks/evidence/T115/qa/backend_full.txt`, `T117/qa/lint_migrations.txt` (same commit, this QA session) | PASS — 1111 OK, 99 %, clean |
| 2 | Frontend suite, thresholds, lint, format, i18n | `tasks/evidence/T116/qa/frontend_full.txt`, `lint_format.txt`, `i18n.txt` | PASS — 2101 tests, thresholds met, 589 keys ×3 |
| 3 | Plan rules + screenshots | `tasks/evidence/T120/qa/plan_rules_and_screenshots.txt` | PASS — the six rules hold (word-boundary greps empty, budget 8, remote HTML only in `LeafletAccordion`/`IconsSprite`); only `inventory.png` differs from `main` |
| 4 | Full E2E ×3, both projects, `--retries=0` | `tasks/evidence/T120/qa/e2e_run{1,2,3}.txt`, `backend_reloads.txt` | PASS — 136/136 each, 0 backend reloads (fetching off, `fetch_flag.txt`) |
| 5 | End to end against the real CIMA (steps 1–3) | `tasks/evidence/T120/qa/live_steps_1_2.txt`, `live_step3_sync.txt`, `visual/live_*.png` | PASS — Paracetamol Cinfa (CN 662025): "Consulting…" → real data in 3.5 s → name accepted → leaflet 7 sections, 0 `style=` → faked problem + sync → one `supply_resolved` with its delivery; seed restored. Steps 4 (digest push) and the notification click were re-verified on the same commit in T118's and T119's QA |

**First E2E attempt, discarded with cause** (`tasks/evidence/T120/qa/first_attempt/`): runs 2 and 3 failed `offline-read` on chromium-preview (offline banner never shown). Root cause: T119's QA ran `npm run build` in the dev `frontend` container, which shares `frontend/dist` with `frontend-preview` and lacks `VITE_E2E_MODE`, so preview served a bundle without the E2E reachability hooks. Test infrastructure, not the app: after `restart frontend-preview` (bundle rebuilt with the flag, `__NUDGE_REACHABILITY_SET__` present) all three runs passed. Recorded in the project memory.

### Observations (outside this series — candidates for their own `/fix`)

1. **Embedded Celery beat can crash and stay down** (found in T118's QA): `sqlite3.OperationalError: locking protocol` on `/tmp/celerybeat-schedule`; every scheduled job stops until a restart. Production uses the same `worker -B`.
2. **Notification click in the page load that installed the service worker does nothing** (no `clients.claim()`, no `openWindow` fallback) — as on `main`.
3. **`--c-danger` / `--c-warning` below WCAG AA** for small text (3.76:1, 2.94:1) — app-wide tokens.
4. `fetch_leaflet` worst case can exceed its 100 s soft limit on a very slow CIMA (T115 QA); a concurrent-sibling race can duplicate a notice event in the detail list (T117 QA).
