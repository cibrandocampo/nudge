# Dependency upgrades — bring every non-LTS dependency to latest

## Context

A 2026-06-26 dependency audit (run live with `npm outdated`, `pip list
--outdated`, `npm audit`) showed the backend is healthy (Django **5.2
LTS**, patched) but the frontend and the Astro landing site have drifted
several **major** versions behind:

- **Frontend runtime**: React 18→19, react-router 6→7, i18next 23→26,
  lucide 0→1, uuid 9→14.
- **Frontend toolchain**: Vite 5→8, Vitest 2→4, vite-plugin-pwa 0.20→1.x,
  @vitejs/plugin-react 4→6, jsdom 25→29, ESLint 9→10.
- **Site**: Astro 4→7, Tailwind 3→4 (CSS-first rewrite + `@astrojs/tailwind`
  deprecated), TypeScript 5→6.
- **e2e**: `@playwright/test` 1.58 pinned while the Docker base image is
  1.59.1 (mismatch); latest 1.61.1.

Security: `npm audit` reports 27 advisories, but **only 3 are in runtime
deps** (the other 24 are devDependencies that never ship). A safe in-range
`npm update` already landed (fixed the react-router advisory → 6.30.4,
1286 unit tests green), leaving **1 runtime advisory** (uuid). The 24
devDep advisories are cleared by upgrading the build/test toolchain.

This plan brings every dependency **without an LTS cadence** up to its
latest stable, while **keeping the LTS lines** (Django 5.2, Node LTS,
PostgreSQL 17) where staying put is the responsible choice.

## Decisions confirmed with user

| Topic | Decision |
|-------|----------|
| LTS lines | **Keep** Django 5.2 LTS, Node on an LTS, PostgreSQL 17. Update everything **without** an LTS cadence to latest stable. |
| Landing site (Astro) | **Included** — Astro 4→7, Tailwind 3→4, TS 5→6. |
| Docker base images / infra | **Included** — base images + compose pins reviewed and bumped. |
| Delivery | **Staged**: one PR per area, each gated on its own suite green before the next. |

## Design proposal

A **staged, area-by-area upgrade**. Each phase is an independent branch/PR
that must leave its suite deterministically green before the next starts,
so any regression is trivially bisected to a single area. No big-bang.

Guiding rules:

1. **Keep LTS**: Django stays on `~=5.2` (security-patched only); the
   backend Python base stays **3.13** because Django 5.2 supports up to
   3.13. Node base moves to the **newest LTS** (24-alpine) because Vite 8 /
   Vitest 4 require a modern Node and 24 is LTS since Oct 2025.
2. **Latest for everything else**: bump the version pins in each manifest
   to the current stable and regenerate lockfiles.
3. **Prefer removing a dependency over upgrading it** when a native API
   exists — specifically, drop `uuid` in favour of `crypto.randomUUID()`,
   which the codebase already uses with a secure-context fallback
   (`StockFormPage.jsx`). This closes the last runtime advisory **and**
   removes a dependency.
4. **The E2E suite (incl. the offline/preview project) is the gate** for
   the Vite / vite-plugin-pwa upgrade, since those drive the Service
   Worker precache and offline behaviour.

### Per-area target versions (current → target)

**Backend** (`backend/requirements.txt`, `dev/requirements.txt`) — keep Django:
- django `~=5.2` → **keep** (latest 5.2.x patch)
- djangorestframework `~=3.16`, django-cors-headers `~=4.3`, whitenoise
  `~=6.11`, celery[redis] `~=5.5`, pywebpush `~=2.0`,
  djangorestframework-simplejwt `~=5.5`, django-environ `~=0.11`,
  drf-flex-fields `~=1.0` → bump each pin to current stable
- gunicorn `~=23.0` → **26.x**
- redis (redis-py) `~=5.0` → **8.x** (align with the Redis 8 server)
- psycopg2-binary `~=2.9` → keep on 2.9 (psycopg3 migration is **out of
  scope** — see Open decisions)
- dev tools: ruff, coverage → latest

**Frontend runtime** (`frontend/package.json`):
- react / react-dom `18.3` → **19.x**
- react-router-dom `6.30` → **7.x**
- i18next `23.16` → **26.x**, i18next-browser-languagedetector `7.2` →
  **8.x**, react-i18next `14.1` → **17.x**
- lucide-react `0.575` → **1.x**
- @tanstack/* `5.62` → **5.x latest**
- uuid `9.0` → **removed** (replace with `crypto.randomUUID()`)
- workbox-* `7.4` → latest (in lockstep with vite-plugin-pwa)

**Frontend toolchain** (`frontend/package.json` devDeps + configs):
- vite `5.4` → **8.x**, @vitejs/plugin-react `4.7` → **6.x**
- vitest + @vitest/coverage-v8 `2.1` → **4.x**
- vite-plugin-pwa `0.20` → **1.x**, @vite-pwa/assets-generator `0.2` → **1.x**
- jsdom `25` → **29.x**
- eslint + @eslint/js `9.17` → **10.x**, eslint plugins → latest
- @testing-library/* , msw `2.7` → **2.x latest**, fake-indexeddb, globals,
  prettier → latest

**e2e** (`e2e/package.json`, `e2e/Dockerfile`):
- @playwright/test `1.58` → **1.61.x**, and bump the base image
  `mcr.microsoft.com/playwright:v1.59.1-jammy` → matching `v1.61.x`

**Site** (`site/package.json`, `site/astro.config.mjs`,
`site/tailwind.config.mjs`):
- astro `4.16` → **7.x**
- tailwindcss `3.4` → **4.x** — migrate from `@astrojs/tailwind` (deprecated)
  to **`@tailwindcss/vite`**, move config from `tailwind.config.mjs` to the
  CSS-first `@theme` directive in `global.css`
- typescript `5.7` → **6.x**, @astrojs/check → latest

**Infra** (`backend/Dockerfile`, `frontend/Dockerfile`, `dev/docker-compose.yml`,
`docker-compose.yml`, `.env`):
- node base `22-alpine` → **24-alpine** (newest LTS)
- python base `3.13-slim` → **keep 3.13** (Django 5.2 ceiling)
- postgres `17-alpine` → keep; redis `8-alpine` → keep; nginx:alpine,
  mailpit:latest → keep
- align `DOCKER_*_VERSION` defaults in `.env`/compose with the above

## Scope

### What is included
- All package manifests: backend (`requirements.txt` + dev), frontend,
  e2e, site.
- All non-Django runtime + dev/tooling dependencies → latest stable.
- Tailwind 3→4 config migration (`@astrojs/tailwind` → `@tailwindcss/vite`).
- Removing `uuid` in favour of native `crypto.randomUUID()`.
- Docker base images + compose pins (Node 24, Playwright 1.61).
- Lockfile regeneration for every project.

### What is NOT included
- **Django 6.0** — stays on 5.2 LTS.
- **Python 3.14** — stays on 3.13 (Django 5.2 ceiling).
- **psycopg2 → psycopg3** migration (separate, larger change).
- **PostgreSQL 17→18 / Redis major** server bumps — already on supported
  majors; no upgrade needed.
- Any feature/behaviour change — this is a maintenance upgrade only.

## Affected layers

| Layer | Impact |
|-------|--------|
| Backend (Django/DRF) | requirements.txt pins bumped (Django kept); rebuild image. Low risk — minor/patch within supported majors except gunicorn 23→26 and redis-py 5→8. |
| Frontend (React/Vite) | Largest blast radius: React 19, Vite 8, Vitest 4, react-router 7, i18next 26, PWA plugin 1.x. Config rewrites in vite/vitest/eslint. uuid removed. |
| Celery/Redis | celery 5.5 latest + redis-py 8 (client). Server image unchanged. |
| Infrastructure (Docker) | Node base 24-alpine; Playwright base 1.61; compose `DOCKER_*_VERSION` defaults. |
| Database (PostgreSQL) | None — PG 17 retained, no migration. |
| Site (Astro) | Astro 7 + Tailwind 4 config migration + TS 6 — independent from the app. |

## Implementation order

Backend first, then the app toolchain/runtime, then e2e, then site, then
infra — each its own PR, each gated on a green suite.

1. **Backend deps** (keep Django): bump `requirements.txt` + `dev/requirements.txt`,
   rebuild backend image. Gate: `manage.py test` green.
2. **Frontend non-breaking minors**: @tanstack, msw, @testing-library,
   lucide, workbox, prettier, eslint plugins, fake-indexeddb, globals.
   Gate: `vitest run` green.
3. **Frontend toolchain majors**: Node base 24-alpine, Vite 8,
   @vitejs/plugin-react 6, Vitest 4 + coverage, vite-plugin-pwa 1.x +
   assets-generator 1.x, jsdom 29, ESLint 10. Adjust vite/vitest/eslint
   configs. Gate: `vitest run` **and** the E2E offline/preview project
   (SW precache) green.
4. **Frontend runtime majors**: React 19 + react-dom, react-router 7,
   i18next 26 / react-i18next 17 / language-detector 8, drop `uuid`
   (`crypto.randomUUID()`). Gate: full `vitest run` + full E2E suite.
5. **e2e / Playwright**: bump `@playwright/test` 1.61 + base image; rebuild
   `nudge-e2e`. Gate: full E2E suite (dev + preview) green, 3× no retries.
6. **Site**: Astro 7, Tailwind 4 (`@tailwindcss/vite` + `@theme`), TS 6.
   Gate: `astro build` clean + visual spot-check of the landing.
7. **Infra sweep**: finalise compose `DOCKER_*_VERSION` defaults, confirm
   the full stack boots and both suites pass end-to-end.

## Critical files

| File | Changes |
|------|---------|
| `backend/requirements.txt`, `dev/requirements.txt` | Bump non-Django pins; keep `django~=5.2`. |
| `backend/Dockerfile` | Keep `python:3.13-slim` (pin latest patch). |
| `frontend/package.json` + `package-lock.json` | Bump all deps/devDeps; remove `uuid`; regenerate lockfile. |
| `frontend/vite.config.js` | Vite 8 + vite-plugin-pwa 1.x API/option changes (injectManifest custom SW must keep working). |
| `frontend/vitest.config.js` | Vitest 4 config changes. |
| `frontend/eslint.config.js` | ESLint 10 flat-config + plugin updates. |
| `frontend/Dockerfile` | `node:22-alpine` → `node:24-alpine` (builder + dev stages). |
| `frontend/src/api/client.js`, `src/components/ConflictOrchestrator.jsx` | Replace `import { v4 } from 'uuid'` with `crypto.randomUUID()`. |
| `e2e/package.json`, `e2e/Dockerfile` | Playwright 1.61 (package + base image). |
| `site/package.json` | Astro 7, Tailwind 4, `@tailwindcss/vite`, TS 6. |
| `site/astro.config.mjs`, `site/tailwind.config.mjs`, `site/src/styles/global.css` | Tailwind 4 migration (drop `@astrojs/tailwind`, CSS-first `@theme`). |
| `dev/docker-compose.yml`, `docker-compose.yml`, `.env` | `DOCKER_*_VERSION` defaults / base image pins. |

## Risks and considerations

- **React 19**: breaking ref/`forwardRef`, StrictMode double-invoke, removed
  legacy APIs. Audit components + test mocks; TanStack Query / react-i18next /
  react-router must all be on React-19-compatible majors (they are at the
  targets here).
- **Vite 8 + vite-plugin-pwa 1.x**: the custom `injectManifest` Service
  Worker and the `__WB_MANIFEST` precache are central to the offline E2E
  story (T069). The preview/offline project is the hard gate.
- **Vitest 4**: two majors — config + some matcher/coverage changes; the
  1286-test suite must stay green and the existing `act()` warnings must
  not become errors.
- **react-router 7**: data-router migration; verify loaders/actions usage
  (the app uses a classic `<Routes>` tree — low but non-zero risk).
- **i18next 26 / react-i18next 17**: init signature + TS types; 3 locale
  files must keep resolving; pluralization (`_one/_other`) unchanged.
- **Tailwind 4**: CSS-first config is a real rewrite; the landing's visual
  result must be spot-checked. `@astrojs/tailwind` is deprecated — the
  integration swap is mandatory, not optional.
- **Node 24 base**: rebuilding `nudge-e2e`, frontend dev + builder images;
  confirm `npm ci` resolves and sharp/esbuild native deps build on alpine.
- **Lockfile churn**: large `package-lock.json` diffs per phase — expected;
  review the audit delta, not every line.
- **Order coupling**: Vite 8 (phase 3) needs Node 24, so the Node base bump
  rides with the toolchain phase, not the infra sweep.

## Open design decisions

These should be closed (in `/dev-2-tasks` or before) — recommendations noted:

1. **uuid removal vs bump** — *Recommend remove* (native `crypto.randomUUID()`,
   already used with a secure-context fallback in the app). Closes the last
   runtime advisory and drops a dep. Confirm the Idempotency-Key path always
   runs in a secure context (HTTPS/localhost — yes for this app).
2. **Node base 22 vs 24** — *Recommend 24-alpine* (newest LTS; required-modern
   Node for Vite 8 / Vitest 4).
3. **Per-area PRs granularity** — phases 2–4 (frontend) could be one PR or
   three. *Recommend three* (minor → toolchain → runtime) for bisectability,
   accepting more PR overhead.
