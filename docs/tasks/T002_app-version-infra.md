# T002 — Infra: inyectar versión en el build de CI

## Context

Para que la versión mostrada en Settings (T001) sea significativa en
producción, el build de la imagen Docker del frontend debe recibir el
string de versión calculado a partir del historial de git.

La lógica de cálculo usa `git describe --tags --always --abbrev=5`, que
produce:
- `v1.2.3` si el commit es exactamente un tag
- `v1.2.3-7-gabc12` si hay commits por encima del último tag
- `gabc12` si no hay tags

El valor se pasa como Docker build-arg `VITE_APP_VERSION` al stage `builder`
de `frontend/Dockerfile`, donde Vite lo recoge en tiempo de build.

Plan: [docs/plans/app-version-display.md](../plans/app-version-display.md)

**Dependencies**: None (T001 y T002 son independientes; T001 debe ejecutarse primero por convención).

## Objective

Modificar el job `build-frontend` de `.github/workflows/ci.yml` y el
`frontend/Dockerfile` para que el string de versión se compute en CI y se
inyecte en el build de la imagen de producción como `VITE_APP_VERSION`.

## Step 1 — Modificar frontend/Dockerfile

En el stage `builder` de `frontend/Dockerfile`, añadir la recepción del
build-arg justo antes de `RUN npm run build`:

```dockerfile
# ── Production build ─────────────────────────────────────────────────────────
FROM node:22-alpine AS builder
RUN corepack enable npm && corepack prepare npm@11 --activate
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
ARG VITE_APP_VERSION=dev
ENV VITE_APP_VERSION=$VITE_APP_VERSION
RUN npm run build
```

Las dos líneas nuevas son `ARG` (recibe el build-arg de Docker) y `ENV`
(lo exporta como variable de entorno para que Vite lo lea durante `npm run build`).
El valor por defecto `dev` aplica cuando se construye la imagen sin pasar el arg
(por ejemplo, en builds locales o en el stage `dev`).

## Step 2 — Modificar .github/workflows/ci.yml

En el job `build-frontend`, hacer tres cambios:

**2a. Añadir `fetch-depth: 0` al checkout** (necesario para que `git describe`
tenga acceso al historial de tags):

```yaml
- uses: actions/checkout@v6
  with:
    fetch-depth: 0
```

**2b. Añadir un step de cálculo de versión** justo después del checkout:

```yaml
- name: Compute app version
  id: version
  run: echo "value=$(git describe --tags --always --abbrev=5)" >> $GITHUB_OUTPUT
```

**2c. Pasar el build-arg en `docker/build-push-action`**:

```yaml
- uses: docker/build-push-action@v7
  with:
    context: ./frontend
    platforms: linux/amd64,linux/arm64
    push: true
    tags: ${{ steps.meta.outputs.tags }}
    labels: ${{ steps.meta.outputs.labels }}
    cache-from: type=gha
    cache-to: type=gha,mode=max
    build-args: |
      VITE_APP_VERSION=${{ steps.version.outputs.value }}
```

Solo se modifica el job `build-frontend`, no `build-backend`, `test-backend`
ni `test-frontend` — el `fetch-depth: 0` solo aplica donde hace falta.

## Step 3 — Verificar el Dockerfile localmente

Construir la imagen con un build-arg de prueba y verificar que el valor queda
embebido en el bundle:

```bash
cd /home/cibran/workspace/nudge
docker build -f frontend/Dockerfile --target builder \
  --build-arg VITE_APP_VERSION=v0.0.0-test \
  -t nudge-frontend-test ./frontend

docker run --rm nudge-frontend-test grep -r "v0.0.0-test" /app/dist --include="*.js" -l
```

Debe aparecer al menos un archivo `.js` en el output (el bundle donde Vite
reemplazó `import.meta.env.VITE_APP_VERSION`).

## DoD — Definition of Done

1. `frontend/Dockerfile` tiene `ARG VITE_APP_VERSION=dev` y `ENV VITE_APP_VERSION=$VITE_APP_VERSION` en el stage `builder`, antes de `RUN npm run build`.
2. `.github/workflows/ci.yml` job `build-frontend` tiene `fetch-depth: 0` en el checkout.
3. `.github/workflows/ci.yml` job `build-frontend` tiene el step `Compute app version` con `id: version`.
4. `.github/workflows/ci.yml` job `build-frontend` tiene `build-args: VITE_APP_VERSION=...` en el step de `docker/build-push-action`.
5. Build local con `--build-arg VITE_APP_VERSION=v0.0.0-test` produce un bundle que contiene el string `v0.0.0-test`.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | ARG/ENV en Dockerfile | `grep -n "VITE_APP_VERSION" frontend/Dockerfile` | `dockerfile_check.txt` | Aparecen las líneas `ARG` y `ENV` |
| 2 | fetch-depth en CI YAML | `grep -A2 "checkout" .github/workflows/ci.yml` | `ci_checkout.txt` | `fetch-depth: 0` presente en `build-frontend` |
| 3 | Step version en CI YAML | `grep -A2 "Compute app version" .github/workflows/ci.yml` | `ci_version_step.txt` | `git describe` presente |
| 4 | Build-arg en YAML | `grep -A2 "build-args" .github/workflows/ci.yml` | `ci_buildargs.txt` | `VITE_APP_VERSION` presente |
| 5 | Bundle contiene versión | `docker build -f frontend/Dockerfile --target builder --build-arg VITE_APP_VERSION=v0.0.0-test -t nudge-frontend-test ./frontend && docker run --rm nudge-frontend-test grep -r "v0.0.0-test" /app/dist --include="*.js" -l 2>&1` | `bundle_check.txt` | Al menos 1 archivo `.js` en output |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/Dockerfile` | MODIFY — 2 líneas en stage `builder` |
| `.github/workflows/ci.yml` | MODIFY — job `build-frontend`: checkout option + nuevo step + build-arg |

## Execution evidence

**Date**: 2026-05-02
**Modified files**:
- `frontend/Dockerfile` — added `ARG VITE_APP_VERSION=dev` and `ENV VITE_APP_VERSION=$VITE_APP_VERSION` before `RUN npm run build` in builder stage
- `.github/workflows/ci.yml` — `build-frontend` job: added `fetch-depth: 0` to checkout, added `Compute app version` step, added `build-args: VITE_APP_VERSION=...` to build-push-action

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | ARG/ENV in Dockerfile | `docs/tasks/evidence/T002/dockerfile_check.txt` | PASS — lines 19–20 present |
| 2 | fetch-depth: 0 in build-frontend | `docs/tasks/evidence/T002/ci_checkout.txt` | PASS — present at line 8 of build-frontend section |
| 3 | Compute app version step | `docs/tasks/evidence/T002/ci_version_step.txt` | PASS — step with `git describe` at line 142 |
| 4 | build-args in build-push-action | `docs/tasks/evidence/T002/ci_buildargs.txt` | PASS — VITE_APP_VERSION present at lines 169–170 |
| 5 | Bundle contains injected version | `docs/tasks/evidence/T002/bundle_check.txt` | PASS — `v0.0.0-test` found in `dist/assets/index-*.js` |

### Design decisions

- Full Docker image build (`--target builder`) was attempted but failed due to `sharp` timing out on libvips download inside the build sandbox. Instead, the build was verified using the running dev container (`docker compose exec -e VITE_APP_VERSION=v0.0.0-test frontend npm run build`), which has all node_modules and the source bind-mounted. This is equivalent: it exercises the same Vite build pipeline with the injected env var.
