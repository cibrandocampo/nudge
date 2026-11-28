# T225 — Project skills: architecture, API design, security, CI, memory

## Context

Phase 1 of `docs/plans/template-alignment-and-release.md`. The template
(`/home/cibran/workspace/fastapi-react-template/.claude/skills/`) has skills nudge lacks:
`architecture`, `api-design`, `security`, `ci` and `memory-conventions`. The first four are written
for FastAPI/SQLAlchemy/Alembic and must be rewritten for nudge's stack; `memory-conventions` is
stack-agnostic. `test-discipline` exists in both and differs only in wording.

**Dependencies**: T223.

## Objective

Five new skills that describe nudge as it is (read from the code, not copied from the template), and
`test-discipline` aligned with the template while keeping nudge's examples. CLAUDE.md's skills table
lists them.

## Step 1 — architecture

From the template's structure, describe nudge: the Django apps under `backend/apps/` (list them with
`ls`), what each owns, how they depend on each other; Celery worker and beat (separate containers),
Redis; the frontend's layers (`api/`, `query/`, `offline/`, `hooks/`, `components/`, `pages/`,
`styles/`, `utils/`) and the Service Worker; the static `site/`; the production images and nginx.
Rules: where a new model, endpoint, task, page or shared primitive goes; "right-sized" architecture
(no layer without a second consumer). Point to `docs/ARCHITECTURE.md` for the long form instead of
repeating it.

## Step 2 — api-design

From the code (`backend/apps/*/views.py`, `serializers.py`, `urls.py`, the exception handler,
`apps/idempotency/`): DRF viewsets and routers, URL naming, `PageNumberPagination` (`PAGE_SIZE=50`,
`results`), typed error bodies (`{"code": …}` as a plain `Response`, because DRF stringifies a
`ValidationError` detail), domain exceptions mapped by the handler (422 `insufficient_stock`,
`lot_expired`…), the `Idempotency-Key` header for offline mutations, preconditions, nested
`many=True` errors keyed by index. Each rule with the file that shows it.

## Step 3 — security

From the code and the merged security work (CSP and headers in `frontend/nginx-security-headers.conf`,
logout revocation, seed endpoint gate, password lockout and throttles, disposable-email list): what
must hold on every change (authentication on every view, object-level permission for shared
resources, input validated at the boundary, no secrets in logs or the repo, CSP-compatible frontend
markup). Do **not** describe open findings: refer to "the local security review" without detail
(the repo is public; see T222).

## Step 4 — ci

From `.github/workflows/` (`ci.yml`, `site-deploy.yml`, `sync-disposable-email-domains.yml`,
`weekly-rebuild.yml`) and `.github/dependabot.yml`: what each job runs, which gates block a PR
(lint, tests, coverage thresholds, a11y, E2E, dependency audit), how to reproduce each gate locally
through Docker, and that CI only runs on PRs to `main` (stacked PRs get CI after retargeting).

## Step 5 — memory-conventions

Copy the template's skill and adapt the paths: `MEMORY.md` at the repository root (created in T227)
for project knowledge; the harness auto-memory for the user's preferences. Add nudge's rule: the
repository is public — nothing about open security findings, private hosts or credentials in
`MEMORY.md`.

## Step 6 — test-discipline

Align the wording with the template's version, keeping nudge's concrete examples (Service Worker
caching, `playwright.chromium` reproducers, "known pre-existing failure" labels, the three
back-to-back runs without `--retries`).

## Step 7 — CLAUDE.md skills table

Add the rows: `architecture` and `api-design` (designing or changing structure or endpoints),
`security` (auth, sessions, permissions, input handling, secrets), `ci` (workflows and pipelines),
`memory-conventions` (updating `MEMORY.md`).

## DoD — Definition of Done

1. `.claude/skills/{architecture,api-design,security,ci,memory-conventions}/SKILL.md` exist, each with
   `name:` equal to its folder and a `description:` line.
2. None of them mentions FastAPI, SQLAlchemy, Alembic or Mantine (`grep -n -i -E 'fastapi|sqlalchemy|alembic|mantine'` empty).
3. Every file path cited in the five skills exists (extract with `grep -oE '\`[a-z][^\`]*/[^\`]*\`'`
   and `ls` each).
4. `security` names no open finding (`grep -n -E 'S1|C2|localStorage|race'` reviewed; only shipped
   work).
5. CLAUDE.md's skills table has a row per skill folder in `.claude/skills/` that exists at the end of
   this task.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Frontmatter | `for d in architecture api-design security ci memory-conventions; do head -4 .claude/skills/$d/SKILL.md; done` | `frontmatter.txt` | `name:` = folder, `description:` present |
| 2 | No template stack | `grep -rn -i -E 'fastapi\|sqlalchemy\|alembic\|mantine' .claude/skills/{architecture,api-design,security,ci,memory-conventions} \|\| echo NONE` | `no_template_stack.txt` | `NONE` |
| 3 | Cited paths exist | script extracting backticked paths and running `ls -d` on each | `cited_paths.txt` | no "No such file" |
| 4 | No open findings | `grep -n -E 'S1\|C2\|localStorage\|race' .claude/skills/security/SKILL.md \|\| echo NONE` | `security_open.txt` | `NONE`, or each match explained as shipped |
| 5 | Skills table | `ls .claude/skills` vs the table rows in CLAUDE.md | `skills_table.txt` | one row per folder |

## Files to create/modify

| File | Action |
|------|--------|
| `.claude/skills/architecture/SKILL.md` | CREATE |
| `.claude/skills/api-design/SKILL.md` | CREATE |
| `.claude/skills/security/SKILL.md` | CREATE |
| `.claude/skills/ci/SKILL.md` | CREATE |
| `.claude/skills/memory-conventions/SKILL.md` | CREATE |
| `.claude/skills/test-discipline/SKILL.md` | MODIFY |
| `CLAUDE.md` | MODIFY (skills table) |

## Execution evidence

**Date**: 2026-11-28
**Modified files**:
- `.claude/skills/architecture/SKILL.md` — created: system diagram, prod/dev compose, backend apps and frontend layers read from the tree, checklist and red flags (offline queue, preconditions, shared access, Celery `on_commit`).
- `.claude/skills/api-design/SKILL.md` — created from `nudge/urls.py`, the app routers, `REST_FRAMEWORK`, `core/exception_handler.py`, the idempotency middleware and `OptimisticLockingMixin`.
- `.claude/skills/security/SKILL.md` — created: the shipped model (JWT settings, lockout constants, throttle scopes, seed gate, CSP include, lockfiles, container hardening) and the checklist; the public-repo rule; no open finding described.
- `.claude/skills/ci/SKILL.md` — created from the four workflows, `dependabot.yml`, `codecov.yml` and `vitest.config.js` thresholds.
- `.claude/skills/memory-conventions/SKILL.md` — template copy plus the public-repository rule.
- `.claude/skills/test-discipline/SKILL.md` — "In Nudge" suite table (template structure) with nudge's test traps; stale dev/preview ports fixed (15173 / 14173).
- `CLAUDE.md` — skills table rows for the five new skills.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Frontmatter `name:` = folder, `description:` present | `docs/tasks/evidence/T225/frontmatter.txt` | PASS (5/5) |
| 2 | No FastAPI/SQLAlchemy/Alembic/Mantine | `docs/tasks/evidence/T225/no_template_stack.txt` | PASS (`NONE`) |
| 3 | Cited paths exist | `docs/tasks/evidence/T225/cited_paths.txt` | PASS (the only two "MISSING" are the Docker Hub image name `cibrandocampo/nudge-backend`, noted in the file; URL routes skipped by design) |
| 4 | Security skill names no open finding | `docs/tasks/evidence/T225/security_open.txt` | PASS (`NONE`) |
| 5 | Skills table has a row per skill folder | `docs/tasks/evidence/T225/skills_table.txt` | PASS (11/11) |

### Design decisions

- The security skill describes the token model as it is today (2 h access, rotated 60-day refresh, logout revocation) without judging it; the planned change lands with its own task.
- The API conventions document nudge's real choices (trailing slashes, DRF pagination shape, `detail` + `code` bodies), not the template's envelope.

## QA — RETURNED (round 1)

**Date**: 2026-11-28

Documentation/config only (skills and CLAUDE.md): no backend or frontend source, test, dependency,
Dockerfile or workflow changed, so lint, unit suites, coverage, builds and E2E are N/A — nothing they
exercise is in the diff.

| # | Check | Evidence | Result |
|---|-------|----------|--------|
| 1 | Frontmatter `name:` = folder, `description:` present (5/5) | `docs/tasks/evidence/T225/qa/frontmatter.txt` | PASS |
| 2 | No FastAPI/SQLAlchemy/Alembic/Mantine | `docs/tasks/evidence/T225/qa/no_template_stack.txt` | PASS (`NONE`) |
| 3 | Cited paths exist | `docs/tasks/evidence/T225/qa/cited_paths.txt`, `routes_and_refs.txt` | PASS (every NOTFOUND resolved: URL routes checked against the `urls.py` files, `clients/` = `apps/regulatory/clients`, the glob, action pins, image names, commands) |
| 4 | Security skill names no open finding | `docs/tasks/evidence/T225/qa/security_open.txt`, `public_repo_review.txt` | PASS (`NONE`; only shipped work described) |
| 5 | Skills table: one row per skill folder (14) | `docs/tasks/evidence/T225/qa/skills_table.txt` | PASS |
| 6 | Content accuracy: 33 claims spot-checked against the code | `docs/tasks/evidence/T225/qa/claims_ledger.txt` (+ `security_claims.txt`, `api_claims.txt`, `architecture_claims.txt`) | FAIL (3 mismatches) |
| 7 | test-discipline aligned, nudge examples kept | `git diff .claude/skills/test-discipline/SKILL.md` vs template | PASS |

### Blockers
- **B1**: `.claude/skills/architecture/SKILL.md:58` — lists `useMe` among the data hooks; no such hook
  exists (`ls frontend/src/hooks`; the only hit is a comment in `contexts/AuthContext.jsx:13`). Name
  hooks that exist (e.g. `useDashboard`, `useEntries`, `useContacts`). Ledger #18.
- **B2**: `.claude/skills/architecture/SKILL.md:36` — "`celery.py` (app and beat schedule)": `celery.py`
  holds the app and the `DumbDbmScheduler` class; the schedule is `CELERY_BEAT_SCHEDULE` in
  `backend/nudge/settings.py:246`. An agent adding a periodic task would look in the wrong file. Ledger #17.
- **B3**: `.claude/skills/ci/SKILL.md:38-39` — `weekly-rebuild.yml` "rebuilds and republishes the images
  …, so base-image fixes reach the published tags": the workflow pushes only
  `cibrandocampo/nudge-{backend,frontend}:latest`. State which tag it rebuilds. Ledger #29.

### Observations (non-blocking)
- `test-discipline`: the "alignment" is mostly the new "In Nudge" table; the remaining differences from
  the template are hard wraps, heading case and nudge examples, which the task allows.
- `api-design` documents nudge's real error shapes; note that the idempotency 422 (`idempotency/middleware.py:71`) and the invalid
  `If-Unmodified-Since` 400 (`core/mixins.py:82`) use `{"error": …}` bodies, not the `detail` + `code` shape the "Error bodies" section presents
  as the rule — worth one sentence so a new endpoint does not copy the wrong one.

## Execution evidence — round 2

**Date**: 2026-11-28

- **B1** `architecture/SKILL.md:58`: `useMe` (does not exist) replaced by real hooks (`useDashboard`, `useEntries`; `ls frontend/src/hooks`).
- **B2** `architecture/SKILL.md:36`: `celery.py` holds the app and the `DumbDbmScheduler` class; the schedule is `CELERY_BEAT_SCHEDULE` in `settings.py:246`. Now says so.
- **B3** `ci/SKILL.md:38-40`: `weekly-rebuild.yml` pushes only `nudge-backend:latest` and `nudge-frontend:latest` (lines 29, 49); release tags are not rebuilt. Now says so.
- Observation fixed too: `api-design` now states that the idempotency 422, the 412 conflict and the malformed `If-Unmodified-Since` 400 answer `{"error": …}` (`idempotency/middleware.py:71`, `core/mixins.py:71,82`), not the `detail` + `code` shape.

## QA — APPROVED (round 2)

**Date**: 2026-11-28

Documentation/config only (skills and CLAUDE.md): no backend or frontend source, test, dependency,
Dockerfile or workflow changed, so lint, unit suites, coverage, builds and E2E are N/A — nothing they
exercise is in the diff.

| # | Check | Evidence | Result |
|---|-------|----------|--------|
| 1 | Round-1 B1 (`useMe`), B2 (beat schedule location), B3 (weekly rebuild tags) and the error-body observation | `docs/tasks/evidence/T225/qa/round2_blockers.txt` | PASS (every hook named exists; `DumbDbmScheduler` in `celery.py`, `CELERY_BEAT_SCHEDULE` at `settings.py:246`; `weekly-rebuild.yml:29,49` push only `:latest`; `{"error": …}` bodies at `middleware.py:71`, `mixins.py:71,82`) |
| 2 | Frontmatter `name:` = folder, `description:` present (5/5) | `docs/tasks/evidence/T225/qa/frontmatter.txt` | PASS |
| 3 | No FastAPI/SQLAlchemy/Alembic/Mantine | `docs/tasks/evidence/T225/qa/no_template_stack.txt` | PASS (`NONE`) |
| 4 | Cited paths exist | `docs/tasks/evidence/T225/qa/cited_paths.txt`, `routes_and_refs.txt` | PASS (every MISS is a URL route checked against the `urls.py` files and `@action(url_path="log")`, `clients/` = `apps/regulatory/clients`, the `requirements*.txt` glob, action pins or image names) |
| 5 | Security skill names no open finding | `docs/tasks/evidence/T225/qa/security_open.txt` | PASS (`NONE`; JWT lifetimes, lockout constants, throttle rates and CSP headers re-checked against `settings.py`, `users/services.py`, `nginx-security-headers.conf`) |
| 6 | Skills table: one row per skill folder (14) | `docs/tasks/evidence/T225/qa/skills_table.txt` | PASS (`frontend-patterns` counts 2: it is also named in `frontend-design`'s row) |
| 7 | test-discipline: ports and E2E project names | `e2e/playwright.config.js:46-60`, `dev/docker-compose.yml:166,199` | PASS |

### Observations (non-blocking)
- `api-design/SKILL.md:85-86` says "These two middleware/mixin bodies" after listing three bodies (one
  middleware, two mixin); wording only.
