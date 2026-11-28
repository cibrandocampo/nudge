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
