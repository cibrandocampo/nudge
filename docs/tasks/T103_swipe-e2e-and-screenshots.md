# T103 — E2E del gesto, regresión completa y screenshots

## Context

T099–T102 entregan la función completa: deslizar a la derecha (o pulsar el ✓
del fondo con ratón) completa una rutina del dashboard, en «Hoy» y en
«Próximas». Cada tarea verificó lo suyo, pero falta:

- Un spec que pruebe **el gesto** de extremo a extremo. Los helpers pulsan el
  ✓ (accesible con ratón y en Playwright de escritorio), así que hoy nadie
  arrastra la tarjeta.
- La suite completa con todo dentro, tres veces sin reintentos (la CI no
  ejecuta e2e).
- Screenshots: el dashboard cambia de aspecto (borde de acción, franja con ✓) y
  `docs/screenshots/dashboard.png` y `dashboard-sharing.png` se publican en el
  README y la landing.
- La verificación en dispositivos reales, que no se puede automatizar.

Plan: `docs/plans/swipe-to-complete-routines.md`.

**Dependencies**: T102.

## Objective

Un spec e2e del gesto, la suite completa verde de forma determinista, los
screenshots del dashboard regenerados y una lista de comprobación en
dispositivo real entregada al usuario.

## Step 1 — `routine-swipe.spec.js`

Nuevo `e2e/tests/routine-swipe.spec.js`. El arrastre con `page.mouse`
(`move` → `down` → `move` en varios pasos → `up`) genera Pointer Events, que es
lo que usa `useSwipeAction`. Añadir a `helpers/routines.js` un helper
`swipeRoutineCard(page, routineKey, { fraction })` que arrastra la tarjeta
desde su centro hacia la derecha `fraction` × ancho, en ≥ 8 pasos (para que no
cuente como flick salvo que se quiera).

Cada test empieza con `resetSeed` (las completions cambian el estado) y un test
por concepto:

1. Arrastrar más allá del umbral (`fraction: 0.6`) una rutina de «Hoy» → sale
   de «Hoy», aparece en «Próximas», toast con «Undo».
2. Arrastrar poco (`fraction: 0.2`) → vuelve a su sitio, sigue en «Hoy», sin
   toast.
3. Arrastrar hacia la izquierda → no se completa.
4. Rutina bloqueada por stock (`SEED.expectedStates.blocked`) → arrastrar al
   máximo no la completa; el ✓ tiene `aria-disabled="true"`.
5. «Undo» tras deslizar → la rutina vuelve a «Hoy».
6. Rutina de «Próximas» (`SEED.expectedStates.upcoming[0]`) → se completa
   deslizando y su fecha avanza.
7. Tap (clic sin arrastre) sobre la tarjeta → abre el detalle.
8. Con ratón, el ✓ es visible en reposo (`toBeVisible`) y su clic completa.

`markRoutineDone` sigue pulsando el ✓ (es el camino estable para el resto de
specs); comprobar que su localizador es el botón `Mark as done` y actualizar el
comentario de la cabecera para describir el ✓ en vez del antiguo botón.

## Step 2 — Regresión completa

1. Reconstruir la imagen e2e:
   `docker build -f e2e/Dockerfile -t nudge-e2e ./e2e`.
2. Suite completa `chromium-dev`, **tres veces seguidas, `--retries=0`**.
3. Suite `chromium-preview` una vez (requiere
   `docker compose --env-file .env -f dev/docker-compose.yml --profile preview up -d frontend-preview`;
   comprobar que el bundle servido es el nuevo, ver MEMORY).
4. Cualquier fallo se diagnostica (test / app / infra) según la skill
   `test-discipline`; nada de reintentos ni `test.skip`.

## Step 3 — Screenshots

`make screenshots` con el stack de desarrollo levantado. La mayoría cambian
byte a byte por los tiempos relativos del seed: comparar md5 y revisar a mano
solo `dashboard.png`, `dashboard-sharing.png` y cualquier otro que muestre
tarjetas de rutina. Confirmar que se ve la franja de acción y, en las capturas
de escritorio, el ✓.

## Step 4 — Verificación en dispositivo real (manual, usuario)

Escribir en la evidencia esta lista para que el usuario la ejecute en un
iPhone (Safari, PWA instalada) y un Android (Chrome):

1. Scroll vertical de la lista sin que ninguna tarjeta se mueva.
2. Deslizar a la derecha, por encima y por debajo del umbral.
3. Vibración al cruzar el umbral (Android).
4. Rutina sin stock: resistencia y vuelta.
5. Gesto «atrás» de Android desde el borde: no completa nada.
6. VoiceOver / TalkBack: el ✓ se anuncia como «Marcar como hecha» y su
   activación completa la rutina.
7. Ajuste de «reducir movimiento» activado: sin animaciones, todo funciona.

## DoD — Definition of Done

1. `routine-swipe.spec.js` existe con los 8 tests y pasa.
2. Suite completa `chromium-dev`: 0 failed en **tres** pasadas consecutivas sin
   reintentos.
3. Suite `chromium-preview`: 0 failed.
4. Sin `test.skip`, `.only` ni aumentos de timeout introducidos en la serie:
   `git diff main -- e2e/tests | grep -E "^\+.*(\.skip|\.only|setTimeout\(|timeout:)"` vacío.
5. Suite unitaria del frontend con cobertura, gates verdes.
6. Screenshots del dashboard regenerados y revisados.
7. Lista de verificación en dispositivo real entregada al usuario.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Spec del gesto | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:15173 nudge-e2e npx playwright test --project=chromium-dev --retries=0 tests/routine-swipe.spec.js 2>&1` | `evidence/T103/swipe_spec.txt` | 8 passed |
| 2 | Suite dev ×3 | `for i in 1 2 3; do docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:15173 nudge-e2e npx playwright test --project=chromium-dev --retries=0 --reporter=line; done 2>&1` | `evidence/T103/e2e_x3.txt` | 0 failed en las tres |
| 3 | Suite preview | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:14173 nudge-e2e npx playwright test --project=chromium-preview --retries=0 2>&1` | `evidence/T103/e2e_preview.txt` | 0 failed |
| 4 | Sin skips ni timeouts | `git diff main -- e2e/tests \| grep -E "^\+.*(\.skip\|\.only\|setTimeout\(\|timeout:)"` | `evidence/T103/no_skips.txt` | salida vacía |
| 5 | Cobertura frontend | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run test:coverage 2>&1` | `evidence/T103/coverage.txt` | gates superados |
| 6 | Screenshots | `make screenshots` + `md5sum docs/screenshots/*.png` antes y después | `evidence/T103/screenshots.txt` | dashboard(s) cambiados y revisados |
| 7 | Checklist dispositivo | — | `evidence/T103/device_checklist.md` | 7 puntos, entregado al usuario |

## Files to create/modify

| File | Action |
|------|--------|
| `e2e/tests/routine-swipe.spec.js` | CREATE |
| `e2e/tests/helpers/routines.js` | MODIFY |
| `e2e/tests/helpers.smoke.spec.js` | MODIFY (si `swipeRoutineCard` se exporta por el barrel y el smoke enumera las funciones) |
| `docs/screenshots/*.png` | MODIFY (regeneradas) |

## Execution evidence

**Date**: 2026-11-04
**Branch**: `feat/swipe-to-complete-routines`, now stacked on `chore/deps-latest-in-major` (see decisions)
**Modified files**:
- `e2e/tests/routine-swipe.spec.js` — CREATE. The 8 tests of Step 1.
- `e2e/tests/helpers/routines.js` — `swipeRoutineCard(page, key, { fraction })`: centre-start mouse drag in 10 timed steps, then a 150 ms hold before release so distance alone decides (no accidental flick).
- `e2e/tests/helpers.smoke.spec.js` — `swipeRoutineCard` added to the documented exports.
- `e2e/screenshots.js` — two card lookups used the old `aria-label="Done"` XPath; now `routine-card` testid + the "Mark as done" check. (Not listed in the task; `make screenshots` failed without it.)
- `docs/screenshots/*.png` — regenerated.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Swipe spec, 8 passed (image rebuilt) | `docs/tasks/evidence/T103/swipe_spec.txt` | PASS |
| 2 | Full `chromium-dev` suite ×3, `--retries=0`: 106 / 106 / 106 passed | `docs/tasks/evidence/T103/e2e_x3.txt` | PASS |
| 3 | `chromium-preview` suite: 18 passed (fresh preview volume; served bundle `index-C1cXJyEM.js` contains `routine-action-layer`) | `docs/tasks/evidence/T103/e2e_preview.txt` | PASS |
| 4 | No `.skip` / `.only` / `setTimeout(` / `timeout:` added (tracked diff + the new untracked spec) | `docs/tasks/evidence/T103/no_skips.txt` | PASS |
| 5 | Frontend suite + coverage (1829; 97.73 / 95.32 / 96.84 / 98.69) | `docs/tasks/evidence/T103/coverage.txt` | PASS |
| 6 | Screenshots regenerated (`make screenshots` exit 0) and dashboards reviewed | `docs/tasks/evidence/T103/screenshots.txt` | PASS |
| 7 | Device checklist (7 points) handed to the user | `docs/tasks/evidence/T103/device_checklist.md` | PASS |

### Design decisions

- **Branch stacked on the deps branch.** `feat/swipe-to-complete-routines` was cut from `main`, which lacks `dc82fed` (the seed-pin E2E fixes); the full suite would have failed 3 unrelated specs. No commits on the feat branch yet, no overlapping files, so it was re-pointed at `chore/deps-latest-in-major` with the working tree intact. Its PR therefore includes the two deps commits until that branch merges.
- **Upcoming test: no reload (test-layer fix).** The first version reloaded after the log and saw the old date: a reload inside the cache persister's throttle window rehydrates the pre-completion snapshot as fresh (MEMORY: "hard reloads lose recent writes"). The backend was right (90-day interval, seeded 30 days in). The test now waits for the dashboard refetch whose body has the routine past 80 days, then checks the UI.
- `offline-banner.png` shows Water cactus back in Today: the screenshot script only aborts the log route, so the post-mutation dashboard refetch reaches the real server. Same as before this series; a real outage can't refetch.

## Code Review — RETURNED

**Date**: 2026-11-05

Reviewed on the current working tree. T099–T102 are approved. A concurrent `/fix` (`fix-idempotency-auth`, uncommitted, not part of this task) edited `backend/apps/idempotency/` while this review ran.

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | Backend lint | `docs/tasks/evidence/T103/qa/ruff_check.txt` — exit 0 | PASS |
| 2 | Backend format | `docs/tasks/evidence/T103/qa/ruff_format.txt` — exit 0 | PASS |
| 3 | Frontend lint | `docs/tasks/evidence/T103/qa/eslint.txt` — exit 0 | PASS |
| 4 | Frontend format | `docs/tasks/evidence/T103/qa/prettier.txt` — exit 0 (nothing lints or formats `e2e/`, neither pre-commit nor CI) | PASS |
| 5 | Swipe spec (DoD 1), image rebuilt | `docs/tasks/evidence/T103/qa/swipe_spec.txt` — 8 passed | PASS |
| 6 | No `.skip` / `.only` / `setTimeout(` / `timeout:` added (DoD 4) | `docs/tasks/evidence/T103/qa/dod_no_skips.txt` — none in the tracked `e2e/tests` diff, the untracked `routine-swipe.spec.js` or `e2e/screenshots.js` | PASS |
| 7 | Full `chromium-dev` suite ×3, `--retries=0` (DoD 2) | `docs/tasks/evidence/T103/qa/e2e_x3.txt` — run 1: 106 passed; **run 2: 1 failed, 105 passed**; run 3: 106 passed | **FAIL** |
| 8–14 | Preview suite (DoD 3), backend + frontend full suites (DoD 5), screenshots (DoD 6), device checklist (DoD 7), scope, final code review | — | Not run (an E2E failure goes straight to the verdict) |

### Blockers

- **B1 — DoD 2 not met (diagnosed: infrastructure, not T103).** Run 2 failed `routine-swipe.spec.js:128` in its `beforeEach`: `loginAs` timed out waiting for the Password field after "Continue". Root cause (`docs/tasks/evidence/T103/qa/dod_e2e_run2_diagnosis.txt`): the concurrent `/fix` edited `backend/apps/idempotency/middleware.py` at 07:05:07–07:05:20 UTC. The dev server auto-reloaded three times, and no `login/start` reached the backend from 07:05:06.9 to 07:05:38. That 31 s gap matches the test's 30 s timeout. The spec and the app code under test are not at fault, and runs 1 and 3 were fully green. Still, DoD 2 requires three consecutive clean runs, and this review does not have them. Expected: three back-to-back clean runs on a stack nobody is editing, after `fix-idempotency-auth` has landed.
- **B2 — `POST /api/auth/refresh/` returns 500 for a token whose user no longer exists.** Logged twice during the runs (07:02:39, 07:07:35 UTC, same evidence file). simplejwt's `TokenRefreshSerializer.validate` calls `User.objects.get(...)` and lets `User.DoesNotExist` escape. The app wires that view as-is (`backend/apps/users/urls.py:18`). After a reseed, or an account deletion with another device still logged in, the client gets a 500 where a 401 should send it to the login screen. This predates the branch (simplejwt `~=5.5` on `main` too). The tests didn't catch it because the app recovers by logging in again, but the system is broken. The in-flight `fix-idempotency-auth` covers only the idempotency middleware path (the `/routines/<id>/log/` 500s at 07:03:58 and 07:04:06), not this one. Expected: refresh with a deleted or inactive user's token answers 401, with a backend test. Small and backend-only, so `/fix` is the natural route rather than this task.

### Code reviewed so far (non-blocking)

- `routine-swipe.spec.js` covers the task's 8 concepts, one test each. The negative cases prove no log POST was sent (`trackLogPosts`) instead of only checking the UI. The left swipe also asserts the URL did not change. The Upcoming test waits for the server refetch, avoiding the documented reload/persister trap.
- `swipeRoutineCard`'s `waitForTimeout` pauses pace the gesture (they keep a drag from counting as a flick) and are not waits for app state. They are justified in its doc comment.
- `markRoutineDone` now waits for the log POST, and `e2e/screenshots.js` finds cards by `routine-card` testid and the "Mark as done" check.
- Nit: the Upcoming test reads the status with `[class*="status"]`, which depends on a CSS-module class name. A `data-testid` on the status line would be sturdier.

### Required action

1. Land `fix-idempotency-auth`, and fix B2 (via `/fix`).
2. Then re-run `/dev-4-qa T103` on a quiet stack. No T103 code change is needed for B1.

## Code Review — RETURNED (2nd review)

**Date**: 2026-11-05

Re-run on a quiet stack (no other Claude session on the machine; 0 dev-server reloads during the E2E runs). The previous blockers are resolved: B1 (three clean back-to-back runs, below) and B2 (`SafeTokenRefreshSerializer` + `fix-idempotency-auth`, both in the working tree with tests; no 500 in the backend log across the runs). One new blocker comes from the DoD 6 screenshot review.

### QA verification

| # | Phase | Deliverable | Evidence | Result |
|---|-------|------------|----------|--------|
| 1 | 3.1 | Backend lint | `docs/tasks/evidence/T103/qa/ruff_check.txt` | PASS |
| 2 | 3.1 | Backend format | `docs/tasks/evidence/T103/qa/ruff_format.txt` | PASS |
| 3 | 3.1 | Frontend lint | `docs/tasks/evidence/T103/qa/eslint.txt` | PASS |
| 4 | 3.1 | Frontend format | `docs/tasks/evidence/T103/qa/prettier.txt` | PASS |
| 5 | 3.2 | Targeted backend tests for the B2/idempotency fixes (`apps.users apps.idempotency`) | `docs/tasks/evidence/T103/qa/unit_users_idempotency.txt` | PASS (169, OK) |
| 6 | 3.2 | Swipe spec (DoD 1), image rebuilt | `docs/tasks/evidence/T103/qa/swipe_spec.txt`, `e2e_image_build.txt` | PASS (8 passed) |
| 7 | 3.2b | Backend coverage of the fixed files | `docs/tasks/evidence/T103/qa/coverage_backend.txt` | PASS for changed lines (`serializers.py` 100 %; `middleware.py` misses 115, 132–135, 141, 144–145, all pre-existing and outside the diff, which touches lines 8 and 105–108) |
| 8 | 3.3 | Backend full suite | `docs/tasks/evidence/T103/qa/backend_full.txt` | PASS (763, OK) |
| 9 | 3.3 | Frontend suite + coverage gates (DoD 5) | `docs/tasks/evidence/T103/qa/coverage_frontend.txt` | PASS (1844/1844; 97.78 / 95.57 / 97.01 / 98.75) |
| 10 | 3.4 | `chromium-dev` ×3, `--retries=0` (DoD 2) | `docs/tasks/evidence/T103/qa/e2e_x3.txt`, `e2e_x3_backend_log.txt` | PASS (106 / 106 / 106; 0 reloads, 0 HTTP 500) |
| 11 | 3.4 | `chromium-preview` (DoD 3), served bundle verified | `docs/tasks/evidence/T103/qa/e2e_preview.txt`, `preview_bundle.txt` | PASS (18 passed; `index-CgTNr132.js` contains `routine-action-layer`) |
| 12 | 3.5 | No skips / `.only` / timeouts (DoD 4) | `docs/tasks/evidence/T103/qa/dod_no_skips.txt` | PASS |
| 13 | 3.5 | Screenshots regenerated (DoD 6) | `docs/tasks/evidence/T103/qa/screenshots_run.txt`, `screenshots.txt`, `screenshots_md5_{before,after}.txt` | PASS (`make screenshots` exit 0) |
| 14 | 3.5 | Screenshots reviewed (DoD 6) | `docs/tasks/evidence/T103/qa/dod_screenshot_review_sharemodal.txt` | **FAIL** (B1) |
| 15 | 3.5 | Device checklist (DoD 7) | `docs/tasks/evidence/T103/device_checklist.md` | PASS (7 points) |
| 16 | 4.1 | Scope | — | PASS |
| 17 | 4.2 | Code review | — | PASS (nit below) |

### Blockers

- **B1 — `dashboard-sharing.png` (README + landing) shows a broken ShareModal header.** The subtitle "Select contacts to share this with" overlaps the "Share with" title and is nearly invisible. Two causes, both in `frontend/src/components/ShareModal.module.css` since #16 (`ba91a65`), not introduced by this series:
  1. `.subtitle { margin: -0.5rem 0 1rem }` (line 31) against `.header { margin: 0 0 0.25rem }` (line 5) puts the subtitle 0.25 rem *inside* the title's line box — on every render, not an animation frame (the capture waits 300 ms after the dialog is visible; the `main` capture shows the same overlap).
  2. `color: var(--c-muted)` (line 33) is `#d4d4d8` (`index.css:15`), a border grey: ≈ 1.4:1 contrast on white, far below WCAG AA's 4.5:1 for text.
  Expected: subtitle below the title with no overlap (non-negative top margin), in a text colour (`--c-text-2` / `--c-text-3`), then `dashboard-sharing.png` regenerated. DoD 6 asks for the published captures to be reviewed; this one ships a visible defect.

### Non-blocking

- Nit (carried over): the Upcoming test reads the status with `[class*="status"]`, a CSS-module class name; a `data-testid` on the status line would be sturdier.
- `offline-banner.png` still shows Water cactus back in Today after the aborted log — documented in the execution evidence as script behaviour, unchanged.
- The B2 and idempotency fixes are still uncommitted in this working tree. They are not part of T103's file list; commit them on their own (`fix:`) before or alongside the series PR.

### Required action

1. Fix B1 via `/fix` (CSS-only, `ShareModal.module.css`), then regenerate `dashboard-sharing.png`.
2. Re-run `/dev-4-qa T103`. No change to T103's own E2E code is needed.

## Code Review — APPROVED

**Date**: 2026-11-05

Third review, everything re-executed on a quiet stack (no other Claude session on the machine; 0 dev-server reloads and 0 HTTP 500 during the E2E window). Evidence in `docs/tasks/evidence/T103/qa/r3/` (earlier rounds' files left untouched). The previous blocker (ShareModal subtitle overlap and contrast) was fixed by `/fix` in `ShareModal.module.css` and the identical `GroupPickerModal.module.css`.

### QA verification

| # | Phase | Deliverable | Evidence | Result |
|---|-------|------------|----------|--------|
| 1 | 3.1 | Backend lint | `docs/tasks/evidence/T103/qa/r3/ruff_check.txt` | PASS |
| 2 | 3.1 | Backend format | `docs/tasks/evidence/T103/qa/r3/ruff_format.txt` | PASS |
| 3 | 3.1 | Frontend lint | `docs/tasks/evidence/T103/qa/r3/eslint.txt` | PASS |
| 4 | 3.1 | Frontend format | `docs/tasks/evidence/T103/qa/r3/prettier.txt` | PASS |
| 5 | 3.2 | Swipe spec (DoD 1), image rebuilt | `docs/tasks/evidence/T103/qa/r3/swipe_spec.txt`, `e2e_image_build.txt` | PASS (8 passed) |
| 6 | 3.2 | B2 / idempotency fixes (`apps.users apps.idempotency`) | `docs/tasks/evidence/T103/qa/r3/unit_users_idempotency.txt` | PASS (169, OK) |
| 7 | 3.2 | ShareModal / GroupPickerModal + CSS-module guard | `docs/tasks/evidence/T103/qa/r3/unit_modals.txt` | PASS (21 passed) |
| 8 | 3.2b | Backend coverage of the fixed files | `docs/tasks/evidence/T103/qa/r3/coverage_backend.txt` | PASS for changed lines (`serializers.py` 100 %; `middleware.py` misses only pre-existing lines 115, 132–135, 141, 144–145) |
| 9 | 3.3 | Backend full suite | `docs/tasks/evidence/T103/qa/r3/backend_full.txt` | PASS (763, OK) |
| 10 | 3.3 | Frontend suite + coverage gates (DoD 5) | `docs/tasks/evidence/T103/qa/r3/coverage_frontend.txt` | PASS (1844/1844; 97.78 / 95.57 / 97.01 / 98.75; `ShareModal.jsx` 100 %) |
| 11 | 3.4 | `chromium-dev` ×3, `--retries=0` (DoD 2) | `docs/tasks/evidence/T103/qa/r3/e2e_x3.txt`, `e2e_x3_backend_log.txt` | PASS (106 / 106 / 106) |
| 12 | 3.4 | `chromium-preview` (DoD 3) on a rebuilt bundle | `docs/tasks/evidence/T103/qa/r3/e2e_preview.txt`, `preview_bundle.txt`, `preview_css_fix.txt` | PASS (18 passed; `index-B4mOtkyY.js` has `routine-action-layer`; built CSS has only the fixed subtitle rule) |
| 13 | 3.5 | No skips / `.only` / timeouts (DoD 4) | `docs/tasks/evidence/T103/qa/r3/dod_no_skips.txt` | PASS |
| 14 | 3.5 | Screenshots regenerated and reviewed (DoD 6) | `docs/tasks/evidence/T103/qa/r3/screenshots_run.txt`, `screenshots.txt`, `dod_screenshot_review.txt` | PASS |
| 15 | 3.5 | Device checklist (DoD 7) | `docs/tasks/evidence/T103/qa/r3/dod_device_checklist.txt` | PASS (7 points) |
| 16 | 4.1 | Scope | — | PASS |
| 17 | 4.2 | Code review | — | PASS |

### Observations

- The spec proves the negative cases at the network level (`trackLogPosts`), not only in the UI, and the Upcoming test avoids the reload/persister trap by waiting for the server refetch.
- Nit (non-blocking, carried over): the Upcoming test locates the status line with `[class*="status"]`; a `data-testid` would not depend on CSS-module naming.
- Pending outside this task, to land with or before the series PR: the B2 and idempotency fixes (backend, uncommitted) as their own `fix:` commit, and the ShareModal/GroupPickerModal CSS fix. `--c-muted` is still used as a text colour in ~8 other places (login tagline, form hints, empty states, `layout.muted`) — a candidate for `/audit`, not a T103 concern.
