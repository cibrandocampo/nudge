---
name: ci
description: GitHub Actions of Nudge — what ci.yml, site-deploy.yml, weekly-rebuild.yml, the disposable-domains sync and Dependabot do, which gates block a PR, how images are tagged, and how to reproduce a gate locally. Use when touching .github/ or diagnosing a red CI run.
---

# CI — GitHub Actions

## `ci.yml` — pull requests to `main`, pushes to `main`, published releases

```
changes ──► test-backend ──┐
        │                  ├──► build-backend, build-frontend   (push to main / release only)
        ├─► test-frontend ─┘
        ├─► test-e2e ×5     (gates the PR; the image builds do not depend on it)
        └─► audit           (informative: continue-on-error)
```

**On a pull request, each job runs only for the areas it touches.** The `changes` job diffs the PR
against its base and sets one output per area; a job whose area is untouched is *skipped*, which
counts as passed for the required checks (`test-backend`, `test-frontend` in the branch protection):

| Job | Runs when the PR touches |
|---|---|
| `test-backend` | `backend/`, `dev/requirements*` |
| `test-frontend` | `frontend/` |
| `test-e2e` | `backend/`, `frontend/`, `e2e/`, `dev/` |
| `audit` | `backend/requirements*`, `dev/requirements*`, `frontend/package.json`, `frontend/package-lock.json` |

A change to `ci.yml` itself runs everything. Pushes to `main` and releases always run every job. A PR
that only touches docs, `.claude/`, `site/` or ignore rules finishes in about a minute. When a new
area appears (a new top-level folder that tests depend on), add it to the patterns in `changes`.

| Job | Does | Local equivalent (through Docker) |
|---|---|---|
| `test-backend` | Python 3.14, installs `backend/requirements.txt` + `dev/requirements.txt` with `--require-hashes`; `ruff check`, `ruff format --check`, `coverage run manage.py test` against Postgres and Redis services; uploads coverage to Codecov | `exec backend ruff check .`, `ruff format --check .`, `coverage run manage.py test` |
| `test-frontend` | Node 24, npm 11; `npm ci`, `npm run lint -- --max-warnings 0`, `npm run test:coverage` (thresholds in `frontend/vitest.config.js`: statements/functions/lines 95, branches 93); Codecov | `exec frontend npm run lint -- --max-warnings 0`, `npm run test:coverage` |
| `test-e2e` | Writes a CI `.env`, builds `nudge-e2e`, starts the dev stack with `--profile preview`, waits for backend, dev server and preview, runs both Playwright projects with `--retries=0 --trace=retain-on-failure`. A matrix of five parts, each on its own runner and stack: the three a11y passes (`tests/a11y-<pass>.spec.js`) and the rest in two halves (`--grep-invert @a11y --shard=N/2`); about 10 min in all instead of 20-28 on one runner, limit 25. A new a11y pass needs its own matrix entry, or no part runs it. On failure each part uploads `playwright-report-<part>` (report, traces, videos) and `e2e-stack.log` | the E2E command in the `qa` agent (`.claude/agents/qa.md`) |
| `audit` | `pip-audit -r backend/requirements.txt --require-hashes`, `npm audit --omit=dev --audit-level=high`; does not block yet | — |
| `build-backend`, `build-frontend` | buildx with the app version from `git describe --tags`; push to Docker Hub `cibrandocampo/nudge-backend` / `nudge-frontend` | `docker build` of `backend/` / `frontend/` |

Image tags: push to `main` → `latest`; release `vX.Y.Z` → `X.Y.Z` and `stable`. The production
compose deploys `${DOCKER_NUDGE_VERSION:-stable}`, so installations follow releases.

Codecov (`codecov.yml`): the patch must reach 95 % (threshold 1 %), the project may not drop more than
1 %. Measure patch coverage before pushing (see `MEMORY.md`).

**CI runs only on PRs whose base is `main`**: a stacked PR gets no checks until it is retargeted.

## Other workflows

- `site-deploy.yml` (every push to `main`, manual too): builds the Astro landing in `site/` and
  deploys it to GitHub Pages.
- `weekly-rebuild.yml` (Mondays 06:00 UTC): rebuilds `nudge-backend:latest` and `nudge-frontend:latest`
  from `main` without cache, so base-image fixes reach `latest`. Release tags (`X.Y.Z`, `stable`) are
  not rebuilt: they change only with a new release.
- `sync-disposable-email-domains.yml` (Sundays 06:30 UTC): refreshes the blocked-domain list and
  opens a PR when it changed.
- `dependabot.yml`: monthly, stable minor and patch updates for pip (`/backend`, `/dev`) and npm
  (`/frontend`, `/site`, `/e2e`), all in one PR. Majors are separate, deliberate tasks. A pip bump must
  regenerate the hashed lockfile. Bump the Playwright base image in `e2e/Dockerfile` together with
  `@playwright/test`.

## Changing workflows

- Validate with actionlint in Docker: `docker run --rm -v "$PWD:/repo" -w /repo rhysd/actionlint:latest`.
- Pin actions to their current major (`actions/checkout@v7`, `docker/build-push-action@v7`, …).
- Secrets never in a job-level `if:`; the image builds are gated by the event type.

## A red run

`gh pr checks <n>`, then `gh run view <id> --log-failed`. For E2E, download the failed part's
`playwright-report-<part>` artifact (`gh run download <id> -n playwright-report-<part>`): open `index.html`, read `e2e-stack.log` for
backend errors, and open a `trace.zip` at https://trace.playwright.dev (processed locally in the
page). Reproduce locally through Docker before changing anything (`test-discipline`): a CI failure has
a cause to find, not a retry to add.
