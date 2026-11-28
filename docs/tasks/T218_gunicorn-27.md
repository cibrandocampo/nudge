# T218 — gunicorn 27

## Context

Plan: [docs/plans/major-dependency-upgrades.md](../plans/major-dependency-upgrades.md). Las versiones mayores nunca son automáticas en Nudge: cada una se prueba a fondo y entra en su propia PR, desde un `main` actualizado.

gunicorn 27 rechaza con 400 cualquier `Transfer-Encoding` que no termine en `chunked`. Solo se ejecuta en producción, detrás de nginx.

**Dependencies**: T217.

## Objective

El backend de producción sirve todos sus flujos con gunicorn 27.

## Step 1 — Leer la guía de migración

Notas de gunicorn 27, en especial cabeceras, workers y opciones retiradas. Revisar el `CMD` de `backend/Dockerfile` y el `command` de `docker-compose.yml`.

Anotar en la evidencia (`migration.md`) qué cambios aplican a Nudge y cuáles no, citando la fuente.

## Step 2 — Aplicar la actualización, sola

Crear la rama desde `origin/main` (`chore/upgrade-gunicorn-27`). No incluir ninguna otra actualización ni limpieza.

Actualizar el rango en `backend/requirements.in` y regenerar **solo este paquete**. No usar `make lock` tal cual: su `--upgrade` movería todas las dependencias. Ejecutar el mismo comando en `python:3.13-slim`, para `backend` y `dev`, cambiando `--upgrade` por `--upgrade-package gunicorn`. Rango nuevo: `gunicorn~=27.0`.

## Step 3 — Flujos reales

En el stack de producción, a través de nginx:
- inicio de sesión y refresco de token;
- crear y editar con JSON;
- escritura offline y su reenvío al volver la red;
- panel de administración y estáticos;
- petición con `Transfer-Encoding: chunked` aceptada;
- logs sin errores nuevos de workers ni 400 inesperados.

Si algo falla, diagnosticar la causa (skill `test-discipline`). Si la migración exige más que un cambio acotado, **parar y plantearlo como decisión al usuario**; no forzarla ni relajar tests.

## Step 4 — Puerta común

1. Suites: backend con cobertura, frontend con cobertura, ESLint y Prettier.
2. E2E completo, ambos proyectos, **3 veces seguidas sin reintentos**, con `frontend-preview` reiniciado y sin editar `backend/` durante la ejecución.
3. Imagen de producción **construida y arrancada** en un proyecto aparte. **Nunca `docker push`.** Crear `docs/tasks/evidence/T218/prodcheck.override.yml`:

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
export DOCKER_NUDGE_VERSION=local-T218 NUDGE_HTTP_PORT=5173 PROJECT_NAME=nudge-prodcheck
docker build -t cibrandocampo/nudge-backend:local-T218 ./backend
docker build -t cibrandocampo/nudge-frontend:local-T218 ./frontend
docker compose -p nudge-prodcheck --env-file .env -f docker-compose.yml -f docs/tasks/evidence/T218/prodcheck.override.yml up -d --wait
# …flujos del Step 3 contra http://localhost:5173…
docker compose -p nudge-prodcheck --env-file .env -f docker-compose.yml -f docs/tasks/evidence/T218/prodcheck.override.yml down -v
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
6. `grep -c ' 400 '` en los logs de nginx durante los flujos coincide con los 400 provocados a propósito.

## Evidence to produce

Guardar en `docs/tasks/evidence/T218/`.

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
**Branch**: `chore/upgrade-gunicorn-27` (from `origin/main` at `43089e2`)
**Modified files**:
- `backend/requirements.in` — `gunicorn~=26.2` → `gunicorn~=27.0`.
- `backend/requirements.txt` — regenerated with `--upgrade-package gunicorn` only: `gunicorn` 26.2.0 → 27.0.1, nothing else moves (`requirements_diff.txt`).
- `dev/requirements.txt` — regenerated, unchanged.

No change to the Dockerfile `CMD` or the compose `command`: no option they use was removed or renamed.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Release notes reviewed, each change resolved or ruled out | `migration.md` | PASS |
| 2 | Backend `coverage run manage.py test` | `backend.txt` | PASS — `Ran 1220 tests`, `OK` |
| 3 | Frontend `npm run test:coverage` | `unit_coverage.txt` | PASS — 2441 tests, thresholds met |
| 4 | ESLint + Prettier | `lint.txt` | PASS — both exit 0 |
| 5 | E2E full, both projects, ×3, `--retries=0`, traces kept on failure | `e2e_x3.txt` | PASS — 325 ×3, 0 backend reloads, no failure traces |
| 6 | Production stack healthy + Step 3 flows through nginx | `prodcheck.txt`, `prodcheck.override.yml` | PASS — 6/6 healthy; login + refresh; JSON create/edit (stock, routine); offline write queued and replayed in Chromium (`offline_flow.mjs`); admin login + statics; chunked bodies accepted |
| 7 | nginx `' 400 '` count = provoked 400s | `prodcheck.txt` (flow 6) | PASS — 2 = 2 (token without password, stock with empty name) |
| 8 | No worker errors | `prodcheck.txt` (flow 6) | PASS — 0 timeouts/exits/tracebacks, 2 workers booted |
| 9 | `requirements.txt` only moves gunicorn | `requirements_diff.txt` | PASS |

### Design decisions

- **The 27.0 `Transfer-Encoding` break cannot reach gunicorn in Nudge**: nginx answers 501 to a non-chunked `Transfer-Encoding` itself, and de-chunks chunked bodies into `Content-Length`. Verified against gunicorn directly (`raw.py`) and side by side with 26.2.0 from the T217 image: `identity` went from 401 (accepted) to 400 (rejected); a chunked body reaches Django empty under WSGI on both versions, which is why only the nginx path matters.
- **Prodcheck override** as in T216/T217. The offline flow needed the test user on `auth_method=password` (the default is the e-mailed code).
