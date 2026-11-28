# T227 — Versioned MEMORY.md from the auto-memory

## Context

Phase 1 of `docs/plans/template-alignment-and-release.md`. nudge's project knowledge (Docker quirks,
test pitfalls, E2E contracts, React Query traps, CSS-module failure modes…) lives in the harness
auto-memory (`/home/cibran/.claude/projects/-home-cibran-workspace-nudge/memory/`: an index plus
~24 files), which only this user's sessions see. The template keeps project knowledge in a versioned
`MEMORY.md` and user preferences in the auto-memory (`memory-conventions` skill, created in T225).
The user decided (2026-11-28) to move it, filtering what must not be public.

**Dependencies**: T225.

## Objective

`MEMORY.md` at the repository root holds the project knowledge, in `memory-conventions`' sections,
true against today's code, with nothing that should not be public. The auto-memory keeps only the
user's preferences and private pointers, plus a line saying project knowledge lives in `MEMORY.md`.

## Step 1 — Classify every entry

Read the auto-memory index and every file it links to. For each entry, decide in
`classification.txt`:

- **project → MEMORY.md**: gotchas, environment quirks, recurring patterns, decisions (e.g.
  `--env-file .env`, celery does not autoreload, WARNING logs disabled in tests, `QueryBudgetTests`,
  DRF stringifies errors, `consumable_lots()` order, dates in tests, coverage gates, the act() guard).
- **project → a skill**: long procedural material already owned by a skill's topic (the E2E runbook
  → `test-discipline` or `dev-workflow`; CSS-module failure modes → `frontend-patterns`). Move only if
  the skill does not already say it.
- **user → stays**: `feedback-*` / `feedback_*` files (issues, commit attribution, autonomy, line
  counts, `gh pr edit`, stacked PR base), personal machine details.
- **private → stays**: the pointer to the local-only security review, anything about open findings,
  private hosts, LAN IPs, real accounts.
- **stale → dropped**: entries no longer true (verify against the code: a named file, function, flag
  or version must still exist; e.g. Postgres/Redis pins, package versions, key counts).
- **current context**: the pending-features pointers (UX audit, inventory rework, this plan) become a
  short "Current context" section, without task-level detail that lives in `docs/tasks/INDEX.md`.

## Step 2 — Write MEMORY.md

At the repository root, sections from `memory-conventions`: Architecture decisions, Gotchas
(sub-grouped Backend / Frontend / E2E / Docker), Environment, Recurring patterns, Current context.
Each entry short (one paragraph max), saying what is surprising and how to handle it. Task ids
(T124, T216…) may stay as provenance. Links to evidence under `docs/tasks/evidence/` are allowed but
must say the evidence is local (git-ignored).

## Step 3 — Public-repository filter

Grep `MEMORY.md` for: `technical-review`, finding ids, `192.168.`, `10.`, `.local`, `@` (emails other
than `example.com`), `password` with a value other than the documented dev seed. Every match is
removed or justified in `public_filter.txt`.

## Step 4 — Slim the auto-memory

Rewrite the auto-memory `MEMORY.md` index to: the user and feedback entries, the private pointers,
and one line: "Project knowledge (gotchas, environment, patterns) lives in the repository's
`MEMORY.md`; read it at the start of every plan, run, QA, fix and audit." Delete the auto-memory
files whose content moved (they would drift from the repo copy). Files classified user/private stay.

## DoD — Definition of Done

1. `MEMORY.md` exists at the root with the five section headings.
2. Every auto-memory entry appears in `classification.txt` with one destination.
3. Every file, function, flag or command named in `MEMORY.md` exists in the repo (spot-check script:
   backticked identifiers grepped in the tree; misses explained).
4. The public filter's second pass finds no unjustified match.
5. The auto-memory index contains no project gotcha (only user/private entries and the pointer line);
   moved files are deleted.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Sections | `grep -n '^## ' MEMORY.md` | `memory_sections.txt` | five sections |
| 2 | Classification | written while reading | `classification.txt` | one line per entry, every entry of the old index present |
| 3 | Identifiers exist | `grep -oE '\`[A-Za-z_./-]+\`' MEMORY.md \| sort -u` then `git grep -l` each | `identifiers.txt` | every identifier found or explained |
| 4 | Public filter | the greps of Step 3 | `public_filter.txt` | no unjustified match |
| 5 | Slim auto-memory | `cat /home/cibran/.claude/projects/-home-cibran-workspace-nudge/memory/MEMORY.md; ls /home/cibran/.claude/projects/-home-cibran-workspace-nudge/memory/` | `automemory_after.txt` | only user/private entries and the pointer line |

## Files to create/modify

| File | Action |
|------|--------|
| `MEMORY.md` | CREATE |
| `.claude/skills/{test-discipline,dev-workflow,frontend-patterns}/SKILL.md` | MODIFY only for moved procedural material |
| `~/.claude/projects/-home-cibran-workspace-nudge/memory/MEMORY.md` | MODIFY (outside the repo) |
| `~/.claude/projects/-home-cibran-workspace-nudge/memory/*.md` | DELETE the moved ones (outside the repo) |
