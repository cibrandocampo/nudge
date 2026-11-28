# T078 — Job de CI `test-e2e` con chromium-preview

## Context

Hallazgo T1 de `docs/plans/technical-review.md`: existen 31 specs Playwright (2026-11-07; eran 27+ al escribirla)
maduros pero `ci.yml` solo corre unit tests. La regresión T049→T052 (cambio de
forma del formulario que rompió dos specs en silencio) demostró el coste.
Plan: `docs/plans/technical-review-remediation.md`, oleada I. Es además la red
de seguridad exigida antes de la migración de auth (T083).

**Dependencies**: None.

## Objective

Cada PR a `main` ejecuta la suite `chromium-preview` (los 18 specs
históricamente estables) contra el stack real levantado en el runner; un fallo
bloquea el merge.

## Step 1 — Job en `ci.yml`

Nuevo job `test-e2e` (paralelo a `test-backend`/`test-frontend`; los jobs de
build pueden seguir dependiendo solo de los unit — decisión: e2e como gate de
PR, no de build):

1. Checkout + crear `.env` desde `.env.example` con los valores de dev
   (`DJANGO_DEBUG=True`, `E2E_SEED_ALLOWED=true`, passwords de CI).
2. `docker compose --env-file .env -f dev/docker-compose.yml --profile preview up -d --build db redis backend celery frontend-preview` y esperar healthchecks
   (`docker compose … wait` o bucle sobre `/api/health/`).
3. Migrar + seed (`exec backend python manage.py migrate && … seed`).
4. `docker build -f e2e/Dockerfile -t nudge-e2e ./e2e`.
5. `docker run --rm --network host -e BASE_URL=http://localhost:14173 -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=… nudge-e2e npx playwright test --project=chromium-preview`.
6. En fallo: subir `playwright-report`/traces como artifact
   (`actions/upload-artifact`).

Los specs `chromium-dev` con flakiness conocida (MEMORY.md) quedan **fuera**
del gate hasta resolver su causa raíz — no se meten con `--retries`.

## Step 2 — Ajustes de tiempo y caché

- Cachear la build de la imagen e2e (`docker/build-push-action` con cache de
  GitHub o `actions/cache` sobre buildx) para que el job quede < ~10 min.
- `timeout-minutes` en el job (p. ej. 20) para que un cuelgue no consuma una
  hora de runner.

## Step 3 — Verificación

Abrir un PR de prueba (puede ser el de esta misma tarea): el job corre y pasa.
Introducir temporalmente un fallo local (no pushear) para confirmar que el
reporte y los artifacts funcionan, o verificarlo con un spec filtrado a un
test inexistente.

## DoD — Definition of Done

1. El PR de esta tarea muestra el job `test-e2e` en verde en GitHub Actions.
2. 18/18 specs preview pasan en el runner.
3. En caso de fallo se publican artifacts con el reporte (verificado al menos una vez).
4. Duración del job < 20 min con `timeout-minutes` configurado.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Run de CI | `gh run view <run-id> --log 2>&1 \| grep -E 'passed\|failed' \| tail -5` | `ci_run.txt` | "18 passed" |
| 2 | Duración | `gh run view <run-id> --json jobs --jq '.jobs[] \| select(.name=="test-e2e") \| .startedAt,.completedAt'` | `duration.txt` | < 20 min |

## Files to create/modify

| File | Action |
|------|--------|
| `.github/workflows/ci.yml` | MODIFY |
| `dev/docker-compose.yml` | MODIFY (solo si falta healthcheck para el wait) |

## Execution evidence

**Date**: 2026-11-08
**PR**: #94 (`chore/ci-e2e-job` → `main`)
**Modified files**:
- `.github/workflows/ci.yml`:
  - New `test-e2e` job:
    - Writes a CI `.env` and generates a throwaway VAPID pair with `openssl`.
    - Builds the e2e image with the gha cache.
    - Starts the dev stack (+ preview) and waits for :18000, :15173 and :14173.
    - Runs both projects with `--retries=0 --trace=retain-on-failure`.
    - On failure, dumps the service logs and uploads the `playwright-report` artifact (14 days).
    - `timeout-minutes: 20`.
  - Quoted `"$GITHUB_OUTPUT"` in the build jobs (SC2086).
- `backend/apps/core/management/commands/seed.py`: `_latest_offset` "due" routine seeded in the last local minute → overdue by one minute instead of rolling to tomorrow.
- `backend/apps/core/tests.py`: `test_due_routine_seeded_in_the_last_local_minute_stays_in_today`.
- `dev/docker-compose.yml`: not modified. The job waits on HTTP, so no healthcheck was needed.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | `test-e2e` green on the PR | `ci/green_run.log` (run 42461068415), `ci/final_green_run.log` (run 42486614944, final head 36635a1) | PASS |
| 2 | Specs pass on the runner | `ci_run.txt` | PASS: "124 passed (4.3m)", a superset of the 18 preview tests (see design decisions) |
| 3 | Failure artifacts published (verified) | `ci/failing_run.log`, `ci/failure_artifact/`, `ci/failing_run_trace.log`, `ci/failure_artifact_trace/`, `ci/trace_zip_listing.txt` | PASS: the planted failure (commit 3ffaede, reverted in 36635a1) gave 1 failed / 123 passed. The artifact holds the HTML report, the failed test's screenshot, video, error-context and `trace.zip` (69 entries), plus `e2e-stack.log` |
| 4 | Duration < 20 min, `timeout-minutes` set | `duration.txt`, `ci/green_steps.tsv` | PASS: 13:47:26 → 13:54:34 = 7m08s (first run 9m03s, cold image cache); `timeout-minutes: 20` |
| 5 | Cold local rehearsal (fresh volumes, the workflow's `.env` script) | `local_cold/fix_run1-3.txt` | PASS: 124/124 ×3, ~155 s per run, no retries |
| 6 | Seed midnight fix | `seed_midnight_before_fix.txt` (FAILED), `seed_midnight_after_fix.txt` (OK) | PASS |
| 7 | Backend full suite / ruff | `backend.txt` (764 OK) | PASS |
| 8 | actionlint | `actionlint.txt`, `actionlint_trace.txt` (exit 0) | PASS |

### Design decisions

- **Both projects, not only `chromium-preview`:** the task left `chromium-dev` out because of its known flakiness. Every cause has since been traced and fixed (see the e2e-contracts memory). The full 124-test suite passed ×3 cold, plus three runs on GitHub, so gating only 18 tests would leave most regressions unseen.
- **No migrate/seed step:** the backend service migrates and runs `ensure_admin` on start, and the suite seeds itself through `POST /api/internal/seed/` in `global-setup`.
- **VAPID generated in the job:** without keys the 3 push specs fail. A per-run key pair avoids repository secrets, and the keys mean nothing outside the runner.
- **Traces only in CI:** the config records none. `--trace=retain-on-failure` on the CI command makes the artifact openable in `playwright show-trace` and leaves local runs unchanged. This gap was found during the failure-artifact check: the first artifact had screenshots and video but no trace.
- **Seed fix (found by the cold rehearsal):** in the last local minute, `now + 1 min` is already tomorrow, so "Water cactus" read as upcoming and `offline-mutations.spec.js:37` failed. On a nightly CI run this would have looked like random flakiness.
