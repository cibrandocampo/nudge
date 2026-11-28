# T108 — Verificación final: suites, E2E, capturas, emulación Android y revisión visual

## Context

Plan: [docs/plans/mobile-routines-visual-polish.md](../plans/mobile-routines-visual-polish.md), paso 5 del orden de implementación.

T104–T107 cambian la forma de cuatro zonas que recorren muchos tests y
scripts: la cabecera (cerrar sesión), la barra inferior, la tarjeta de rutina
y la fila del inventario. Cada tarea pasa sus propios E2E, pero solo juntas
se ve el resultado completo, y hay piezas que no están en `e2e/tests/`:

- `e2e/screenshots.js` (`make screenshots`) localiza tarjetas, la barra y la
  cabecera, y genera `docs/screenshots/*.png` (MEMORY: está fuera de `tests/`,
  hay que comprobarlo a mano tras cambios de forma).
- El script de emulación Android
  (`docs/tasks/evidence/fix-auth-and-sync/android.mjs`): Pixel 7 con toques CDP
  reales, contra la IP de la LAN en HTTP, que es como entra el móvil del
  usuario. Afirma textos y formas de la tarjeta que T106/T107 cambian.
- La lista de comprobación en dispositivo real
  (`docs/tasks/evidence/T103/device_checklist.md`).

Recordatorios de MEMORY: no lanzar E2E mientras otra sesión o el usuario estén
probando a mano (cada E2E reinicia la base de datos); dar a la cobertura su
propio directorio si otra sesión usa el contenedor.

**Dependencies**: T104, T105, T107 (y T106 a través de T107).

## Objective

Al terminar, toda la serie está verificada junta: suites completas y E2E
verdes tres veces sin reintentos, capturas de la documentación regeneradas y
revisadas, el script Android pasando entero con las formas nuevas, y la
lista para dispositivo real actualizada.

## Step 1 — Imagen E2E y suites completas

1. `docker build -f e2e/Dockerfile -t nudge-e2e ./e2e` (la imagen copia
   `tests/`; con la imagen recién construida no hace falta montar).
2. Backend: `ruff check`, `ruff format --check`, `python manage.py test`
   (la serie no toca el backend; la suite confirma que nada se rompió).
3. Frontend: lint, formato, `npm run test:coverage` con gates.
4. E2E completo, los dos proyectos (`chromium-dev` y `chromium-preview`),
   `--retries=0`, **3 ejecuciones seguidas**.

Cualquier fallo: diagnosticar la capa (test / app / infra) según
`test-discipline` antes de tocar nada; si la causa está en una tarea anterior,
arreglarla y anotarlo en esta.

## Step 2 — Capturas de la documentación

1. `grep -n "Sign out\|log-out\|badge-alert\|nav-history\|shared-badge\|btnIcon" e2e/screenshots.js`
   y adaptar lo que dependa de las formas antiguas.
2. `make seed` y `make screenshots`.
3. Abrir **cada** `docs/screenshots/*.png` modificado y comprobar que muestra
   las formas nuevas (barra con la pestaña activa rotulada, tarjetas sin cajas,
   franja gris, «Sin stock · …» en rojo, sin botón de cerrar sesión en la
   cabecera). Una captura rota o vacía es un fallo.

## Step 3 — Emulación Android

Copiar `docs/tasks/evidence/fix-auth-and-sync/android.mjs` a
`docs/tasks/evidence/T108/android.mjs` y actualizarlo:

- Los textos o selectores que hayan cambiado en T106/T107.
- Casos nuevos:
  - franja gris en reposo y verde durante el arrastre (color de la capa);
  - tarjeta sin stock: línea «Sen stock · …» en rojo y franja gris en reposo;
  - escala 0.98 durante un toque mantenido y 1 durante el arrastre;
  - indicador de compartida sin caja tras el nombre;
  - barra inferior: la pestaña activa con texto, mismo alto en las cuatro rutas;
  - cerrar sesión desde Ajustes lleva a `/login`.

Ejecutarlo 3 veces, cada una con `make seed` justo antes, por la IP de la LAN
(`hostname -I`), en gallego (`locale: 'gl-ES'`). Todos los casos en PASS y sin
errores de página ni de consola (salvo `ERR_INTERNET_DISCONNECTED` del paso
offline, que es del navegador).

## Step 4 — Revisión visual

En el navegador (dev), a 375 px táctil emulado y en escritorio: dashboard,
detalle de una rutina sin stock, inventario con un producto compartido y
Ajustes hasta el final. Capturas en la evidencia y una nota por pantalla:
qué se comprobó y si coincide con el plan.

## Step 5 — Lista para dispositivo real

Actualizar `docs/tasks/evidence/T103/device_checklist.md` (o crear
`docs/tasks/evidence/T108/device_checklist.md` que la amplíe) con:

- franja gris en reposo y color al arrastrar;
- respuesta al toque al pulsar una tarjeta;
- barra inferior: texto de la pestaña activa, alto que no cambia al cambiar de
  pestaña;
- cerrar sesión desde Ajustes (y el aviso si hay cambios sin sincronizar).

## DoD — Definition of Done

1. Backend: lint, formato y suite completa OK.
2. Frontend: lint, formato y suite completa con gates de cobertura OK.
3. E2E completo (dev + preview), `--retries=0`, 3 ejecuciones, 0 failed en
   las tres.
4. `make screenshots` termina con exit 0 y cada captura modificada se ha
   revisado (nota por captura en la evidencia).
5. Script Android: 3 ejecuciones, todos los casos en PASS, sin errores de
   página ni de consola salvo el indicado.
6. Revisión visual con capturas y notas de las cuatro pantallas, táctil y
   escritorio.
7. Lista para dispositivo real actualizada con los cuatro puntos del Step 5.
8. `docs/tasks/INDEX.md` refleja el estado de T104–T108.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Backend | `docker compose --env-file .env -f dev/docker-compose.yml exec backend sh -c "ruff check . && ruff format --check . && python manage.py test" 2>&1` | `evidence/T108/backend.txt` | `OK`, exit 0 |
| 2 | Frontend | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend sh -c "npm run lint && npm run format:check && npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-t108" 2>&1` | `evidence/T108/frontend.txt` | gates superados, 0 failed |
| 3 | E2E ×3 | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me nudge-e2e npx playwright test --retries=0 2>&1` | `evidence/T108/e2e_run{1,2,3}.txt` | 0 failed en las tres |
| 4 | Capturas | `make seed && make screenshots 2>&1` | `evidence/T108/screenshots.txt` + `evidence/T108/screenshots_review.md` | exit 0; nota por captura modificada |
| 5 | Android ×3 | `docker run --rm --network host -e PW=change-me -v "$PWD/docs/tasks/evidence/T108":/e2e/scratch nudge-e2e node /e2e/scratch/android.mjs 2>&1` | `evidence/T108/android_run{1,2,3}.txt` | `N/N passed` en las tres |
| 6 | Revisión visual | Navegador, dev en `http://localhost:15173` | `evidence/T108/visual/*.png` + `evidence/T108/visual_review.md` | cuatro pantallas, táctil y escritorio |
| 7 | Lista dispositivo real | Read del fichero | `evidence/T108/device_checklist.md` (o la de T103 actualizada) | contiene los cuatro puntos |

## Files to create/modify

| File | Action |
|------|--------|
| `e2e/screenshots.js` | MODIFY (si depende de formas antiguas) |
| `docs/screenshots/*.png` | MODIFY (regeneradas) |
| `docs/tasks/evidence/T108/android.mjs` | CREATE |
| `docs/tasks/evidence/T108/device_checklist.md` | CREATE (o MODIFY la de T103) |
| `docs/tasks/INDEX.md` | MODIFY |

## Execution evidence

**Date**: 2026-11-06
**Branch**: `feat/mobile-routines-visual-polish` (T104 `a6918fe`, T105 `aa118c7`, T106 `0371e97` + `8e2aedf`, T107 `92f443b`)
**Modified files**:
- `e2e/screenshots.js` — both browser contexts set `hasTouch` + `isMobile`; the two steps that clicked the ✓ (offline banner, lot selection) reach it by focus + Enter.
- `docs/screenshots/*.png` — the 14 captures regenerated.
- `docs/tasks/evidence/T108/android.mjs` — created (see Step 3).
- `docs/tasks/evidence/T108/device_checklist.md` — created; extends T103's list.
- `docs/tasks/INDEX.md` — T104–T108 marked Completed.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Backend: ruff check, ruff format, full suite | `docs/tasks/evidence/T108/backend.txt` | PASS (763 tests, OK) |
| 2 | Frontend: lint, format, full suite + gates | `docs/tasks/evidence/T108/frontend.txt` | PASS (1877/1877; 98.01 / 95.78 / 97.6 / 98.99) |
| 3 | E2E dev + preview ×3, `--retries=0`, freshly built image | `docs/tasks/evidence/T108/e2e_run{1,2,3}.txt`, `e2e_image_build.txt` | PASS (124/124 ×3; 0 dev-server reloads in the window) |
| 4 | `make seed && make screenshots`, every changed capture reviewed | `docs/tasks/evidence/T108/screenshots.txt`, `screenshots_changed.txt`, `screenshots_review.md` | PASS (exit 0; 14/14 reviewed, after the touch-context fix) |
| 5 | Android script ×3 (LAN IP, plain HTTP, gl-ES, `make seed` before each) | `docs/tasks/evidence/T108/android_run{1,2,3}.txt`, `shots/` | PASS (43/43 ×3, no page or console errors) |
| 6 | Visual review, four screens, touch + desktop | `docs/tasks/evidence/T108/visual/*.png`, `visual_review.md`, script `visual/review.mjs` | PASS |
| 7 | Device checklist with the four Step 5 points | `docs/tasks/evidence/T108/device_checklist.md` | PASS (points 1–2 strip, 4 press, 6 bottom bar, 7–8 sign out; plus colours and boxes) |
| 8 | INDEX reflects T104–T108 | `docs/tasks/INDEX.md` | PASS |

### Design decisions

- **Documentation screenshots now render the phone layout.** First `make screenshots` pass: every routine card showed the *mouse* layout (44 px coloured ✓ strip), because the 390 × 844 contexts carried no touch, so the CSS saw `hover: hover, pointer: fine`. The README/landing captures are phone shots, so the contexts now set `hasTouch` + `isMobile` (size and scale unchanged). On touch the ✓ sits behind the card, so the two steps that clicked it focus it and press Enter — the keyboard / screen-reader path, as the Android script does.
- **Android script: checks 1–11 unchanged; V1–V4, 12 and 13 added.** V1 strip grey at rest (normal and blocked), coloured while dragged (green / hatched); V2 "Sen stock · …" in red; V3 shared indicator 14 px, no box, after the name, `role=img`; V4 0.98 while held, 1 while dragged; 12 bar height identical on the four routes and the active label visible; 13 no sign-out in the header, sign out from Settings lands on `/login`. The seed leaves `cibran` in English, so the script switches him to Galician from Settings after logging in (the original assumed the user's real account, already in Galician).
- **Device checklist is a new file extending T103's**, which stays valid for the gesture itself. Its "sign out with unsynced changes" point is optional on a phone (Settings is locked offline and the queue syncs on reconnect) and points to T104's browser evidence where it was verified.
- Noted, outside this series: the login tagline still uses `--c-muted` (the `/audit` candidate from the ShareModal fix), and `scan-lot.png` shows "Save and add another", which `add-lot-entry-mode.md` plans to remove.

## Code Review — RETURNED

**Date**: 2026-11-07
**Tree**: `0aedc76` (T104–T107 plus `04d6f25`, the T106 strip revision of 2026-11-06, and `0aedc76`, a repo-hygiene chore). This execution evidence predates `04d6f25`; the review runs against the series as it now stands.

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | E2E image rebuilt | `docs/tasks/evidence/T108/qa/e2e_image_build.txt` | PASS (exit 0) |
| 2 | Backend: ruff check, ruff format, full suite (DoD 1) | `docs/tasks/evidence/T108/qa/backend.txt` | PASS (Ran 763, OK) |
| 3 | Frontend: lint, format, full suite + gates (DoD 2) | `docs/tasks/evidence/T108/qa/frontend.txt` | PASS (1890/1890; 98.12 / 96.19 / 97.69 / 98.99) |
| 4 | E2E dev + preview ×3, `--retries=0`, fresh image, no mount (DoD 3) | `docs/tasks/evidence/T108/qa/e2e_run{1,2,3}.txt`, `e2e_window.txt` | PASS (124/124 ×3; 0 backend reloads) |
| 5 | `make seed && make screenshots` + review (DoD 4) | `docs/tasks/evidence/T108/qa/screenshots.txt`, `screenshots_md5_{before,after}.txt`, `screenshots_changed.txt` | **FAIL** — exit 0, but see B1–B3 |
| 6 | Android ×3, LAN IP, gl-ES, seed before each (DoD 5) | `docs/tasks/evidence/T108/qa/android_run{1,2,3}.txt`, `qa/shots/` | PASS (45/45 ×3, no page or console errors) |
| 7 | Visual review, four screens, touch + desktop (DoD 6) | `docs/tasks/evidence/T108/qa/visual/{touch375,desktop}_{1..4}_*.png`, `qa/visual/corner_check.{mjs,txt}`, `qa/visual/corner_*.png` | **FAIL** — B1, B3 |
| 8 | Device checklist (DoD 7) | `docs/tasks/evidence/T108/device_checklist.md` | PASS (four Step 5 points; already describes the revised strip) |
| 9 | INDEX (DoD 8) | `docs/tasks/INDEX.md` | PASS |
| 10 | Scope | — | FAIL (B2, B3) |
| 11 | Code review | — | FAIL (B1) |

### Blockers

- **B1 — The coloured action layer shows through the card's rounded right corners on touch.** `frontend/src/components/RoutineCard.module.css:149` (`.actionLayer { position: absolute; inset: 0; … }`): the layer spans the whole row with square corners (`border-radius: 0px`), and the card rests 4 px to the right but ends flush with the row's right edge (`row.right = layer.right = card.right = 355`, card radius `8px`, measured in `qa/visual/corner_check.txt`). At the two right corners a sliver of the layer's colour is visible outside the card's arc: red on overdue cards, amber on today's (`qa/visual/corner_Take_Vitamin_D_right.png`; also visible at 1× in `docs/screenshots/dashboard.png` and `shared-dashboard.png`). With the original all-grey strip (`--c-border`, the card's own border colour) it was invisible; the T106 revision (`04d6f25`, saturated `--c-success` / `--c-warning` / `--c-danger` at rest) exposed it. Expected: colour only on the 4 px left strip. Origin is T106's revision: fix there and note it in T106 (precedent in Step 1: "si la causa está en una tarea anterior, arreglarla y anotarlo en esta"). The fix needs a browser measurement (the corner pixels), since jsdom has no layout.
- **B2 — The committed documentation screenshots show the superseded rule.** `docs/screenshots/*.png` were committed in `2eb28a1` (2026-11-06 04:00) with the grey strip on every card, before `04d6f25`. QA's `make screenshots` regenerated them: 10 of 14 changed (`qa/screenshots_changed.txt`) and they now show the coloured strip — and B1's corners. They must be regenerated after B1 is fixed and committed with the fix; the 10 files regenerated by QA are left uncommitted in the working tree.
- **B3 — The review notes describe the old strip.** `docs/tasks/evidence/T108/screenshots_review.md` (`dashboard.png`: "4 px grey strip on every card"; `offline-banner.png`, `lot-selection.png`: "grey strips") and `docs/tasks/evidence/T108/visual_review.md` (Dashboard: "4 px grey strip on every card, blocked ones too") no longer match the plan or the app. DoD 4 and 6 require a note per capture that matches the plan; they need rewriting against the post-B1 captures.

### Observations

- The Android evidence of the execution (`android_run{1,2,3}.txt`, 43/43, 2026-11-06 00:10) predates the script's update to the revised V1 (`android.mjs` modified 08:11). The updated script had never been run; QA ran it three times: 45/45, no errors. Not a blocker, but the execution table's row 5 cites a different script from the one in the folder.
- QA ran `python3` on the host for text edits to task files earlier in this session; CLAUDE.md asks for Docker for Python. No project code or tests were run that way.
- Sign out at the end of Settings reads pale (light red outline); identical to the execution's capture and to T104's approved design. Not a regression.

### Required action

Fix B1 in `RoutineCard.module.css` (T106 revision), verify the corners in the browser, regenerate and commit `docs/screenshots/`, rewrite the two review notes (B2, B3), then re-run `/dev-4-qa T108`.

## Code Review — RETURNED (QA3)

**Date**: 2026-11-07
**Tree**: `403d9e0` (QA2's tree `c3ffb45` plus `403d9e0`, the restore-cache fix for the `offline-mutations.spec.js:37` race QA2 found on `chromium-preview`). Evidence in `docs/tasks/evidence/T108/qa3/`.

QA2 (`qa2/`, tree `c3ffb45`) stopped at DoD 3: `offline-mutations.spec.js:37` failed 2 runs in 3 on `chromium-preview`. Root cause was in the app (the persister's 1 s throttle let a hard reload restore a recent optimistic snapshot as fresh); fixed in `403d9e0`, diagnosis in `qa2/diag/`.

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | E2E image rebuilt; preview rebuilt and serving the new bundle | `qa3/e2e_image_build.txt`, `qa3/preview_rebuild.txt`, `qa3/preview_bundle.txt` | PASS (exit 0; `index-DUefJ60h.js`, was `index-CnpKHnX6.js`) |
| 2 | Backend: ruff check, ruff format, full suite (DoD 1) | `qa3/backend.txt` | PASS (Ran 763, OK) |
| 3 | Frontend: lint, format, full suite + gates (DoD 2) | `qa3/frontend.txt` | PASS (1891/1891; 98.12 / 96.19 / 97.69 / 98.99) |
| 4 | E2E dev + preview ×3, `--retries=0`, fresh image, no mount (DoD 3) | `qa3/e2e_run{1,2,3}.txt`, `qa3/e2e_window.txt` | PASS (124/124 ×3; 0 backend reloads) |
| 5 | `make seed && make screenshots` + review (DoD 4) | `qa3/screenshots.txt`, `screenshots_changed.txt`, `screenshots_pixel_diff.{mjs,txt}`, `screenshots_prev/`, `screenshots_review.md` | **FAIL** — exit 0, 7/14 changed, 6 OK, `offline-banner.png` B1 |
| 6 | Android ×3 (DoD 5) | — | Not run (phase after a FAIL) |
| 7 | Visual review + corner check (DoD 6) | — | Not run (phase after a FAIL) |

### Blockers

- **B1 — The offline banner's last-sync line reads "Last sync Due now".** `frontend/src/components/OfflineBanner.jsx:27-32` formats the last successful response with `formatRelativeTime` (`frontend/src/utils/time.js:55`), the routine due-date formatter: ≤ 1 h in the past → "Due now", then "Overdue by N h" / "N days". Expected a past-time label ("just now", "5 min ago"…) in en/es/gl. Pre-existing (`2739372`, 2026-05-07; the test only checks `textContent.length > 0`, `OfflineBanner.test.jsx:76`), but it now appears in the regenerated `docs/screenshots/offline-banner.png` because restored queries refetch since `403d9e0`, so the scene sees a response before going offline. Fix it as a `/fix` (new past-relative formatter or i18n keys, a strict test on the text), regenerate the captures and commit them with the fix.

### Observations

- `conflict-modal.png`: the page behind the modal now sits at the top instead of ~175 px down. Valid capture; not a defect.
- The 7 regenerated captures are left uncommitted in the working tree; they must be regenerated again after B1.
- The frontend run's `Error: aborted` / MSW "unhandled exception" stderr comes from `sync.test.js` ("cancels the in-flight fetch…"), the same as in QA and QA2; the test passes.

### Required action

Fix B1 (`/fix`), regenerate and commit `docs/screenshots/`, then re-run `/dev-4-qa T108`.

## Code Review — APPROVED (QA4)

**Date**: 2026-11-07
**Tree**: `7202b07` — T104–T107, the T106 strip revision `04d6f25`, chore `0aedc76`, and the fixes found by this task's QA: `c3ffb45` (QA B1–B3, strip corners + screenshots), `403d9e0` (QA2, restored cache refetched after a reload), `7202b07` (QA3 B1, offline banner "Last sync" label). Evidence in `docs/tasks/evidence/T108/qa4/`.

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | E2E image rebuilt; preview rebuilt, serving the new bundle | `qa4/e2e_image_build.txt`, `qa4/preview_rebuild.txt`, `qa4/preview_bundle.txt` | PASS (exit 0; `index-DayLeND3.js` contains `time.justNow`) |
| 2 | Backend: ruff check, ruff format, full suite (DoD 1) | `qa4/backend.txt` | PASS (Ran 763, OK) |
| 3 | Frontend: lint, format, full suite + gates (DoD 2) | `qa4/frontend.txt` | PASS (1898/1898; 98.13 / 96.2 / 97.69 / 98.99) |
| 4 | E2E dev + preview ×3, `--retries=0`, fresh image, no mount (DoD 3) | `qa4/e2e_run{1,2,3}.txt`, `qa4/e2e_window.txt` | PASS (124/124 ×3; 0 backend reloads) |
| 5 | `make seed && make screenshots`, every changed capture reviewed (DoD 4) | `qa4/screenshots.txt`, `screenshots_changed.txt`, `screenshots_pixel_diff.{mjs,txt}`, `screenshots_prev/`, `screenshots_review.md` | PASS (exit 0; 6/14 changed, seed times only; banner reads "Last sync just now") |
| 6 | Android ×3, LAN IP (private address), plain HTTP, gl-ES, `make seed` before each (DoD 5) | `qa4/android_run{1,2,3}.txt`, `qa4/shots/` | PASS (45/45 ×3; no page or console errors; only `ERR_INTERNET_DISCONNECTED` of the offline step) |
| 7 | Visual review, four screens, touch 375 + desktop; strip and corner measurement (DoD 6) | `qa4/visual/{touch375,desktop}_{1..4}_*.png`, `qa4/visual/visual_review.md`, `qa4/visual/corner_pixels.txt` | PASS (corners chroma 3 vs 65–80 control; strip 4 px by status, full layer while dragged) |
| 8 | Device checklist with the four Step 5 points (DoD 7) | `docs/tasks/evidence/T108/device_checklist.md` | PASS (points 1–2 strip, 4 press, 6 bottom bar, 7–8 sign out) |
| 9 | INDEX reflects T104–T108 (DoD 8) | `docs/tasks/INDEX.md` | PASS |
| 10 | Scope | — | PASS (all five steps delivered; the three QA fixes are in their own commits and noted here) |
| 11 | Code review (`7202b07`, `403d9e0`) | — | PASS (both have strict tests: exact banner label, restored query stale; i18n parity 532 keys in en/es/gl) |

### Observations

- The Galician offline banner in the Android run reads "Última sincronización hai un intre" (`android_run*.txt`, check 11).
- The 6 captures regenerated by QA differ from the committed ones only in seed times; the committed set (`7202b07`) was kept and the regenerated copies discarded (`git checkout -- docs/screenshots`); the originals are in `qa4/screenshots_prev/`.
- `corner_pixels.mjs` also writes two diagnostic PNGs to `/out`, which isn't mounted in this run; the measurements are in the text output.
- Desktop Settings: "Sign out" still reads pale (light red outline), the T104 design; unchanged since QA.
