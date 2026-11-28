# T224 — QA subagent and commands, with the Refuting step

## Context

Phase 1 of `docs/plans/template-alignment-and-release.md`. nudge's commands run QA inside the same
conversation (`/dev-4-qa`, 300 lines), run one task at a time, ask before pushing an unapproved task,
and keep a separate `/pr-create`. The template
(`/home/cibran/workspace/fastapi-react-template/.claude/`) has an isolated `qa` subagent that never
trusts the implementer's evidence, a `/dev-3-run` that runs a whole plan with QA and one commit per
task, and no `/pr-create` (`/push` opens the PR; the format lives in `git-conventions`).

The user also asked (2026-11-28) for nexus-home's **Refuting** step: the plan and every task are
challenged against the code before building.

Issue #153 (`dev-4-qa.md:51` writes evidence to `docs/docs/tasks/evidence`) is closed by replacing
that file.

**Dependencies**: T223.

## Objective

`.claude/agents/qa.md` exists with nudge's commands; the seven commands follow the template, adapted
to Django and nudge's tooling, with a Refuting step in `/dev-1-plan` and `/dev-2-tasks`; `/pr-create`
is gone.

## Step 1 — The qa subagent

Create `.claude/agents/qa.md` from the template's file. Keep its frontmatter shape (`name: qa`,
`description`, `tools: Bash, Read, Grep, Glob, Edit, Write`), its steps (read → re-execute smallest
scope first → review → verdict) and its rule that it never fixes code. Adapt the commands:

- Backend: `docker compose --env-file .env -f dev/docker-compose.yml exec backend ruff check .`,
  `ruff format --check .`, `python manage.py test <app>`, coverage with `coverage run manage.py test`
  then `coverage report` (pytest is not installed). The test run prints seed output after the
  summary: grep `^Ran |^OK|^FAILED`, never `tail`.
- Frontend: `exec frontend npm run lint`, `npx prettier --check src/`, `npx vitest run <path>`,
  coverage with its own reports dir when another run may overlap
  (`npm run test:coverage -- --coverage.reportsDirectory=/tmp/coverage-<id>`).
- E2E: the `nudge-e2e` image (`docker build -f e2e/Dockerfile -t nudge-e2e ./e2e`, `--network host`,
  the seed credentials); never overlapping another run.
- Evidence: `docs/tasks/evidence/<id>/qa/`, written with `tee`, file by file; never `rm -rf` an
  evidence dir (earlier verdicts cite its files).
- Findings outside the task's scope: the verdict lists them as observations and the implementer
  opens an issue (the subagent does not call `gh`).

## Step 2 — Commands

Replace each command with the template's version, read side by side with nudge's current one so that
nudge-specific knowledge is not lost (Django commands, the a11y gate, the screenshot regeneration,
the stacked-PR check, `--env-file .env`):

| Command | Content |
|---------|---------|
| `dev-1-plan.md` | Template phases plus a **Refuting** phase before presenting the plan: every assumption checked against the code (file and line), alternatives weighed and the rejected ones named with their reason, risks named; what the refuting changed is written in the plan |
| `dev-2-tasks.md` | Template version plus a **Refuting** pass over each task before writing it: the files it lists exist (or are new on purpose), its commands run in this repo, its DoD is checkable; for a master plan, one invocation per phase |
| `dev-3-run.md` | Template version: one task or every pending task of a plan, QA by `Agent(subagent_type: "qa")` per task, at most 3 RETURNED rounds, one commit per task, `/push` when the plan (or phase) is complete; out-of-scope findings → GitHub issue |
| `dev-4-qa.md` | Template's thin wrapper that launches the subagent on one task |
| `fix.md` | Template version: own branch, failing test first, QA subagent without a task id, PR |
| `audit.md` | Template version: findings presented, approved ones applied on their own branch and PR; the rest become issues |
| `push.md` | Template version: docs pass, commit, push, PR (format from `git-conventions`), CI watched until green, stacked-PR base check; no confirmation prompt for an unapproved task — `/dev-3-run` never commits one |

Delete `.claude/commands/pr-create.md`.

## Step 3 — References

`grep -rn -E 'pr-create|Code Review — APPROVED|docs/docs' .claude CLAUDE.md docs/development.md` and
fix what this task owns (`.claude/`). `docs/development.md` is rewritten in T228: list its stale
references in the execution evidence for that task instead of editing it here.

## Step 4 — Close #153

The PR of this phase closes it: note `Closes #153` for the PR body (`/push` collects it from the
task files).

## DoD — Definition of Done

1. `.claude/agents/qa.md` exists with `name: qa` and no `pytest`, `manage.py` used for tests.
2. `.claude/commands/` contains exactly `audit dev-1-plan dev-2-tasks dev-3-run dev-4-qa fix push`
   (`.md`); `pr-create.md` is gone.
3. `dev-1-plan.md` and `dev-2-tasks.md` contain a Refuting step (`grep -n -i refut`).
4. `dev-3-run.md` launches the `qa` subagent and commits one task per commit.
5. `grep -rn -E 'docs/docs|pr-create' .claude` finds nothing.
6. Every Docker command in `.claude/agents` and `.claude/commands` uses `--env-file .env -f
   dev/docker-compose.yml` or the `nudge-e2e` image (grep of `docker compose` lines without
   `--env-file` is empty).

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | QA agent | `head -6 .claude/agents/qa.md; grep -n -E 'pytest\|manage.py test' .claude/agents/qa.md` | `qa_agent.txt` | `name: qa`; `manage.py test` present; no `pytest` |
| 2 | Command set | `ls .claude/commands` | `commands.txt` | exactly the 7 files |
| 3 | Refuting | `grep -n -i refut .claude/commands/dev-1-plan.md .claude/commands/dev-2-tasks.md` | `refuting.txt` | ≥ 1 match per file |
| 4 | Run uses subagent | `grep -n -E 'subagent_type\|one commit per task' .claude/commands/dev-3-run.md` | `run_subagent.txt` | both present |
| 5 | Stale references | `grep -rn -E 'docs/docs\|pr-create' .claude \|\| echo NONE` | `stale_refs.txt` | `NONE` |
| 6 | Docker commands | `grep -rn 'docker compose' .claude/agents .claude/commands \| grep -v -- '--env-file .env' \|\| echo NONE` | `docker_cmds.txt` | `NONE` |

## Files to create/modify

| File | Action |
|------|--------|
| `.claude/agents/qa.md` | CREATE |
| `.claude/commands/dev-1-plan.md` | MODIFY (rewrite) |
| `.claude/commands/dev-2-tasks.md` | MODIFY (rewrite) |
| `.claude/commands/dev-3-run.md` | MODIFY (rewrite) |
| `.claude/commands/dev-4-qa.md` | MODIFY (rewrite) |
| `.claude/commands/fix.md` | MODIFY (rewrite) |
| `.claude/commands/audit.md` | MODIFY (rewrite) |
| `.claude/commands/push.md` | MODIFY (rewrite) |
| `.claude/commands/pr-create.md` | DELETE |

## Execution evidence

**Date**: 2026-11-28
**Modified files**:
- `.claude/agents/qa.md` — created from the template's reviewer, with nudge's command table (manage.py test, coverage, vitest with its own reports dir, preview restart after a build, the E2E image and its traps) and the public-repository check.
- `.claude/commands/dev-1-plan.md` — template phases plus Phase 4 "Refute" and a `## Refuting` section in the plan; open issues checked; public-repo rule for security plans.
- `.claude/commands/dev-2-tasks.md` — template version, one phase per invocation for master plans, Phase 3 "Refute each task".
- `.claude/commands/dev-3-run.md` — template version: plan or phase, QA subagent per task, one commit per task, issues for out-of-scope findings, phone checks to `PHONE_QA_PENDING.md`.
- `.claude/commands/dev-4-qa.md` — thin wrapper (replaces the 300-line inline QA; closes #153).
- `.claude/commands/{fix,audit,push}.md` — template versions with nudge's docs (site, upgrade notes, screenshots), stacked-PR retarget and issues.
- `.claude/commands/pr-create.md` — deleted.
- `.gitignore` — `!.claude/agents/` exception.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | QA agent: `name: qa`, `manage.py test`, no pytest command | `docs/tasks/evidence/T224/qa_agent.txt` | PASS (pytest only appears as "not installed") |
| 2 | Exactly 7 commands | `docs/tasks/evidence/T224/commands.txt` | PASS |
| 3 | Refuting in dev-1-plan and dev-2-tasks | `docs/tasks/evidence/T224/refuting.txt` | PASS |
| 4 | dev-3-run uses the subagent, one commit per task | `docs/tasks/evidence/T224/run_subagent.txt` | PASS |
| 5 | No `docs/docs` or `pr-create` in `.claude` | `docs/tasks/evidence/T224/stale_refs.txt` | PASS (`NONE`) |
| 6 | Every compose command with `--env-file .env` | `docs/tasks/evidence/T224/docker_cmds.txt` | PASS (`NONE`) |

### Stale references left for T228

`docs/tasks/evidence/T224/stale_refs_for_T228.txt`: `docs/development.md:113` (`/dev-3-run <task-id>`) and `:182` (`Code Review — APPROVED`).

### Design decisions

- The `qa` subagent type registers with the next Claude Code session; in this session QA for the series runs through a general-purpose agent told to follow `.claude/agents/qa.md` verbatim.

## QA — APPROVED (round 1)

**Date**: 2026-11-28

Reviewed the committed change `576351f` (files read at that commit). Docs and configuration only: no
backend or frontend code changed, so lint, suites, coverage, builds and E2E are N/A.

| # | Check | Evidence | Result |
|---|-------|----------|--------|
| 1 | QA agent: `name: qa`, template tools, `manage.py test`, no pytest command | `docs/tasks/evidence/T224/qa/qa_agent.txt` | PASS (pytest only as "not installed") |
| 2 | Exactly the 7 commands, `pr-create.md` gone | `docs/tasks/evidence/T224/qa/commands.txt` | PASS |
| 3 | Refuting in dev-1-plan and dev-2-tasks | `docs/tasks/evidence/T224/qa/refuting.txt` | PASS (Phase 4 "Refute" + `## Refuting`; Phase 3 "Refute each task") |
| 4 | dev-3-run launches `subagent_type: "qa"`, one commit per task | `docs/tasks/evidence/T224/qa/run_subagent.txt` | PASS (lines 63, 76) |
| 5 | No `docs/docs` or `pr-create` in `.claude` | `docs/tasks/evidence/T224/qa/stale_refs.txt` | PASS (`NONE`) |
| 6 | Every compose command with `--env-file .env` | `docs/tasks/evidence/T224/qa/docker_cmds.txt` | PASS (`NONE`; E2E through the `nudge-e2e` image) |
| 7 | Commands referenced exist (`format:check`, `lint`, `test:coverage`, ruff/coverage in dev requirements, `frontend-preview` profile, `make screenshots`); push/fix/audit content; #153 noted; `!.claude/agents/` exception | `docs/tasks/evidence/T224/qa/review.txt` | PASS |
| 8 | nudge-specific knowledge carried into the new commands (a11y, screenshots, env-file, baseRefName, PHONE_QA, reload check, own coverage dir, preview) | `docs/tasks/evidence/T224/qa/knowledge_carryover.txt` | PASS |

Review: every step done, every listed file touched; the `.gitignore` exception was required for the
agent to be tracked. The stale references in `docs/development.md` (`:113`, `:182`) are recorded for
T228, as the task asks. `qa.md` was exercised in this very review and its commands match the repo.

### Observations
- `qa.md` and `dev-3-run.md` reference skills/files created later in the phase (`security`,
  `modern-web-guidance`, `security-audit` in T225/T226; `MEMORY.md` in T227). Dangling until those
  tasks land; the phase PR needs all of them.
- `Closes #153` must reach the phase PR body (Step 4); check it when `/push` builds the body.
