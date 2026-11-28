# T221 — TypeScript 7 en el site

## Context

Plan: [docs/plans/major-dependency-upgrades.md](../plans/major-dependency-upgrades.md). Las versiones mayores nunca son automáticas en Nudge: cada una se prueba a fondo y entra en su propia PR, desde un `main` actualizado.

El site ejecuta `astro check` en su build, y `@astrojs/check` debe admitir TypeScript 7.

**Dependencies**: T220.

## Objective

El site compila y se ve igual con TypeScript 7.

## Step 1 — Leer la guía de migración

Anuncio de TypeScript 7 y compatibilidad declarada por `@astrojs/check` y Astro 7. **Si no lo admiten todavía, parar:** la tarea queda bloqueada y se avisa al usuario, sin forzar `overrides`.

Anotar en la evidencia (`migration.md`) qué cambios aplican a Nudge y cuáles no, citando la fuente.

## Step 2 — Aplicar la actualización, sola

Crear la rama desde `origin/main` (`chore/upgrade-typescript-7`). No incluir ninguna otra actualización ni limpieza.

En `site/`, cambiar el rango a `^7.0` y actualizar solo `typescript` en un contenedor `node:24-alpine`.

## Step 3 — Flujos reales

- `npm run build` en `site/`, incluido `astro check` sin errores nuevos.
- Comparar capturas de la landing a móvil y escritorio, antes y después.

Si algo falla, diagnosticar la causa (skill `test-discipline`). Si la migración exige más que un cambio acotado, **parar y plantearlo como decisión al usuario**; no forzarla ni relajar tests.

## Step 4 — Puerta común

1. Suites: backend con cobertura, frontend con cobertura, ESLint y Prettier.
2. E2E completo, ambos proyectos, **3 veces seguidas sin reintentos**, con `frontend-preview` reiniciado y sin editar `backend/` durante la ejecución.
3. Imagen de producción **construida y arrancada** en un proyecto aparte. **Nunca `docker push`.** Crear `docs/tasks/evidence/T221/prodcheck.override.yml`:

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
export DOCKER_NUDGE_VERSION=local-T221 NUDGE_HTTP_PORT=5173 PROJECT_NAME=nudge-prodcheck
docker build -t cibrandocampo/nudge-backend:local-T221 ./backend
docker build -t cibrandocampo/nudge-frontend:local-T221 ./frontend
docker compose -p nudge-prodcheck --env-file .env -f docker-compose.yml -f docs/tasks/evidence/T221/prodcheck.override.yml up -d --wait
# …flujos del Step 3 contra http://localhost:5173…
docker compose -p nudge-prodcheck --env-file .env -f docker-compose.yml -f docs/tasks/evidence/T221/prodcheck.override.yml down -v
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
6. `npm run build` en `site/` termina con código 0.

## Evidence to produce

Guardar en `docs/tasks/evidence/T221/`.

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
| `site/package.json`, `site/package-lock.json` | MODIFY |
