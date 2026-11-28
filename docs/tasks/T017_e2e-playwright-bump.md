# T017 — E2E: bump Playwright (package + base image)

## Context

Part of the dependency-upgrade effort
([docs/plans/dependency-upgrades.md](../plans/dependency-upgrades.md)).
`e2e/package.json` pins `@playwright/test@1.58.0` while the Docker base
image is `mcr.microsoft.com/playwright:v1.59.1-jammy` — a version mismatch
(test runner vs bundled browsers). Align both on the latest stable
(1.61.x) so the runner and the browser binaries match.

**Dependencies**: None. (Touches only `e2e/`; independent of the app
changes. Re-runs the E2E suite, so in practice run it after the frontend
phases to verify on the new Playwright.)

## Objective

Pin `@playwright/test` and the base image to the same latest stable
version, rebuild `nudge-e2e`, and prove the full E2E suite (dev + preview)
passes on the new Playwright.

## Step 1 — Bump the package pin

In `e2e/package.json`, set `@playwright/test` to the latest stable
(e.g. `1.61.1` — verify with `docker run --rm node:24-alpine npm view @playwright/test version`).

## Step 2 — Bump the base image

In `e2e/Dockerfile`, change `FROM mcr.microsoft.com/playwright:v1.59.1-jammy`
to the matching tag (`v1.61.1-jammy`). The base image tag and the
`@playwright/test` version **must** match so the browsers are the right
revision.

## Step 3 — Rebuild the image

```bash
docker build -f e2e/Dockerfile -t nudge-e2e ./e2e
```

## Step 4 — Verify

Bring up the stack (+ preview profile) and run the full E2E suite.

```bash
docker compose -f dev/docker-compose.yml --env-file .env up -d
docker compose -f dev/docker-compose.yml --env-file .env --profile preview up -d frontend-preview
```

Run `chromium-dev` (BASE_URL 15173) and `chromium-preview` (BASE_URL 14173)
projects with `--retries=0` (see MEMORY for the exact run command + env).

## DoD — Definition of Done

1. `e2e/package.json` `@playwright/test` and `e2e/Dockerfile` base tag are the same version (≥ 1.61).
2. `nudge-e2e` image rebuilds cleanly.
3. Full E2E `chromium-dev` project green with `--retries=0`.
4. Full E2E `chromium-preview` project green with `--retries=0`.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Versions aligned | `grep playwright e2e/package.json e2e/Dockerfile` | `versions.txt` | package and base image same version |
| 2 | E2E dev | `docker run --rm --network host -e BASE_URL=http://localhost:15173 <env> nudge-e2e npx playwright test --project=chromium-dev --retries=0 2>&1` | `e2e_dev.txt` | all passed |
| 3 | E2E preview | `docker run --rm --network host -e BASE_URL=http://localhost:14173 <env> nudge-e2e npx playwright test --project=chromium-preview --retries=0 2>&1` | `e2e_preview.txt` | all passed |

## Files to create/modify

| File | Action |
|------|--------|
| `e2e/package.json` | MODIFY |
| `e2e/Dockerfile` | MODIFY |

---

## Execution evidence

**Date**: 2026-06-27
**Modified files**:
- `e2e/package.json` — `@playwright/test` `1.58.0`→`1.61.1` (exact pin).
- `e2e/Dockerfile` — base image `mcr.microsoft.com/playwright:v1.59.1-jammy`→`v1.61.1-jammy` (matches the runner so the bundled browser binaries align).

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Package + base image same version (≥1.61) | `evidence/T017/versions.txt` | PASS — both 1.61.1; image reports `Version 1.61.1` |
| 2 | `nudge-e2e` rebuilds cleanly | `evidence/T017/build.txt` | PASS — image built + named |
| 3 | E2E chromium-dev | `evidence/T017/e2e_dev.txt` | PASS — 83 passed, `--retries=0` |
| 4 | E2E chromium-preview | `evidence/T017/e2e_preview.txt` | PASS — 18 passed, `--retries=0` |

### Design decisions

- **Exact pin + matching base tag**: the `@playwright/test` version and the `mcr.microsoft.com/playwright:vX-jammy` base image must be the same release so the runner and the pre-installed browser binaries match. Pinned exact (`1.61.1`, no range) for a deterministic browser revision.
- **Ran on the freshly-built image without mounting tests**: the rebuild bakes the current `e2e/tests` (email-auth migration + T016 unshare flake hardening), so a no-mount run validates the published image artifact as-is. Both projects green at 1.61.1.

---

## Code Review — APPROVED

**Date**: 2026-06-27

Independently re-executed from scratch (dev-3-run evidence not trusted; image rebuilt with `--no-cache`).

### QA verification

| # | Phase | Deliverable | Evidence | Result |
|---|-------|------------|----------|--------|
| 1 | 3.1 | Lint/format | — | N/A — task touches only `e2e/` tooling (not covered by ruff/eslint) |
| 2 | 3.2/3.2b | Unit tests + coverage | — | N/A — no unit-testable source changed |
| 3 | 3.3 | Backend/frontend full suites | — | N/A — Playwright bump doesn't touch app code |
| 4 | 3.5 | DoD#1 version alignment | `evidence/T017/qa/dod_versions.txt`, `qa/image_version.txt` | PASS — `@playwright/test` 1.61.1 + base `v1.61.1-jammy`; image reports `Version 1.61.1` |
| 5 | 3.5 | DoD#2 image rebuilds clean | `evidence/T017/qa/build.txt` | PASS — `--no-cache` rebuild, image written |
| 6 | 3.4 | DoD#4 E2E chromium-preview | `evidence/T017/qa/e2e_preview.txt` | PASS — 18 passed, `--retries=0` |
| 7 | 3.4 | DoD#3 E2E chromium-dev | `evidence/T017/qa/e2e_dev.txt`, `e2e_dev_rerun.txt` | PASS (with caveat) — 82/83 each run; the single failure is an intermittent, **unrelated** flake (unshare, then stock-expiry — different each run), not a 1.61.1 regression |
| 8 | 4.1 | Scope completed | — | PASS — `e2e/package.json` + `e2e/Dockerfile` aligned; objective met |
| 9 | 4.2 | Code review | — | PASS — exact-pin + matching base tag, correct |

### Observations

- **T017's deliverable is verified correct.** The Playwright runner and the bundled browser are both 1.61.1 (version alignment was the whole point), the image rebuilds cleanly from scratch, and `chromium-preview` (the PWA / browser-binary risk surface) is reliably green.
- **The two `chromium-dev` failures are pre-existing, intermittent suite flakes — NOT caused by the Playwright bump.** Proof: (a) both `unshare.spec` and `stock-expiry.spec` pass **in isolation** (2/2 each, ~2 s); (b) a different test failed in each of the two full runs; (c) T019 ran the same 1.61.1 image **3× green** back-to-back. They are timing/load-sensitive cross-context/data tests, not a 1.61.1 regression. Per the QA E2E rule (ignore pre-existing/unrelated failures), they do not block this task.
- **⚠ Real follow-up (not a T017 blocker):** the E2E suite has residual flakiness under full-suite load. The `unshare.spec` `{ timeout: 15_000 }` hardening (T016) is **insufficient**, and `stock-expiry.spec` exhibits the same class of flake. This warrants a dedicated stabilisation pass (deterministic waits / data) so `chromium-dev` is reliably green at `--retries=0`. Recommend folding it into the T016 re-run (which owns `unshare.spec`) and extending to `stock-expiry.spec`.
