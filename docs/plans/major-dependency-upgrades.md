# Major dependency upgrades, tested one by one

## Context

Dependabot's first run (2026-11-23, PRs #126–#140, all closed, its configuration
then limited to stable minor and patch updates) listed the major versions available for Nudge. Majors are never
automatic here: the policy keeps the latest version **within** the current major,
and each major is a deliberate decision. This plan takes those candidates and
tests each one thoroughly before it reaches `main`.

Most red CI runs on those PRs were **not code failures**. Dependabot bumped one
package of a coupled pair, so the install itself failed:

| PR | Failure | What it means |
|----|---------|---------------|
| #139 react-i18next 18 | Needs `i18next >= 27.0.1` | Upgrade together with i18next 27 |
| #140 coverage-v8 5 | Needs `vitest 5.1.1` | Upgrade together with Vitest 5 |
| #136 assets-generator 2 | Peer conflict with `vite-plugin-pwa` 1 | Upgrade together with vite-plugin-pwa 2 |
| #133 python-dateutil 4 | Conflicts with the pinned tree | Transitive, through Celery: it cannot move on its own |
| #131 Django 6.1 | Backend tests fail | Out of scope (LTS policy) |

## Decisions confirmed with user

| Topic | Decision |
|-------|----------|
| Scope | Every candidate **except Django**, which stays on 5.2 LTS |
| Timing | **After UX phase 3 is merged, before phase 4** |
| Bar for «thoroughly» | Per PR: unit suites, E2E ×3 without retries, the **production image built and started**, and the **real flows** that library drives |
| Automation | Dependabot stays for **minor and patch only**, never majors, and Django only gets 5.2.x patches. No auto-merge. Majors are always done through this plan |
| Delivery | One PR per upgrade; a coupled pair is one upgrade |

## Design proposal

### The gate every upgrade passes

1. Read the official migration guide and list what applies to Nudge.
2. Apply the upgrade alone, on a branch from an up-to-date `main`.
3. Backend and frontend unit suites with coverage, lint and format.
4. Full E2E, both projects, **3 consecutive runs without retries**.
5. Build the **production** images and start them with the root compose file.
6. Run the upgrade's real flows (below) against that production stack.
7. Record the evidence. If anything fails, diagnose it. An upgrade that needs
   more than a contained change stops and comes back as a decision.

### The upgrades, in order

Lowest blast radius and the test tooling first, so later upgrades are checked by
tooling already known to be good.

| # | Upgrade | What can break | Real flows to run |
|---|---------|----------------|-------------------|
| 1 | **GitHub Actions** (checkout 7, setup-python 7, setup-node 7, codecov 7) | CI itself, the weekly rebuild, site deploy, coverage upload | Full CI on the PR; each scheduled workflow by manual dispatch **without pushing images** where possible |
| 2 | **Vitest 5 + coverage-v8 5** | Test runner, coverage numbers, the `act()` guard in setup | Same test count as before; coverage thresholds unchanged |
| 3 | **redis-py 8** | Celery broker through kombu, `RESP3` default behaviour | Worker and beat start; a scheduled task runs; a push is queued and delivered; reconnect after restarting Redis |
| 4 | **gunicorn 27** | Now rejects a `Transfer-Encoding` not ending in `chunked` with 400 | Production stack through nginx: login, uploads of JSON, offline replay, admin, static files |
| 5 | **i18next 27 + react-i18next 18** | Changed defaults (`returnEmptyString`, `cleanCode`, no implicit fallback), stricter language codes | en/es/gl, browser detection from a regional code (`es-ES`), profile language, plurals, empty strings, key parity |
| 6 | **vite-plugin-pwa 2 + assets-generator 2** | Service worker, precache, offline, update flow, icons (ESM only) | Production build: install, offline read, queued write and replay, update to a new version, push notification, `generate-icons` output unchanged |
| 7 | **TypeScript 7** (site) | `astro check`, which runs in the site build | Site build and visual check of the landing page |

## Scope

### What is included

- The seven upgrades above, each with its evidence.
- The contained code changes each migration requires.

### What is NOT included

- **Django 6.x**, by decision.
- **python-dateutil 4**: it moves when Celery allows it.
- Minor and patch updates, which Dependabot proposes in grouped PRs.

## Affected layers

| Layer | Impact |
|-------|--------|
| Backend (Django/DRF) | gunicorn; no application changes expected |
| Frontend (React/Vite) | i18n, PWA and test tooling |
| Celery/Redis | redis-py client; the Redis server image does not change |
| Infrastructure (Docker) | Production images are rebuilt to test; workflows change in upgrade 1 |
| Database (PostgreSQL) | None |

## Implementation order

1. Merge UX phase 3 (#141, #142, #143) and the Dependabot limits.
2. Close the open decision below.
3. Upgrades 1 to 7, in order, each merged before the next starts.

## Critical files

| File | Changes |
|------|---------|
| `.github/workflows/*.yml` | Action versions |
| `backend/requirements.in`, `backend/requirements.txt`, `dev/requirements.*` | redis, gunicorn |
| `frontend/package.json`, `frontend/package-lock.json` | Vitest, i18n and PWA packages |
| `frontend/src/i18n/index.js` | Options the new defaults require |
| `frontend/vite.config.js`, `frontend/src/sw.js` | If the PWA migration requires it |
| `site/package.json`, `site/package-lock.json` | TypeScript |

## Risks and considerations

- **vite-plugin-pwa is the riskiest:** a bad service worker keeps serving users an
  old or broken app, and only the production build shows it.
- **i18next changes defaults silently:** a wrong default shows a key or an empty
  label with every test still green unless the flow checks the text.
- **`@astrojs/check` may not support TypeScript 7 yet.** If so, upgrade 7 waits.
- **The Action upgrades change what CI runs**, so a green run must be compared with
  the previous one (same jobs, same coverage upload), not just read as green.
- **Publishing must stay out of the tests:** the weekly rebuild pushes to Docker
  Hub, so it is not dispatched as is.
- **Real phone:** not part of the agreed bar. Upgrades 5 and 6 add items to
  `PHONE_QA_PENDING.md` for the next pass.

## Open design decisions

None. Since #125 `backend/requirements.txt` is hash-pinned, so the weekly rebuild
reinstalls the same Python versions; their minor and patch updates now arrive
through Dependabot's grouped PRs. Upgrades 3 and 4 edit `requirements.in` and
regenerate the lockfile.
