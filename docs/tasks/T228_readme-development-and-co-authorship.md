# T228 — README "Development" section and docs/development.md

## Context

Phase 1 of `docs/plans/template-alignment-and-release.md`. The user decided (2026-11-28) that Claude,
as the project's co-author, gets a README section explaining how the project is built, on the model of
nexus-home's README "Development" section
(`gh api repos/cibrandocampo/nexus-home/readme -q .content | base64 -d`). That section is the
attribution for the whole repository, which is why commits carry no per-commit co-author lines
(`git-conventions`, T223).

`docs/development.md` describes the old workflow (`/dev-3-run <task-id>`, `/dev-4-qa` inline,
`/pr-create`); T224 changed the commands.

**Dependencies**: T224, T225, T226, T227.

## Objective

The README states Claude's co-authorship and the six-step process; `docs/development.md` describes
the workflow as it now is.

## Step 1 — README section

Add a `## Development` section (or extend the existing development part; read the README first and
keep its structure), following nexus-home's text, adapted:

- Developed hand in hand with Claude (Claude Code): Claude writes most of the code, tests and
  documentation; the maintainer sets the direction, takes the decisions, reviews and merges every
  pull request, and is the only one who acts on production instances.
- Commits carry no per-commit co-author lines: this section is the attribution for the whole
  repository.
- The process (workflow in `CLAUDE.md`): 1. Brainstorming · 2. Planning (`docs/plans/`, tasks in
  `docs/tasks/`) · 3. Refuting · 4. Build (one task at a time, one commit per task, one branch per
  feature or phase) · 5. QA (independent QA agent, evidence per task) · 6. CI and release (the PR goes
  green in CI — name nudge's workflows — the maintainer merges, releases are tagged and documented in
  `docs/upgrade.md`).
- A link to `docs/development.md` for the details.

## Step 2 — docs/development.md

Rewrite its Claude Code part for the new setup: the skills (with the vendored ones and their
`UPSTREAM.md`), the `qa` subagent, the commands as T224 left them, the Refuting step, plans and tasks
versioned with their exclusions (T222), `MEMORY.md` vs the auto-memory (T227), the GitHub-issue rule,
the commit and PR conventions. Keep the sections that are not about Claude (quality gates, Python
dependencies, demo seed, screenshots) and check their commands still run.

Fix the stale references T224 listed in its execution evidence.

## Step 3 — Final consistency sweep of phase 1

`grep -rn -E 'pr-create|Code Review — APPROVED|Co-Authored|docs/docs' README.md docs/ CLAUDE.md MEMORY.md .claude`
and every reference to a command or skill: each must exist. Historical task files and plans keep
their references (they describe what happened); only living documents are fixed.

## DoD — Definition of Done

1. `README.md` has the Development section with the co-authorship statement and the six steps.
2. `docs/development.md` mentions the `qa` subagent, Refuting, `MEMORY.md` and `gh issue create`, and
   no longer mentions `pr-create`.
3. Every `/command` named in README, `docs/development.md` and CLAUDE.md exists in `.claude/commands/`.
4. Every skill named there exists in `.claude/skills/`.
5. The sweep of Step 3 finds nothing in living documents.
6. Relative links in the new README section resolve (`ls` each target).

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | README section | `grep -n -A40 '^## Development' README.md` | `readme_section.txt` | co-authorship sentence and steps 1–6 |
| 2 | development.md | `grep -n -i -E 'qa subagent\|refut\|MEMORY.md\|gh issue create\|pr-create' docs/development.md` | `development_md.txt` | first four present, `pr-create` absent |
| 3 | Commands exist | `grep -ohE '/(dev-[1-4]-[a-z]+\|fix\|audit\|push)\b' README.md docs/development.md CLAUDE.md \| sort -u` vs `ls .claude/commands` | `commands_exist.txt` | every name has a file |
| 4 | Skills exist | skill names from the three docs vs `ls .claude/skills` | `skills_exist.txt` | every name has a folder |
| 5 | Sweep | the grep of Step 3, excluding `docs/tasks/T*` and `docs/plans/` history | `sweep.txt` | no match in living documents |
| 6 | Links | `ls` of each relative link target in the README section | `links.txt` | all exist |

## Files to create/modify

| File | Action |
|------|--------|
| `README.md` | MODIFY |
| `docs/development.md` | MODIFY (rewrite of the Claude Code part) |

## Execution evidence

**Date**: 2026-11-28
**Modified files**:
- `README.md` — new `## Development` section on nexus-home's model: Claude as co-author, the maintainer's role, no per-commit co-author lines (this section is the attribution), the six steps (refuting included), nudge's CI workflows, link to GitHub issues.
- `docs/development.md` — the Claude Code part rewritten (where each piece lives, the process with Refuting and the QA subagent, commit/PR conventions and the no-trailer reason, the skills table incl. vendored ones, artifacts now versioned with their exclusions); the two stale references T224 listed (`/dev-3-run <task-id>` and `Code Review — APPROVED`) are gone; the remaining compose commands now carry `--env-file .env` first. Quality gates, Python dependencies and demo seed sections kept.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | README section: co-authorship + six steps | `docs/tasks/evidence/T228/readme_section.txt` | PASS (6 numbered steps, attribution sentence) |
| 2 | development.md: qa subagent, refuting, MEMORY.md, `gh issue create`; no `pr-create` | `docs/tasks/evidence/T228/development_md.txt` | PASS |
| 3 | Every `/command` named exists | `docs/tasks/evidence/T228/commands_exist.txt` | PASS (7/7) |
| 4 | Every skill folder is in development.md, every named skill exists | `docs/tasks/evidence/T228/skills_exist.txt` | PASS (14/14) |
| 5 | Sweep of living documents | `docs/tasks/evidence/T228/sweep.txt` | PASS (the only match is the no-trailer rule itself, annotated) |
| 6 | Relative links resolve | `docs/tasks/evidence/T228/links.txt` | PASS |

### Design decisions

- `docs/ARCHITECTURE.md` keeps its own "Authorship" paragraph: it is consistent with the README section and is history of how the design was made.

## QA — RETURNED (round 1)

**Date**: 2026-11-28

Documentation only (`README.md`, `docs/development.md`): no source, test, dependency or workflow
changed, so lint, unit suites, coverage, builds and E2E are N/A.

| # | Check | Evidence | Result |
|---|-------|----------|--------|
| 1 | README section: co-authorship, no per-commit lines, six steps, CI workflows | `docs/tasks/evidence/T228/qa/readme_section.txt` | PASS |
| 2 | development.md: QA subagent, Refuting, `MEMORY.md`, `gh issue create`; no `pr-create` | `docs/tasks/evidence/T228/qa/development_md.txt` | PASS |
| 3 | Every `/command` named exists (7/7) | `docs/tasks/evidence/T228/qa/commands_exist.txt` | PASS |
| 4 | Every skill named exists; every folder is in development.md (14/14) | `docs/tasks/evidence/T228/qa/skills_exist.txt` | PASS (no MISS/ABSENT lines) |
| 5 | Sweep of living documents | `docs/tasks/evidence/T228/qa/sweep.txt` | PASS (only the no-trailer rule itself) |
| 6 | Relative links in the README section | `docs/tasks/evidence/T228/qa/links.txt` | PASS |
| 7 | Claims of development.md vs the repo (settings deny list, command behaviour, `make` targets, seed gate, CI jobs) | `docs/tasks/evidence/T228/qa/quality_gates_claims.txt` | FAIL (3) |

### Blockers
- **B1**: `docs/development.md:112-117` — "Every change goes through GitHub Actions … **Frontend** —
  ESLint, Prettier and the Vitest suite": CI's `test-frontend` runs only `npm run lint` and
  `npm run test:coverage` (`ci.yml`), and neither `ci.yml` nor `eslint.config.js` mentions Prettier.
  Say Prettier is a local gate (`npm run format:check`) or add it to CI in its own task.
- **B2**: `docs/development.md:128-129` — "over 42 screen states at a phone (Pixel 7, touch) and a
  desktop width": `a11y/scenes.js` has 51 scenes and `a11y.spec.js:30-34` runs three passes (m412,
  d1280, m412dark). Name the passes, and drop the count as the section itself says counts go stale.
- **B3**: `docs/development.md:152` — "Commit the `.in` and `.lock` files together": there are no
  `.lock` files; the lock is `requirements.txt` (line 145 says so; `ls backend/requirements*`).

### Observations (non-blocking)
- README step 6 lists `site-deploy.yml` among the checks a pull request goes green in; it runs only on
  pushes to `main` (and the `audit` job is informative, `continue-on-error`).

## Execution evidence — round 2

**Date**: 2026-11-28

- **B1** `docs/development.md` Quality gates: CI's frontend job runs `npm run lint -- --max-warnings 0` and `npm run test:coverage`; Prettier is checked by `scripts/pre-commit` (lines 41-45), not by CI. Now says so.
- **B2** accessibility: no scene count (the doc avoids counts on purpose); "every screen state in `scenes.js`, in three passes (m412, d1280, m412dark)".
- **B3** Python dependencies: the lock is `requirements.txt`; step 4 now says to commit the `.in` file with its `requirements.txt`.
- Observation fixed: README step 6 no longer lists `site-deploy.yml` as a PR check (it runs on merge) and states the audit is informative.

## QA — APPROVED (round 2)

**Date**: 2026-11-28

Documentation only (`README.md`, `docs/development.md`): lint, suites, coverage, builds and E2E are N/A.

| # | Check | Evidence | Result |
|---|-------|----------|--------|
| 1 | B1: CI frontend = `npm run lint -- --max-warnings 0` + `npm run test:coverage` (`ci.yml:89-90`); Prettier in `scripts/pre-commit:41-45` together with ESLint and ruff | `docs/tasks/evidence/T228/qa/round2_blockers.txt` | PASS |
| 2 | B2: no scene count; three passes m412 / d1280 / m412dark as in `a11y.spec.js:30-34` | `docs/tasks/evidence/T228/qa/round2_blockers.txt` | PASS |
| 3 | B3: lock is `requirements.txt` with hashes; `make lock` exists | `docs/tasks/evidence/T228/qa/round2_blockers.txt` | PASS |
| 4 | Observation fixed: `site-deploy.yml` runs on push to `main`; `audit` is `continue-on-error`; `test-e2e` job in `ci.yml` | `docs/tasks/evidence/T228/qa/round2_blockers.txt` | PASS |
| 5 | README section: co-authorship, no per-commit lines, six steps | `docs/tasks/evidence/T228/qa/readme_section.txt` | PASS |
| 6 | development.md: QA subagent, Refuting, `MEMORY.md`, `gh issue create`; no `pr-create` | `docs/tasks/evidence/T228/qa/development_md.txt` | PASS |
| 7 | Every `/command` exists (7/7) | `docs/tasks/evidence/T228/qa/commands_exist.txt` | PASS |
| 8 | Every skill folder in the table (14/14), every named skill exists | `docs/tasks/evidence/T228/qa/skills_exist.txt` | PASS |
| 9 | Sweep of living documents | `docs/tasks/evidence/T228/qa/sweep.txt` | PASS (only the no-trailer rule itself) |
| 10 | Relative links resolve | `docs/tasks/evidence/T228/qa/links.txt` | PASS |

### Observations (non-blocking)
- none
