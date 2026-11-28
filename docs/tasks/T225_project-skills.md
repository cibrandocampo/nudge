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
