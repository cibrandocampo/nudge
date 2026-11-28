# T223 — CLAUDE.md principles, versioned settings and git conventions

## Context

Phase 1 of `docs/plans/template-alignment-and-release.md`. nudge's `CLAUDE.md` (38 lines) only covers
Docker, the workflow paths, seeds, git and tests. The template
(`/home/cibran/workspace/fastapi-react-template/CLAUDE.md`) states the working principles, the hard
stops and the structure; its `.claude/settings.json` is versioned with a deny list. nudge's
`git-conventions` forbids `Co-Authored-By` without saying why, and has no PR body format.

User decisions (2026-11-28): commits and PR bodies carry **no** `Co-Authored-By` and **no** Claude
session lines, because in a squash merge they pile up into a huge, useless message — readability, not
denial of authorship (Claude's co-authorship is stated in the README, T228). Every bug or improvement
found outside the current scope becomes a GitHub issue.

**Dependencies**: T222.

## Objective

`CLAUDE.md`, `.claude/settings.json` and `git-conventions` follow the template, adapted to nudge
(Django/DRF/Celery, the site, seeds, `--env-file .env`), with the two user rules above written down
with their reasons.

## Step 1 — CLAUDE.md

Rewrite on the template's numbered structure (read it in full first):

1. **Language**: repository content in English; chat in the user's language.
2. **Working mode: autonomous, but ask**: Claude owns brainstorm → plan → tasks → implementation → QA →
   commit → push → PR without confirmation; `AskUserQuestion` on functional or conceptual doubts. The
   five hard stops from the template (merging a PR, destructive git on shared history, deleting
   remote things, acting on production, publishing secrets).
3. Think before coding · 4. Simplicity first · 5. Surgical changes · 6. Goal-driven execution — the
   template's text.
7. **Development paths**: the template's table (paths stay `/dev-1-plan` → `/dev-2-tasks` →
   `/dev-3-run`, `/fix`, `/audit`, `/dev-4-qa`, `/push`), one branch and PR per plan (or per phase of
   a master plan), one commit per task, QA in the `qa` subagent (created in T224). Add: **"Bugs and
   improvements found outside the current scope → a GitHub issue (`gh issue create`, label `bug` or
   `enhancement`), linked in the final message. Never fixed silently, never left only in chat or a
   task file."** Plans in `docs/plans/`, tasks in `docs/tasks/` (versioned since T222), evidence in
   `docs/tasks/evidence/` (git-ignored, never `rm`-ed). Project memory: `MEMORY.md` (T227).
8. **Monorepo structure**: nudge's real tree — `backend/` (Django apps under `backend/apps/`),
   `frontend/`, `e2e/`, `site/`, `dev/`, `scripts/`, `docs/`, root `docker-compose.yml` (production) vs
   `dev/docker-compose.yml` (bind mounts). Check with `ls` before writing.
9. **Docker-first**: the template's rule, plus nudge's: always `docker compose --env-file .env -f
   dev/docker-compose.yml …` (without it `POSTGRES_PASSWORD` is blank).
10. **Skills**: a table of the skills that exist after this task (`git-conventions`,
    `test-discipline`, `dev-workflow`, `backend-patterns`, `frontend-patterns`, `django-admin`). T225
    and T226 add their rows.

Keep nudge's own rule: **seed commands run without asking**. Drop everything the new sections
repeat.

## Step 2 — .claude/settings.json

Create it from the template's file: `$schema`, `defaultMode: "acceptEdits"`, the same `allow` list
and the same `deny` list (force pushes, push to `main`, `gh pr merge`, `gh repo delete`, remote branch
deletion, `gh release delete`, `gh api` PUT, `Read(**/.env)`).

Do not touch `.claude/settings.local.json` (personal, git-ignored). Check that it is ignored
(`git check-ignore .claude/settings.local.json`); if it is not, add it to `.gitignore`.

## Step 3 — git-conventions

Replace `.claude/skills/git-conventions/SKILL.md` with the template's version, adapted:

- Branches `feat/`, `fix/`, `chore/`, `docs/` from an up-to-date `main`; never commit to `main`.
- Commits `<type>(<scope>): <subject>`; scopes: `backend`, `frontend`, `e2e`, `site`, `docker`, `ci`,
  `claude`, `docs`, or a feature name (`routines`, `stock`, `inventory`, `auth`, `regulatory`…).
- **Trailers**: replace the template's "Co-Authored-By / session lines as given by the attribution
  instructions" with: no `Co-Authored-By` and no Claude session lines in commits or PR bodies, even
  when the harness attribution reminder asks for them — in a squash merge they accumulate into a long
  message that adds nothing; Claude's co-authorship is stated once for the whole repository in the
  README's "Development" section.
- The PR body format (Summary / Issues / Notes / Test plan) without the attribution line.
- `gh api repos/cibrandocampo/nudge/pulls/<n> --method PATCH -f body=…` instead of `gh pr edit`.
- Stacked PRs: after a squash merge the child PR is not retargeted to `main` automatically; check
  `baseRefName` and retarget before calling it ready.
- Author = local `git config`; never `--amend` a pushed commit; never force-push.

## DoD — Definition of Done

1. `CLAUDE.md` has the ten numbered sections of Step 1 (`grep -c '^## [0-9]' CLAUDE.md` = 10) and
   mentions `gh issue create`, `--env-file .env` and the seed rule.
2. Every path named in CLAUDE.md's structure section exists (`ls` of each).
3. Every skill named in CLAUDE.md's skills table exists as `.claude/skills/<name>/SKILL.md`.
4. `.claude/settings.json` is valid JSON with the template's deny list (diff of the `deny` arrays is
   empty) and is tracked; `.claude/settings.local.json` is ignored.
5. `git-conventions` has no instruction to add `Co-Authored-By`, states the reason for omitting it,
   and contains the PR body headings `## Summary`, `## Test plan`.
6. `grep -rn "pr-create" CLAUDE.md` finds nothing (the command goes away in T224).

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Sections | `grep -n '^## ' CLAUDE.md` | `claude_sections.txt` | 10 numbered sections |
| 2 | Rules present | `grep -n -E 'gh issue create\|--env-file .env\|seed' CLAUDE.md` | `claude_rules.txt` | ≥ 3 matches, one per rule |
| 3 | Structure paths exist | `ls -d` of every path in the structure section | `claude_paths.txt` | no "No such file" |
| 4 | Skills exist | `ls .claude/skills/*/SKILL.md` vs the table | `claude_skills.txt` | every table row has a file |
| 5 | Settings | `docker run --rm -v "$PWD":/w -w /w node:24-alpine node -e "const a=require('./.claude/settings.json'),b=require('/t/.claude/settings.json');console.log(JSON.stringify(a.permissions.deny)===JSON.stringify(b.permissions.deny)?'DENY EQUAL':'DENY DIFF')"` with `-v /home/cibran/workspace/fastapi-react-template:/t:ro`; plus `git check-ignore .claude/settings.local.json` | `settings.txt` | `DENY EQUAL`, local file ignored |
| 6 | Git conventions | `grep -n -i -E 'co-authored\|squash\|## Summary\|## Test plan' .claude/skills/git-conventions/SKILL.md` | `git_conventions.txt` | reason present, both headings present, no "add Co-Authored-By" |

## Files to create/modify

| File | Action |
|------|--------|
| `CLAUDE.md` | MODIFY (rewrite) |
| `.claude/settings.json` | CREATE |
| `.claude/skills/git-conventions/SKILL.md` | MODIFY (rewrite) |
| `.gitignore` | MODIFY only if `settings.local.json` is not ignored |

## Execution evidence

**Date**: 2026-11-28
**Modified files**:
- `CLAUDE.md` — rewritten on the template's ten numbered sections, with nudge's rules (seed without asking, `--env-file .env`, public repo, GitHub issues for out-of-scope findings).
- `.claude/settings.json` — created, identical to the template's (deny list included).
- `.gitignore` — `!.claude/settings.json` exception (the `.claude/*` rule ignored it).
- `.claude/skills/git-conventions/SKILL.md` — rewritten from the template: scopes, PR body, stacked-PR retarget, and the no-trailer rule with its reason.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Ten numbered sections | `docs/tasks/evidence/T223/claude_sections.txt` | PASS (10) |
| 2 | Issue, env-file and seed rules | `docs/tasks/evidence/T223/claude_rules.txt` | PASS |
| 3 | Structure paths exist | `docs/tasks/evidence/T223/claude_paths.txt` | PASS for every path of section 8; `.claude/agents/qa.md` and `MEMORY.md` (named in section 7) are created by T224 and T227 |
| 4 | Skills of the table exist | `docs/tasks/evidence/T223/claude_skills.txt` | PASS (6/6) |
| 5 | Settings deny list equal, local ignored, settings.json trackable | `docs/tasks/evidence/T223/settings.txt` | PASS |
| 6 | Git conventions: reason, PR headings | `docs/tasks/evidence/T223/git_conventions.txt` | PASS |
| 7 | No `pr-create` in CLAUDE.md | `docs/tasks/evidence/T223/no_pr_create.txt` | PASS (`NONE`) |

### Design decisions

- `defaultMode: acceptEdits` comes with the template's file; the personal `settings.local.json` (`dontAsk`) still overrides it locally, and the deny list applies on top of both.

## QA — APPROVED (round 1)

**Date**: 2026-11-28

Reviewed the committed change `eaa8ac0` (files read at that commit, so the uncommitted T225 edits to
`CLAUDE.md` in the working tree are excluded). Docs and configuration only: no backend or frontend code
changed, so lint, suites, coverage, builds and E2E are N/A.

| # | Check | Evidence | Result |
|---|-------|----------|--------|
| 1 | Ten numbered sections | `docs/tasks/evidence/T223/qa/claude_sections.txt` | PASS (10) |
| 2 | `gh issue create`, `--env-file .env`, seed rule | `docs/tasks/evidence/T223/qa/claude_rules.txt` | PASS (lines 16, 67, 101, 104) |
| 3 | Structure paths exist (incl. the six apps, `make`) | `docs/tasks/evidence/T223/qa/claude_paths.txt` | PASS (every section-8 path exists; `MEMORY.md` absent, created by T227) |
| 4 | Skills of the table exist | `docs/tasks/evidence/T223/qa/claude_skills.txt` | PASS (6/6) |
| 5 | settings.json valid, deny list equal to the template's, tracked; local ignored | `docs/tasks/evidence/T223/qa/settings.txt` | PASS (`DENY EQUAL`, whole file equal, tracked; `settings.local.json` ignored by `.claude/*`, not in the index) |
| 6 | git-conventions: no add-Co-Authored-By, reason stated, `## Summary` / `## Test plan`, PATCH instead of `gh pr edit`, stacked-PR retarget, no amend/force | `docs/tasks/evidence/T223/qa/git_conventions.txt` | PASS |
| 7 | No `pr-create` in CLAUDE.md | `docs/tasks/evidence/T223/qa/no_pr_create.txt` | PASS (`NONE`) |

Review: scope matches Steps 1–3; the `.gitignore` exception `!.claude/settings.json` was needed (the
`.claude/*` rule ignored it). The three commits of the series carry no `Co-Authored-By` or session
trailer, consistent with the new rule. Nothing committed is security-sensitive.

### Observations
- `CLAUDE.md` §7 points to the `memory-conventions` skill and `MEMORY.md`, which do not exist yet
  (T225, T227 in the same phase). Dangling until those land; the phase PR must not merge without them.
