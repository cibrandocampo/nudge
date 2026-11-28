# T217 — redis-py 8

## Context

Plan: [docs/plans/major-dependency-upgrades.md](../plans/major-dependency-upgrades.md). Las versiones mayores nunca son automáticas en Nudge: cada una se prueba a fondo y entra en su propia PR, desde un `main` actualizado.

Celery usa redis-py como cliente del broker a través de kombu, que admite `redis<9`. El servidor Redis no cambia.

**Dependencies**: T216.

## Objective

Celery funciona con redis-py 8 en desarrollo y producción.

## Step 1 — Leer la guía de migración

Notas de redis-py 7 y 8: RESP3 por defecto, reintentos, timeouts y parámetros de conexión, y compatibilidad declarada por kombu.

Anotar en la evidencia (`migration.md`) qué cambios aplican a Nudge y cuáles no, citando la fuente.

## Step 2 — Aplicar la actualización, sola

Crear la rama desde `origin/main` (`chore/upgrade-redis-py-8`). No incluir ninguna otra actualización ni limpieza.

Actualizar el rango en `backend/requirements.in` y regenerar **solo este paquete**. No usar `make lock` tal cual: su `--upgrade` movería todas las dependencias. Ejecutar el mismo comando en `python:3.13-slim`, para `backend` y `dev`, cambiando `--upgrade` por `--upgrade-package redis`. Rango nuevo: `redis~=8.1`, actualizando el comentario de `requirements.in`.

## Step 3 — Flujos reales

En el stack de producción:
- worker y beat arrancan y se conectan al broker;
- una tarea programada se ejecuta;
- una notificación push se encola y se entrega (endpoint de prueba);
- reiniciar el contenedor Redis: worker y beat se reconectan sin intervención y la siguiente tarea corre.

Si algo falla, diagnosticar la causa (skill `test-discipline`). Si la migración exige más que un cambio acotado, **parar y plantearlo como decisión al usuario**; no forzarla ni relajar tests.

## Step 4 — Puerta común

1. Suites: backend con cobertura, frontend con cobertura, ESLint y Prettier.
2. E2E completo, ambos proyectos, **3 veces seguidas sin reintentos**, con `frontend-preview` reiniciado y sin editar `backend/` durante la ejecución.
3. Imagen de producción **construida y arrancada** en un proyecto aparte. **Nunca `docker push`.** Crear `docs/tasks/evidence/T217/prodcheck.override.yml`:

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
export DOCKER_NUDGE_VERSION=local-T217 NUDGE_HTTP_PORT=5173 PROJECT_NAME=nudge-prodcheck
docker build -t cibrandocampo/nudge-backend:local-T217 ./backend
docker build -t cibrandocampo/nudge-frontend:local-T217 ./frontend
docker compose -p nudge-prodcheck --env-file .env -f docker-compose.yml -f docs/tasks/evidence/T217/prodcheck.override.yml up -d --wait
# …flujos del Step 3 contra http://localhost:5173…
docker compose -p nudge-prodcheck --env-file .env -f docker-compose.yml -f docs/tasks/evidence/T217/prodcheck.override.yml down -v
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
6. `git diff origin/main -- backend/requirements.txt` solo cambia `redis` y lo que su versión arrastre, justificado en `migration.md`.

## Evidence to produce

Guardar en `docs/tasks/evidence/T217/`.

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
| `backend/requirements.in`, `backend/requirements.txt` | MODIFY |
| `dev/requirements.txt` | MODIFY |

## Execution evidence

**Date**: 2026-11-24
**Branch**: `chore/upgrade-redis-py-8` (from `origin/main` at `22e91b2`)
**Modified files**:
- `backend/requirements.in` — `redis~=6.4` → `redis~=8.1`, comment updated (RESP3 and 5 s defaults checked).
- `backend/requirements.txt` — regenerated with `--upgrade-package redis` only: `redis` 6.4.0 → 8.2.0, nothing else moves (`requirements_diff.txt`).
- `dev/requirements.txt` — regenerated, unchanged (it does not contain redis).

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Migration notes reviewed, each change resolved or ruled out | `migration.md` | PASS |
| 2 | Backend `coverage run manage.py test` | `backend.txt` | PASS — `Ran 1220 tests`, `OK` |
| 3 | Frontend `npm run test:coverage` | `unit_coverage.txt` | PASS — 2441 tests, 99.13/97.62/99.07/99.68 |
| 4 | ESLint + Prettier | `lint.txt` | PASS — both exit 0 |
| 5 | Live Celery connection parameters on redis-py 8 | `connparams.txt` | PASS — broker `socket_timeout None` (explicit, 5 s default not applied), RESP3 negotiated, backend 120 s |
| 6 | E2E full, both projects, ×3, `--retries=0` | `e2e_x3.txt` | PASS — 325 ×3, 0 backend reloads, Redis 8.12.0 |
| 7 | Production stack + Step 3 flows | `prodcheck.txt`, `prodcheck.override.yml` | PASS — 6/6 healthy; worker/beat connect; beat task runs; queued push delivered and decrypted; Redis recreate and restart → reconnection without restarts, next tasks run |
| 8 | `requirements.txt` only moves `redis` | `requirements_diff.txt` | PASS |

### Design decisions

- **No Celery transport options added.** redis-py 8's 5 s socket timeouts would break long BRPOP waits, but kombu passes `socket_timeout=None` explicitly and the default only applies when omitted; verified on the live pool. RESP3 (now negotiated) is handled by kombu 5.7 and exercised by `inspect ping`, BRPOP consumption, ETA tasks and the result backend.
- **Redis server image**: the compose files already follow the latest of the current major (`redis:8-alpine` → 8.12.0, no 9.x exists); the locally cached image was 8.10.3 and was pulled. Production servers only get it on `docker compose pull`.
- **E2E first attempt**: run 2 of the first ×3 had one failure, `overlay-back › opening and closing an overlay keeps the inventory scroll` (scrollY 362, expected 300). Not reproduced in 30 isolated repeats nor 8 repeats of the whole file (134 runs); scroll restoration, the swipe hint, focus return and the reachability notice were ruled out by reading the code. That attempt kept no trace (`e2e_x3_attempt1.txt`); the repeated ×3 with traces retained on failure was clean. Recorded as an open, frontend-only flake, not touched by this change (no Celery/Redis path in that test).
- **Prodcheck override** as in T216 (celery `--concurrency 4`, frontend healthcheck on `127.0.0.1`, `DATA_PATH` to a scratch dir). The push flow used a throwaway receiver on the prodcheck network that generates the subscription keys and decrypts what it gets.
- **Worker logs show no lifecycle lines** («Connected», «ready», task received/succeeded) in dev or production, with redis-py 6.4 as well as 8.2: a logging-configuration matter, reported to the user; task execution is evidenced with `inspect stats`.
