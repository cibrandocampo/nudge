# T216 — Vitest 5 y coverage-v8 5

## Context

Plan: [docs/plans/major-dependency-upgrades.md](../plans/major-dependency-upgrades.md). Las versiones mayores nunca son automáticas en Nudge: cada una se prueba a fondo y entra en su propia PR, desde un `main` actualizado.

`@vitest/coverage-v8` 5 exige `vitest` 5, por eso la PR de Dependabot falló al instalar. Es la red de seguridad de las siguientes actualizaciones.

**Dependencies**: T215.

## Objective

La suite corre sobre Vitest 5 con el mismo número de tests y sin bajar la cobertura.

## Step 1 — Leer la guía de migración

Guía de migración de Vitest 5: configuración, `vi.fn`/`restoreAllMocks`, fake timers, entorno jsdom y cambios en el cálculo de cobertura.

Anotar en la evidencia (`migration.md`) qué cambios aplican a Nudge y cuáles no, citando la fuente.

## Step 2 — Aplicar la actualización, sola

Crear la rama desde `origin/main` (`chore/upgrade-vitest-5`). No incluir ninguna otra actualización ni limpieza.

Cambiar el rango en `package.json` y actualizar solo estos paquetes con `npm install` en un contenedor `node:24-alpine`. Comprobar con `git diff --stat` que el lockfile no mueve dependencias ajenas. Para recoger los cambios en dev, seguir la memoria «Toolchain and node_modules volumes»: hay **dos** volúmenes (`frontend_node_modules` y `frontend_preview_node_modules`). Paquetes: `vitest`, `@vitest/coverage-v8`.

## Step 3 — Flujos reales

- Número de tests **idéntico** antes y después.
- El guard de `act()` de `src/test/setup.js` sigue fallando ante una actualización fuera de `act` (probarlo con un test temporal, sin dejarlo en el repo).
- Cobertura comparada fichero a fichero: una bajada se explica antes de aceptarla.

Si algo falla, diagnosticar la causa (skill `test-discipline`). Si la migración exige más que un cambio acotado, **parar y plantearlo como decisión al usuario**; no forzarla ni relajar tests.

## Step 4 — Puerta común

1. Suites: backend con cobertura, frontend con cobertura, ESLint y Prettier.
2. E2E completo, ambos proyectos, **3 veces seguidas sin reintentos**, con `frontend-preview` reiniciado y sin editar `backend/` durante la ejecución.
3. Imagen de producción **construida y arrancada** en un proyecto aparte. **Nunca `docker push`.** Crear `docs/tasks/evidence/T216/prodcheck.override.yml`:

```yaml
services:
  backend:
    environment:
      DJANGO_DEBUG: "False"
      DJANGO_ALLOWED_HOSTS: localhost,backend
      CSRF_TRUSTED_ORIGINS: http://localhost:5173
  celery:
    environment:
      DJANGO_DEBUG: "False"
      DJANGO_ALLOWED_HOSTS: localhost,backend
      CSRF_TRUSTED_ORIGINS: http://localhost:5173
  beat:
    environment:
      DJANGO_DEBUG: "False"
      DJANGO_ALLOWED_HOSTS: localhost,backend
      CSRF_TRUSTED_ORIGINS: http://localhost:5173
```

```bash
export DOCKER_NUDGE_VERSION=local-T216 NUDGE_HTTP_PORT=5173 PROJECT_NAME=nudge-prodcheck
docker build -t cibrandocampo/nudge-backend:local-T216 ./backend
docker build -t cibrandocampo/nudge-frontend:local-T216 ./frontend
docker compose -p nudge-prodcheck --env-file .env -f docker-compose.yml -f docs/tasks/evidence/T216/prodcheck.override.yml up -d --wait
# …flujos del Step 3 contra http://localhost:5173…
docker compose -p nudge-prodcheck --env-file .env -f docker-compose.yml -f docs/tasks/evidence/T216/prodcheck.override.yml down -v
```

`down -v` actúa solo sobre el proyecto `nudge-prodcheck`; nunca sobre `nudge-dev`.

## Step 5 — PR

Abrir una PR propia con `/push`, indicando qué se probó. El usuario la mergea antes de empezar la siguiente tarea.

## DoD — Definition of Done

1. Backend: `docker compose --env-file .env -f dev/docker-compose.yml exec -T backend coverage run manage.py test` termina en `OK`.
2. Frontend: `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npm run test:coverage` pasa con los umbrales.
3. `npx eslint src` y `npx prettier --check src` sin errores en el contenedor `frontend`.
4. E2E completo: 3 ejecuciones seguidas con 0 fallos y 0 recargas del backend.
5. Stack de producción: todos los servicios `healthy` y flujos del Step 3 registrados.
6. El número de tests es igual al de `main` y los umbrales de cobertura no se han tocado.

## Evidence to produce

Guardar en `docs/tasks/evidence/T216/`.

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Migración | Lectura del Step 1 | `migration.md` | Cada cambio aplicable resuelto o descartado con motivo |
| 2 | Backend | `docker compose --env-file .env -f dev/docker-compose.yml exec -T backend coverage run manage.py test 2>&1` | `backend.txt` | `OK` |
| 3 | Frontend | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npm run test:coverage 2>&1` | `unit_coverage.txt` | 0 fallos, umbrales OK |
| 4 | E2E ×3 | `for i in 1 2 3; do docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me nudge-e2e npx playwright test --retries=0; done` | `e2e_x3.txt` | 3 ejecuciones, 0 fallos |
| 5 | Producción | `docker compose -p nudge-prodcheck … ps` y flujos del Step 3 | `prodcheck.txt` | Servicios `healthy`, cada flujo con su resultado |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/package.json`, `frontend/package-lock.json` | MODIFY |
| `frontend/vite.config.js` o configuración de Vitest | MODIFY si la migración lo exige |
| `frontend/src/test/setup.js` | MODIFY si la migración lo exige |

## Execution evidence

**Date**: 2026-11-24
**Branch**: `chore/upgrade-vitest-5` (from `origin/main` at `bab8675`)
**Modified files**:
- `frontend/package.json` — `vitest` and `@vitest/coverage-v8` `~4.1` → `~5.1` (5.1.1).
- `frontend/package-lock.json` — only Vitest's tree moves: `istanbul-lib-*`/`istanbul-reports` → `@vitest/istanbul-lib-*`, `tinybench` 6, `obug` 3, `why-is-node-running` 3, internal `@vitest/*` packages folded in. No unrelated dependency changes (`lockfile_diff.txt`).
- `frontend/src/components/__tests__/PendingBadge.test.jsx` — fixes a timing race in one test (see below).

`vitest.config.js` and `src/test/setup.js` needed no change; thresholds untouched.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Migration guide reviewed, each change resolved or ruled out | `migration.md` | PASS |
| 2 | Backend `coverage run manage.py test` | `backend.txt` | PASS — `Ran 1220 tests`, `OK` |
| 3 | Frontend `npm run test:coverage`, thresholds | `unit_coverage.txt` | PASS — 126 files, 2441 tests, 99.13/97.62/99.07/99.68 |
| 4 | Same test count as `main` | `baseline_main_unit.txt` vs `unit_coverage.txt` | PASS — 2441 = 2441 |
| 5 | Coverage per file vs `main` | `coverage_diff.txt` | PASS — same 224 files, 0 differences |
| 6 | `act()` guard still fails an update outside act | `act_guard.txt` | PASS — temp test failed «State update(s) outside act() in: Late» (deleted) |
| 7 | ESLint + Prettier | `lint.txt` | PASS — both exit 0 |
| 8 | Unit suite ×3 back to back | `unit_x3.txt` | PASS — 2441/2441 ×3 |
| 9 | E2E full, both projects, ×3, `--retries=0` | `e2e_x3.txt` | PASS — 325 passed ×3, 0 backend reloads |
| 10 | Production stack healthy + flows | `prodcheck.txt`, `prodcheck.override.yml` | PASS — 6/6 healthy, all flows as expected |
| 11 | PendingBadge race reproduced and fixed | `pendingbadge_race_repro.txt` | PASS — old 3/3 fail, fixed 3/3 pass |

### Design decisions

- **PendingBadge race (test, not app)**: on Vitest 5 one test failed the act guard on `MemoryRouter` in 2 of ~20 full runs. The badge unmounts when the queue empties and `useOverlay` pops its history entry from a passive effect that React's Scheduler runs via `setImmediate`; RTL's `waitFor` resolves on the DOM change and turns act back on after a `setTimeout(0)`, which Node runs first if ≥1 ms elapsed. Reproduced deterministically by making `setImmediate` busy-wait 3 ms. Fix: an opt-in `OverlayDepth` probe; the test asserts depth 1 after opening the panel and waits for 0 after the badge leaves. The three discard tests did not fail under the same simulation and were left alone.
- **`clearMocks: true` kept** (new Vitest 5 default): it can only make positive call assertions stricter; the suite is green, so nothing depended on history leaking between tests.
- **Prodcheck override** (as in T215): `--concurrency 4` on celery (20-CPU host → 20 forks OOM-killed under 512M) and the frontend healthcheck on `127.0.0.1` (`localhost` → `::1`, nginx listens IPv4 only). `DATA_PATH` exported to an empty scratch dir: the default `./data` bind mount holds an old PostgreSQL 16 cluster that PG 17 refuses; it was left untouched (`PG_VERSION` 16, `pg_control` unchanged 2026-05-02). The three are pre-existing production-config issues, reported to the user, not changed in this PR.
