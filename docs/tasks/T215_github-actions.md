# T215 — GitHub Actions: checkout 7, setup-python 7, setup-node 7, codecov 7

## Context

Plan: [docs/plans/major-dependency-upgrades.md](../plans/major-dependency-upgrades.md). Las versiones mayores nunca son automáticas en Nudge: cada una se prueba a fondo y entra en su propia PR, desde un `main` actualizado.

Afecta al propio CI, al rebuild semanal, al despliegue del site y a la subida de cobertura.

**Dependencies**: None (requiere #142 y #145 mergeadas).

## Objective

Los workflows usan las versiones mayores nuevas y hacen exactamente lo mismo que antes.

## Step 1 — Leer la guía de migración

Notas de versión de `actions/checkout`, `actions/setup-python`, `actions/setup-node` y `codecov/codecov-action`, en especial Node 24 en los runners, los valores por defecto de checkout y la autenticación de Codecov v6/v7.

Anotar en la evidencia (`migration.md`) qué cambios aplican a Nudge y cuáles no, citando la fuente.

## Step 2 — Aplicar la actualización, sola

Crear la rama desde `origin/main` (`chore/upgrade-github-actions`). No incluir ninguna otra actualización ni limpieza.

Actualizar esas cuatro acciones en `.github/workflows/*.yml`. No tocar las de Docker ni las demás.

## Step 3 — Flujos reales

- CI completo en la PR, comparado con la última ejecución de `main`: **mismos jobs, mismo número de tests y cobertura subida**.
- `site-deploy` y `sync-disposable-email-domains`: revisar su YAML y sus entradas.
- **No lanzar `weekly-rebuild`:** publica imágenes en Docker Hub. Validar solo su sintaxis.
- `site-deploy` publica el site: **no lanzarlo** manualmente desde la rama.

Si algo falla, diagnosticar la causa (skill `test-discipline`). Si la migración exige más que un cambio acotado, **parar y plantearlo como decisión al usuario**; no forzarla ni relajar tests.

## Step 4 — Puerta común

1. Suites: backend con cobertura, frontend con cobertura, ESLint y Prettier.
2. E2E completo, ambos proyectos, **3 veces seguidas sin reintentos**, con `frontend-preview` reiniciado y sin editar `backend/` durante la ejecución.
3. Imagen de producción **construida y arrancada** en un proyecto aparte. **Nunca `docker push`.** Crear `docs/tasks/evidence/T215/prodcheck.override.yml`:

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
export DOCKER_NUDGE_VERSION=local-T215 NUDGE_HTTP_PORT=5173 PROJECT_NAME=nudge-prodcheck
docker build -t cibrandocampo/nudge-backend:local-T215 ./backend
docker build -t cibrandocampo/nudge-frontend:local-T215 ./frontend
docker compose -p nudge-prodcheck --env-file .env -f docker-compose.yml -f docs/tasks/evidence/T215/prodcheck.override.yml up -d --wait
# …flujos del Step 3 contra http://localhost:5173…
docker compose -p nudge-prodcheck --env-file .env -f docker-compose.yml -f docs/tasks/evidence/T215/prodcheck.override.yml down -v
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
6. `git grep -nE 'actions/(checkout|setup-python|setup-node)@v[56]|codecov-action@v5' -- .github/workflows` no devuelve nada.
7. El CI de la PR tiene los mismos jobs que el de `main` y Codecov publica su informe.

## Evidence to produce

Guardar en `docs/tasks/evidence/T215/`.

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
| `.github/workflows/*.yml` | MODIFY |
