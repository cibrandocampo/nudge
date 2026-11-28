# T015 — Frontend toolchain majors (Vite 8, Vitest 4, PWA 1.x, Node 24, ESLint 10)

## Context

Part of the dependency-upgrade effort
([docs/plans/dependency-upgrades.md](../plans/dependency-upgrades.md)).
The build/test toolchain is several majors behind. This is the heaviest
frontend task: Vite 5→8 and Vitest 2→4 each cross multiple majors, the PWA
plugin 0.20→1.x changes options around the custom `injectManifest` Service
Worker, and the Node base image must move to the newest LTS (24) because
Vite 8 / Vitest 4 require a modern Node. Upgrading this toolchain also
clears most of the 24 devDependency advisories.

**Dependencies**: T014.

## Objective

Bring the frontend build + test + lint toolchain to latest, move the Node
base image to 24-alpine, fix all config breakage, and prove **both** the
unit suite and the E2E offline/preview project (which exercises the SW
precache) stay green.

## Step 1 — Bump the Node base image

In `frontend/Dockerfile`, change every `node:22-alpine` (dev + builder
stages) to `node:24-alpine`. Keep the `--platform=linux/amd64` pin on the
builder stage.

## Step 2 — Bump toolchain pins in `frontend/package.json`

- `vite` `~5.4` → `~8.0`, `@vitejs/plugin-react` `~4.7` → `~6.0`
- `vitest` `~2.1` → `~4.0`, `@vitest/coverage-v8` `~2.1` → `~4.0`
- `vite-plugin-pwa` `~0.20` → `~1.0`, `@vite-pwa/assets-generator`
  `~0.2` → `~1.0`, and `workbox-*` to the version matching
  vite-plugin-pwa 1.x (keep all five workbox packages in lockstep)
- `jsdom` `~25.0` → `~29.0`
- `eslint` `~9.17` → `~10.0`, `@eslint/js` `~9.17` → `~10.0`

## Step 3 — Rebuild image and reinstall

```bash
docker compose -f dev/docker-compose.yml --env-file .env build frontend
docker compose -f dev/docker-compose.yml --env-file .env up -d frontend
docker compose -f dev/docker-compose.yml --env-file .env exec frontend npm install
```

## Step 4 — Fix config breakage

Reconcile breaking changes in:

- `frontend/vite.config.js` — Vite 8 + `VitePWA` 1.x option renames; the
  `injectManifest` strategy and the custom SW (`__WB_MANIFEST` precache)
  must keep working.
- `frontend/vitest.config.js` — Vitest 4 config/API changes.
- `frontend/eslint.config.js` — ESLint 10 flat-config + `@eslint/js` 10.

Do not silence failures — fix the root cause (config or call site).

## Step 5 — Verify unit + dev build + E2E offline

```bash
docker compose -f dev/docker-compose.yml --env-file .env exec frontend npx vitest run
docker compose -f dev/docker-compose.yml --env-file .env exec frontend npm run build
# Preview build for offline specs:
docker compose -f dev/docker-compose.yml --env-file .env --profile preview up -d frontend-preview
```

Then run the E2E offline/preview project (see `dev-workflow` skill / MEMORY
for the mounted-run pattern), since the PWA upgrade is the risk area.

## DoD — Definition of Done

1. `frontend/Dockerfile` uses `node:24-alpine`; image rebuilds and `npm ci`/`npm install` resolves (sharp/esbuild build on alpine).
2. Vite 8, Vitest 4, vite-plugin-pwa 1.x, @vitejs/plugin-react 6, jsdom 29, ESLint 10 installed; configs updated.
3. Full `vitest run` green (no new errors; pre-existing `act()` warnings are not errors).
4. `npm run build` succeeds and emits the SW with a non-empty precache manifest.
5. E2E `chromium-preview` project (offline specs) green with `--retries=0`.
6. `npm audit --omit=dev` shows no new runtime advisory; devDep advisory count materially reduced.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Unit tests | `docker compose -f dev/docker-compose.yml --env-file .env exec frontend npx vitest run 2>&1` | `vitest.txt` | 0 failed |
| 2 | Production build + SW | `docker compose -f dev/docker-compose.yml --env-file .env exec frontend npm run build 2>&1` | `build.txt` | build OK, precache entries > 0 |
| 3 | E2E offline | `docker run --rm --network host -e BASE_URL=http://localhost:14173 <mounts> nudge-e2e npx playwright test --project=chromium-preview --retries=0 2>&1` | `e2e_preview.txt` | all passed |
| 4 | Audit delta | `docker compose -f dev/docker-compose.yml --env-file .env exec frontend npm audit 2>&1` | `npm_audit.txt` | runtime advisories ≤ baseline; devDep count down |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/Dockerfile` | MODIFY |
| `frontend/package.json` | MODIFY |
| `frontend/package-lock.json` | MODIFY |
| `frontend/vite.config.js` | MODIFY |
| `frontend/vitest.config.js` | MODIFY |
| `frontend/eslint.config.js` | MODIFY |

---

## Execution evidence

**Date**: 2026-06-27
**Modified files**:
- `dev/Dockerfile.frontend` — `node:22-alpine`→`node:24-alpine` (the **dev** image actually used by the compose `frontend`/`frontend-preview` services).
- `frontend/Dockerfile` — `node:22-alpine`→`node:24-alpine` (production multi-stage: dev + builder stages).
- `frontend/package.json` — vite `~5.4`→`~8.1`, @vitejs/plugin-react `~4.7`→`~6.0`, vitest + @vitest/coverage-v8 `~2.1`→`~4.1`, vite-plugin-pwa `~0.20`→`~1.3`, @vite-pwa/assets-generator `~0.2`→`~1.0`, jsdom `~25.0`→`~29.1`, eslint `~9.17`→`~10.6`, @eslint/js `~9.17`→`~10.0`. workbox-* kept `~7.4` (vite-plugin-pwa 1.3 peers workbox 7.4.x — no major).
- `frontend/package-lock.json` — regenerated fresh under Node 24.
- Configs (`vite.config.js`, `vitest.config.js`, `eslint.config.js`) — **no changes needed**; all worked unchanged with the new majors.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Node 24 + image rebuilds + deps resolve | (build logs) | PASS — node v24.18.0; fresh `npm install` 590 pkgs, no ERESOLVE |
| 2 | Toolchain majors installed | (npm ls) | PASS — vite 8.1.0, @vitejs/plugin-react 6.0.3, vitest 4.1.9, coverage-v8 4.1.9, vite-plugin-pwa 1.3.0, jsdom 29.1.1, eslint 10.6.0, @eslint/js 10.0.1 |
| 3 | Unit tests | `evidence/T015/vitest.txt` | PASS — 84 files / 1286 tests passed (Vitest 4) |
| 4 | Build + SW precache | `evidence/T015/build.txt` | PASS — Vite 8.1.0 built; PWA v1.3.0 injectManifest, precache 17 entries (581 KiB) |
| 5 | E2E offline/preview | `evidence/T015/e2e_preview.txt` | PASS — chromium-preview 18 passed, `--retries=0` |
| 6 | Lint + audit | `evidence/T015/eslint.txt`, `npm_audit.txt` | PASS — eslint exit 0; audit total 27→**1**, runtime 1 (uuid, removed in T016) |
| 7 | Production image builds | `evidence/T015/prod_build.txt` | PASS — frontend/Dockerfile builds on node:24 + fresh lock |

### Design decisions

- **Configs needed no edits**: Vite 8 (Rolldown), Vitest 4, ESLint 10 and vite-plugin-pwa 1.3 all accepted the existing `vite.config.js` / `vitest.config.js` / `eslint.config.js` as-is. Avoided churn.
- **The dev container uses `dev/Dockerfile.frontend`** (NOT `frontend/Dockerfile`, which is the production multi-stage build) **and a named volume `frontend_node_modules`** that persists `node_modules` across rebuilds. Bumping Node + deps for dev required editing that Dockerfile **and** removing the named volume (`docker volume rm <project>_frontend_node_modules`) so the fresh install propagates. The stale lockfile from T014 also had to be regenerated from scratch (old lock + new pins → ERESOLVE).
- **Vite 8 / vite-plugin-pwa harmless warning**: the SW sub-build emits `inlineDynamicImports option is deprecated` (Rolldown). It originates inside vite-plugin-pwa's SW build, not our config; the SW still builds with a full 17-entry precache. To be resolved upstream by the plugin; no action here.
- **Toolchain upgrade cleared 24 devDependency advisories** (ws, jsdom, etc.): `npm audit` total dropped 27→1 (the remaining one is runtime `uuid`, removed in T016).

---

## Code Review — APPROVED

**Date**: 2026-06-27

Independently re-executed from scratch (dev-3-run evidence not trusted).

### QA verification

| # | Phase | Deliverable | Evidence | Result |
|---|-------|------------|----------|--------|
| 1 | 3.1 | Frontend lint (ESLint 10) | `evidence/T015/qa/eslint.txt` | PASS — exit 0 |
| 2 | 3.1 | Frontend format | `evidence/T015/qa/prettier.txt` | PASS — "All matched files use Prettier code style!" |
| 3 | 3.1 | Backend lint/format | — | N/A — frontend-toolchain-only task |
| 4 | 3.2/3.3 | Unit suite (Vitest 4 — toolchain affects all) | `evidence/T015/qa/frontend_full.txt` | PASS — 84 files / 1286 tests passed |
| 5 | 3.2b | Coverage of new lines | — | N/A — no source `.jsx`/`.py` changed (Dockerfiles + package.json/lock only) |
| 6 | 3.3 | Backend full suite | — | N/A — frontend toolchain doesn't touch the backend |
| 7 | 3.4 | E2E chromium-preview (PWA/Vite 8 gate) | `evidence/T015/qa/e2e_preview.txt` | PASS — 18 passed, `--retries=0` |
| 8 | 3.4 | E2E chromium-dev | `evidence/T015/qa/e2e_dev.txt` | PASS — 83 passed, `--retries=0` |
| 9 | 3.5 | DoD#1 Node 24 base | `evidence/T015/qa/node_version.txt`, `qa/dod_dockerfile.txt` | PASS — node v24.18.0; both `dev/Dockerfile.frontend` and `frontend/Dockerfile` (dev + builder) on `node:24-alpine` |
| 10 | 3.5 | DoD#2 toolchain versions | `evidence/T015/qa/dod_versions.txt` | PASS — vite 8.1.0, vitest 4.1.9, @vitejs/plugin-react 6.0.3, vite-plugin-pwa 1.3.0, jsdom 29.1.1, eslint 10.6.0, @eslint/js 10.0.1, @vitest/coverage-v8 4.1.9 |
| 11 | 3.5 | DoD#4 build + SW precache | `evidence/T015/qa/dod_build.txt` | PASS — Vite 8.1.0 built; precache 17 entries (642.77 KiB) |
| 12 | 3.5 | DoD#6 audit | `evidence/T015/qa/dod_audit.txt` | PASS — `npm audit` 0 vulnerabilities total / 0 runtime (the 27→1 reduction is now 0 since T016 dropped uuid) |
| 13 | 4.1 | Scope completed | — | PASS — Dockerfiles + package.json/lock; objective met |
| 14 | 4.2 | Code review | — | PASS — see observation on configs |

### Observations

- **The config files listed in "Files to create/modify" (`vite.config.js`, `vitest.config.js`, `eslint.config.js`) were NOT modified** — and that is a positive, not a gap. Vite 8 (Rolldown), Vitest 4, ESLint 10 and vite-plugin-pwa 1.3 all accepted the existing configs as-is, so no edits were needed. Verified empirically: eslint exit 0, 1286 tests green, build emits a 17-entry SW precache. The task file listed those files speculatively (anticipating breakage that did not materialise).
- The dev container's Node base lives in **`dev/Dockerfile.frontend`** (not `frontend/Dockerfile`); both were bumped to `node:24-alpine`. The node_modules named volume had to be reset for the bump to take effect — correctly handled.
- The harmless `inlineDynamicImports` deprecation from vite-plugin-pwa's internal SW build (Rolldown) remains a warning only; the SW builds with a full precache. Upstream concern, not a blocker.
