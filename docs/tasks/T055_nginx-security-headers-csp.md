# T055 — Cabeceras de seguridad y CSP en nginx para la SPA

## Context

Hallazgo S2 de `docs/plans/technical-review.md`: `frontend/nginx.conf` no emite
ninguna cabecera de seguridad. Django protege sus propias respuestas (`/api/`,
`/admin/`) pero el HTML de la SPA — donde un XSS haría el daño real, ver S1 —
se sirve desnudo. Plan: `docs/plans/technical-review-remediation.md`, oleada A.

**Dependencies**: None.

## Objective

Toda respuesta servida por el nginx de producción lleva CSP,
`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options` y
`Permissions-Policy`, y la app completa (SW, escáner WASM, push) sigue
funcionando bajo esa CSP, verificado con la suite E2E contra la imagen de
producción.

## Step 1 — Auditar qué necesita la CSP realmente

Antes de escribir la política, inspeccionar el build de producción:

```bash
docker run --rm -v "$PWD/frontend":/app -w /app node:24-alpine sh -c 'npm ci && npm run build'
grep -rn '<script' frontend/dist/index.html
grep -rn 'style=' frontend/dist/index.html | head
```

Puntos a comprobar:
- ¿`index.html` contiene `<script>` inline (vite-plugin-pwa a veces inyecta el
  registro del SW inline)? Si lo hay, anotar su contenido: la política usará
  un hash `'sha256-…'` para ese script concreto — **nunca** `unsafe-inline`.
- El escáner carga un `.wasm` same-origin → la CSP necesita
  `script-src` con `'wasm-unsafe-eval'` SOLO si el decoder usa
  instanciación que lo requiera; probarlo en el paso 4 antes de añadirlo.
- Las notificaciones push muestran iconos precacheados same-origin → cubierto
  por `img-src 'self'`.

## Step 2 — Definir las cabeceras en un include compartido

Crear `frontend/nginx-security-headers.conf` con las cabeceras (el include
evita el pitfall de nginx: `add_header` del bloque padre se descarta si el
hijo declara cualquier otro, como ya hace el bloque de assets con
`Cache-Control`):

```nginx
add_header Content-Security-Policy "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'" always;
add_header X-Content-Type-Options "nosniff" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header X-Frame-Options "DENY" always;
add_header Permissions-Policy "camera=(self), microphone=(), geolocation=()" always;
```

(La política exacta se ajusta con lo aprendido en el paso 1: hashes de script
si los hay, `wasm-unsafe-eval` solo si el paso 4 lo demuestra necesario.
`camera=(self)` es imprescindible: el escáner de códigos la usa.)

En `frontend/nginx.conf`, añadir `include /etc/nginx/security-headers.conf;`
en el bloque `server` **y repetirlo** en el `location` de assets que ya
declara `add_header Cache-Control` (por la no-herencia citada). Actualizar
`frontend/Dockerfile` para copiar el include:

```dockerfile
COPY nginx-security-headers.conf /etc/nginx/security-headers.conf
```

Nota: `/api/` y `/admin/` son proxy a Django, que ya emite las suyas; no
duplicar cabeceras ahí (dos `X-Frame-Options` contradictorias es peor que una).

## Step 3 — Levantar la imagen de producción en local

```bash
docker build -t nudge-frontend-test -f frontend/Dockerfile frontend/
```

Levantar el compose de producción o un contenedor suelto conectado a la red
del compose de dev, mapeado a un puerto libre (p. ej. 18080), con
`NGINX_LOG_LEVEL=warn`. Verificar cabeceras:

```bash
curl -sI http://localhost:18080/ | grep -iE 'content-security|x-content-type|referrer|x-frame|permissions'
```

## Step 4 — Verificación funcional bajo CSP

1. Abrir la app servida por nginx en Chrome con DevTools → Console: **cero**
   errores `Refused to … because it violates the following Content Security
   Policy`.
2. Verificar manualmente: login, dashboard, abrir el escáner (fuerza la carga
   del `.wasm`), activar notificaciones push de prueba, poner el navegador
   offline y recargar (el SW debe servir la app).
3. Correr la suite E2E `chromium-preview` apuntando al contenedor nginx (o en
   su defecto contra `frontend-preview`, y la verificación nginx queda en el
   paso manual + curl):

```bash
docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:14173 nudge-e2e npx playwright test --project=chromium-preview
```

Si algo rompe, ajustar la política (paso 1/2), **no** relajarla a
`unsafe-inline`/`unsafe-eval` globales.

## DoD — Definition of Done

1. `curl -sI` a la raíz del nginx de producción muestra las 5 cabeceras.
2. La CSP no contiene `unsafe-inline` ni `unsafe-eval` (se admite
   `wasm-unsafe-eval` solo si el paso 4 demostró que el decoder lo exige, con
   nota en el commit).
3. Consola del navegador sin violaciones CSP tras recorrer login, dashboard,
   escáner y push de prueba.
4. Suite E2E `chromium-preview` en verde (18 specs).
5. `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run` sigue en verde (sin cambios de app, sanity check).

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Cabeceras servidas | `curl -sI http://localhost:18080/ 2>&1` | `headers.txt` | Las 5 cabeceras presentes; CSP sin `unsafe-inline` |
| 2 | E2E preview | `docker run --rm --network host … nudge-e2e npx playwright test --project=chromium-preview 2>&1 \| tail -20` | `e2e_preview.txt` | "18 passed", 0 failed |
| 3 | Sin violaciones CSP | Captura o volcado de consola tras el recorrido manual del paso 4 | `csp_console.txt` | Ninguna línea "Refused to" |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/nginx-security-headers.conf` | CREATE |
| `frontend/nginx.conf` | MODIFY |
| `frontend/Dockerfile` | MODIFY |

## Execution evidence

**Date**: 2026-11-08
**Modified files**:
- `frontend/nginx-security-headers.conf` (new): CSP, `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options` and `Permissions-Policy`, all `always`.
- `frontend/nginx.conf`: `include /etc/nginx/security-headers.conf;` in `location /` and in the assets location (which declares its own `Cache-Control`).
- `frontend/Dockerfile`: copies the include to `/etc/nginx/security-headers.conf`.
- `frontend/src/assets/icons.svg`: dropped `style="display:none"` from the root `<svg>`. The sprite is injected with `innerHTML`, so that attribute was an inline style the CSP blocks. The wrapper `<div>` in `IconsSprite` already hides it, through a React style prop (CSSOM, not governed by CSP).

Final policy: `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Build audit: no inline `<script>` in `dist/index.html` (`registerSW.js` is external); the decoder `.wasm` is same-origin | `audit_dist.txt` | PASS |
| 2 | The 5 headers from the production image (`frontend/Dockerfile`, run read-only as in `docker-compose.yml`) on `/`, an SPA route, `sw.js`, the manifest, JS, `.wasm` (`application/wasm`), the favicon and a 404. `/api/` and `/admin/` carry only Django's headers | `headers.txt` | PASS: 8/8 SPA responses with CSP; proxied paths without it, no duplicate headers |
| 3 | CSP has no `unsafe-inline` / `unsafe-eval` | `headers.txt` (last line: 0) | PASS |
| 4 | `wasm-unsafe-eval` proven necessary | `csp_without_wasm_unsafe_eval.txt` | PASS: without it, 3 `script-src` / `wasm-eval` violations and a `CompileError`, and the decoder never initialises |
| 5 | No CSP violations across login, dashboard, inventory, stock detail + scanner (fake camera, the decoder `.wasm` compiled in the page: 17 exports), history, settings + enable push + send test, a push delivered to the SW over CDP, and an offline reload served by the SW | `csp_console.txt` (script: `csp-walk.mjs`) | PASS: 0 `securitypolicyviolation` events, 0 CSP console messages |
| 6 | Full E2E suite (124, including the 18 `chromium-preview` tests) against nginx with the final policy, `--retries=0`, ×3 | `e2e_nginx_run1-3.txt`, `e2e_summary.txt` | PASS: 124/124 ×3 |
| 7 | Frontend unit suite | `vitest.txt` | PASS: 1898/1898 |

### Design decisions

- **Include per location, not per server:** the task put it in `server`. But `/api/`, `/admin/` and `/django-static/` declare no `add_header`, so they would inherit it and Django responses would get a second, contradictory `X-Frame-Options`/`Referrer-Policy`, and the admin would get the SPA's CSP. Per location, only what nginx serves itself gets the headers.
- **`img-src data:`:** the walk found it was needed. The `<select>` chevron is an SVG data URI in `forms.module.css`, and Vite inlines small assets as `data:` too. An image cannot run script.
- **E2E target:** the production image has no `VITE_E2E_MODE`, and the offline specs need its hooks. So the suite ran against `nginx:alpine` with the repo's `nginx.conf` and the include bind-mounted, serving the `frontend-preview` bundle (a production build with E2E mode). The real image was used for the headers check.
- **Port 5173 for that nginx:** on ad-hoc ports (18081) the 3 admin specs failed with `403 Origin checking failed`, because Django only trusts the dev origins. The same failure happens with the headers removed (`admin_without_headers.txt`), so it is unrelated to the CSP. 5173 is in the dev `CSRF_TRUSTED_ORIGINS` (8000 is taken by another project on this host).

### Extension: keeping the CSP from regressing (agreed with the user, same day)

The walk surfaced two gaps, both closed in this task:

1. **CI could not see the CSP.** E2E ran against `vite preview`, which sent no CSP.
   - `frontend/vite.config.js` now reads the `add_header` lines of `nginx-security-headers.conf` (single source) and sets them as `preview.headers`. It throws if the include has no CSP. The dev server is untouched, because HMR needs inline scripts.
   - New `e2e/tests/csp.spec.js`, preview project only (`playwright.config.js` `testMatch`/`testIgnore`). An auto fixture collects `securitypolicyviolation` events and CSP console errors. Three tests: the preview really serves the CSP (so the others cannot pass vacuously), the main screens have no violations, and the decoder compiles under the policy.
   - Proven to bite (`csp_spec_detects_regressions.txt`): with `data:` and `'wasm-unsafe-eval'` removed, the screens test fails on the chevron and the scanner test fails on `wasm-eval`. After restoring the include (`cmp` identical), all 3 pass ×3 (`csp_spec_run1-3.txt`).
2. **The scanner failed silently when its decoder could not load.** `BarcodeScannerModal` called `prepareZXingModule()` lazily, so a blocked or corrupt `.wasm` failed on every frame inside the swallowed per-frame `catch`. The viewfinder streamed and never read anything.
   - It now awaits `prepareZXingModule({ …, fireImmediately: true })` inside the existing `try`, so the `decoder` error panel shows.
   - New unit test (rejected compile → error panel, `fireImmediately` set, no frame read). It fails before the fix and passes after (`scanner_before_fix.txt`, `scanner_after_fix.txt`); the changed lines are covered.
   - `e2e/screenshots.js`: corrected the scanner-scene comment. Holding the `.wasm` still keeps the viewfinder; an abort would now show the error panel.

Docs: `.claude/skills/dev-workflow/SKILL.md` (projects, the preview CSP, restarting after editing the include) and the header comment of `playwright.config.js`.

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 8 | The preview mirrors the nginx headers; `/api/` keeps Django's; the dev server sends none | checked with curl in the session (preview `/`, `/inventory`, `/sw.js`, `/api/health/`; dev `/` has 0 CSP headers) | PASS |
| 9 | `csp.spec.js` green ×3 and fails on a weakened policy | `csp_spec_run1-3.txt`, `csp_spec_detects_regressions.txt` | PASS |
| 10 | Scanner fix: test red before, green after; changed lines covered | `scanner_before_fix.txt`, `scanner_after_fix.txt` | PASS |
| 11 | Full E2E suite with everything (127 tests = 124 + 3 CSP), `--retries=0`, ×3 | `e2e_final_run1-3.txt`, `e2e_final_summary.txt` | PASS: 127/127 ×3 |
| 12 | Frontend unit suite, ESLint (`src/` + `vite.config.js`), Prettier | `frontend_checks.txt` | PASS: 1899/1899, clean |
| 13 | The production image still builds (`vite.config.js` reads the include at build time) and ships the include | `prod_image_build.txt` | PASS |

## Code Review — RETURNED

**Date**: 2026-11-08

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | Backend lint | `tasks/evidence/T055/qa/ruff_check.txt` | PASS |
| 2 | Backend format | `tasks/evidence/T055/qa/ruff_format.txt` | PASS |
| 3 | Frontend lint (`src/` + `vite.config.js`) | `tasks/evidence/T055/qa/eslint.txt` | PASS |
| 4 | Frontend format | `tasks/evidence/T055/qa/prettier.txt` | PASS |
| 5 | Targeted unit tests (BarcodeScannerModal, Icon, IconsSprite) | `tasks/evidence/T055/qa/unit_scanner_icons.txt` | PASS: 44/44 |
| 6 | Coverage of modified frontend files (full suite) | `tasks/evidence/T055/qa/coverage_frontend.txt` | **FAIL**: `BarcodeScannerModal.jsx` has 5 zero-hit lines (116, 179, 286, 355, 473) and 12 uncovered branches; `IconsSprite.jsx` is at 100 % |
| 7–13 | Full suites, E2E, functional DoD, scope, code review | — | Not run: coverage failed (phase 3.2b stops QA) |

### Blockers

- **B1 (introduced by this task):** `BarcodeScannerModal.jsx:383-395`.
  - The scanner now awaits `prepareZXingModule({ fireImmediately: true })`, which can take a while on a slow device or connection. Closing the modal during that wait is therefore a real path, and nothing tests it.
  - Untested: the `if (cancelled) return` after the `try` (395, true branch) and the `if (!cancelled)` guard on the error (392, cancelled branch).
  - Expected: two tests, both closing the modal while the compile is pending. In one the compile then resolves: no frame is read and the camera is released. In the other it rejects: no error state is set after unmount, and no act() warning.
- **B2 (rule: modified files have no uncovered lines):** the rest of `BarcodeScannerModal.jsx`.
  - Lines 116, 179, 286, 355 and 473.
  - Branches at 60, 84, 296, 313, 357, 375, 401, 438, 453 and 467: cancellation guards around other awaits, and defensive `.catch(() => [])` / null checks.
  - They predate this task, but the file is modified. Each one gets a test, or the code is simplified where the guard is unreachable.

### Required action

Run `/dev-3-run T055` to fix B1 and B2, then re-run QA.

## Execution evidence — re-run for QA blockers B1, B2

**Date**: 2026-11-08
**Modified files**:
- `frontend/src/components/BarcodeScannerModal.jsx`:
  - `error` is now an effect dependency, and the effect returns early on an error or an accepted read. Setting an error therefore re-runs the effect, and the cleanup releases the lens. Before this, a decoder failure left the camera open (light on) behind the error panel.
  - Because the video is always mounted whenever the effect gets past that guard, three guards were unreachable and are removed: the `if (video)` before attaching the stream, the `if (videoEl)` in cleanup, and the null-element reads in `scan`.
  - `scan` is restructured: a single cancel check after the only await (the frame decode), so nothing fires after close; there is no `decodedRef` check inside the loop any more.
  - Removed two redundant pieces:
    - the dead `.catch` on `cameraQueue`, which never rejects;
    - the `if (cancelled) return` after the first lens listing, because `acquireCamera` already drops a cancelled request before touching hardware (a mutation proved no behaviour depends on it).
  - Moved the misplaced `enableContinuousFocus` docstring next to its function.
- `frontend/src/components/__tests__/BarcodeScannerModal.test.jsx`: 15 new tests.
  - New `describe` "torn down mid-start": one test per await the effect can be closed at. These are lens listing, retry pause, queued request, re-listing, decoder compile (resolve → no frame read, camera released; a stale reject → no error masking the next run) and frame decode.
  - Plus: camera released on a decoder error, no reopen after an accepted read, enumerateDevices rejecting, both constraint forms rejected, a lens whose capabilities throw, the torch rejecting, the torch pressed while the next lens opens, and autoplay refused.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 14 | `BarcodeScannerModal.jsx` coverage: statements, branches, functions and lines | `coverage_scanner_b1_b2.txt` | PASS: 100 / 100 / 100 / 100, no uncovered lines |
| 15 | Scanner tests ×3, no retries | `scanner_b1_b2_runs.txt` | PASS: 51/51 ×3 |
| 16 | Each guard is load-bearing (mutation: remove it → a named test fails) | `scanner_mutations.txt` | PASS: 8 of 9 killed; the 9th (post-listing check) proved redundant and was removed |
| 17 | Full frontend suite with coverage thresholds, ESLint (`src/` + `vite.config.js`), Prettier | `frontend_checks_b1_b2.txt` | PASS: 1914/1914, clean |
| 18 | Full E2E (dev + preview, incl. CSP specs), `--retries=0`, ×3 | `e2e_b1_b2_run1-3.txt`, `e2e_b1_b2_summary.txt` | PASS: 127/127 ×3 |

## Code Review — APPROVED

**Date**: 2026-11-08 (second QA pass, after the B1/B2 re-run)

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | Backend lint | `tasks/evidence/T055/qa/ruff_check.txt` | PASS: all checks passed |
| 2 | Backend format | `tasks/evidence/T055/qa/ruff_format.txt` | PASS: 89 files already formatted |
| 3 | Frontend lint (`src/` + `vite.config.js`) | `tasks/evidence/T055/qa/eslint.txt` | PASS: exit 0 |
| 4 | Frontend format | `tasks/evidence/T055/qa/prettier.txt` | PASS |
| 5 | Targeted unit tests (BarcodeScannerModal, Icon, IconsSprite) | `tasks/evidence/T055/qa/unit_scanner_icons.txt` | PASS: 59/59 |
| 6 | Coverage of modified files (lcov scanned for any zero-hit line, branch or function) | `tasks/evidence/T055/qa/coverage_frontend.txt` | PASS: `BarcodeScannerModal.jsx` and `IconsSprite.jsx` at 100/100/100/100, the lcov scan finds nothing uncovered |
| 7 | Backend coverage | — | N/A: no backend file modified |
| 8 | Backend full suite | `tasks/evidence/T055/qa/backend_full.txt` | PASS: 764 tests, OK |
| 9 | Frontend full suite with coverage thresholds | `tasks/evidence/T055/qa/frontend_full.txt` | PASS: 1914/1914 in 106 files, thresholds met |
| 10 | E2E, both projects, `--retries=0`, image rebuilt from the working tree, preview rebuilt after the last source edit | `tasks/evidence/T055/qa/e2e.txt` | PASS: 127/127 (21 preview = the 18 required by DoD 4 + 3 CSP) |
| 11a | DoD 1: the 5 headers from the production image built from the working tree, run read-only as in `docker-compose.yml` | `tasks/evidence/T055/qa/dod_headers.txt`, `dod_prod_image_build.txt` | PASS. All 5 headers on `/`, an SPA route, `sw.js`, the manifest, JS, `.wasm` (`application/wasm`) and 404s. `/api/` and `/admin/` carry only Django's headers, with no duplicates. The include is present in the image |
| 11b | DoD 2: no `unsafe-inline` / `unsafe-eval`; `wasm-unsafe-eval` proven necessary | `tasks/evidence/T055/qa/dod_csp_policy.txt` | PASS: 0 / 0. Without it the decoder fails with `blocked: wasm-eval` (CompileError) |
| 11c | DoD 3: no CSP violations walking login, dashboard, scanner, push (enable + test + delivery) and an offline reload, against the production image | `tasks/evidence/T055/qa/dod_csp_console.txt` | PASS: 0 `securitypolicyviolation` events, 0 CSP console messages; the decoder compiles in the page (17 exports) |
| 11d | DoD 5: vitest green | row 9 | PASS |
| 12 | Scope | — | PASS: the objective is met and every listed file was modified. The extensions agreed with the user (CSP mirror on the preview + `csp.spec.js`, and scanner decoder failure) are in, with their evidence |
| 13 | Code review | — | PASS: no blockers |

### Observations

- **B1/B2 fix verified independently:**
  - The scanner's guards are now each covered.
  - The re-run's mutation run (`../scanner_mutations.txt`) shows each one is load-bearing; the single redundant guard was removed rather than tested.
  - The side fix (`error` as an effect dependency) closes a real leak, where the camera stayed lit behind the decoder error panel. Its test fails without the fix.
- **Non-blocking, outside this task's scope:**
  - `manifest.webmanifest` is served as `application/octet-stream`: nginx's `mime.types` lacks the extension, and browsers accept it.
  - `.wasm` falls through to `location /`, so it carries the headers but no long-lived `Cache-Control`. It could join the assets regex in a later perf pass.
- **Test robustness:** `cameraQueue` is module-level. A test that leaves a camera request pending (e.g. a `deferred()` never settled after an assertion fails) wedges the queue for every later test in the file. Under the torch-guard mutation, one failure cascaded into 7. The current tests always settle their deferreds on the passing path; keep it that way in new ones.
