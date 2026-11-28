# T220 — vite-plugin-pwa 2 y assets-generator 2

## Context

Plan: [docs/plans/major-dependency-upgrades.md](../plans/major-dependency-upgrades.md). Las versiones mayores nunca son automáticas en Nudge: cada una se prueba a fondo y entra en su propia PR, desde un `main` actualizado.

Es la actualización de mayor riesgo: un service worker defectuoso sigue sirviendo a los usuarios una app vieja o rota, y solo la build de producción lo muestra. `assets-generator` 2 pasa a ser solo ESM.

**Dependencies**: T219.

## Objective

La PWA instala, funciona offline y se actualiza igual que antes.

## Step 1 — Leer la guía de migración

Guía de vite-plugin-pwa 2 y notas de `@vite-pwa/assets-generator` 2. Revisar `injectManifest`, `devOptions`, `frontend/src/sw.js` y la compatibilidad con Vite 8 y Workbox 7.

Anotar en la evidencia (`migration.md`) qué cambios aplican a Nudge y cuáles no, citando la fuente.

## Step 2 — Aplicar la actualización, sola

Crear la rama desde `origin/main` (`chore/upgrade-vite-pwa-2`). No incluir ninguna otra actualización ni limpieza.

Cambiar el rango en `package.json` y actualizar solo estos paquetes con `npm install` en un contenedor `node:24-alpine`. Comprobar con `git diff --stat` que el lockfile no mueve dependencias ajenas. Para recoger los cambios en dev, seguir la memoria «Toolchain and node_modules volumes»: hay **dos** volúmenes (`frontend_node_modules` y `frontend_preview_node_modules`). Paquetes: `vite-plugin-pwa`, `@vite-pwa/assets-generator`.

## Step 3 — Flujos reales

En el stack de producción, con Chromium completo (`channel: 'chromium'`):
- instalación: manifest válido y service worker activo;
- lectura offline tras recargar;
- escritura offline y reenvío;
- **actualización**: un cliente con la versión anterior pasa a la nueva sin quedarse atascado;
- push real al service worker y clic en la notificación;
- CSP estricta sin violaciones;
- `npm run generate-icons` produce los mismos ficheros (comparar con `git diff --stat`);
- Añadir a `docs/tasks/PHONE_QA_PENDING.md` la instalación y actualización en Android.

Si algo falla, diagnosticar la causa (skill `test-discipline`). Si la migración exige más que un cambio acotado, **parar y plantearlo como decisión al usuario**; no forzarla ni relajar tests.

## Step 4 — Puerta común

1. Suites: backend con cobertura, frontend con cobertura, ESLint y Prettier.
2. E2E completo, ambos proyectos, **3 veces seguidas sin reintentos**, con `frontend-preview` reiniciado y sin editar `backend/` durante la ejecución.
3. Imagen de producción **construida y arrancada** en un proyecto aparte. **Nunca `docker push`.** Crear `docs/tasks/evidence/T220/prodcheck.override.yml`:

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
export DOCKER_NUDGE_VERSION=local-T220 NUDGE_HTTP_PORT=5173 PROJECT_NAME=nudge-prodcheck
docker build -t cibrandocampo/nudge-backend:local-T220 ./backend
docker build -t cibrandocampo/nudge-frontend:local-T220 ./frontend
docker compose -p nudge-prodcheck --env-file .env -f docker-compose.yml -f docs/tasks/evidence/T220/prodcheck.override.yml up -d --wait
# …flujos del Step 3 contra http://localhost:5173…
docker compose -p nudge-prodcheck --env-file .env -f docker-compose.yml -f docs/tasks/evidence/T220/prodcheck.override.yml down -v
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
6. `offline-*` y `csp` pasan en el proyecto `chromium-preview`.
7. La prueba de actualización de versión queda registrada con el service worker antes y después.

## Evidence to produce

Guardar en `docs/tasks/evidence/T220/`.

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
| `frontend/vite.config.js`, `frontend/src/sw.js` | MODIFY si la migración lo exige |
| `docs/tasks/PHONE_QA_PENDING.md` | MODIFY |
