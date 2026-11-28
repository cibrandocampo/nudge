---
description: Split an approved plan into self-contained, verifiable tasks, each refuted against the code
argument-hint: <path to plan or feature slug>
---

# Create tasks: $ARGUMENTS

**Goal**: task files that `/dev-3-run` can execute one by one without extra context.
**Behaviour**: divide and write task files. No implementation.

---

## Phase 1 — Read

1. The plan (`$ARGUMENTS` as a path, or search `docs/plans/`). No plan → suggest `/dev-1-plan`.
2. `CLAUDE.md`, `MEMORY.md` (known pitfalls), `docs/tasks/INDEX.md` (last used id), and the code each
   task will touch.
3. A **master plan** (several phases, each with its own PR) is divided **one phase per invocation**:
   ask which phase if `$ARGUMENTS` does not say it.

## Phase 2 — Divide

Each task:

- **Self-contained**: executable from its file alone.
- **One session**: finishable in one `/dev-3-run` pass.
- **Verifiable**: a DoD of real commands. Never gate on line counts: write structural, greppable
  criteria.
- **Commit-sized**: it becomes one commit on the feature branch, so it should leave the tree working.

Foundations first (models, migrations, patterns skill, CI jobs), then features, then cross-layer or
end-to-end tests. Don't invent work the plan doesn't ask for; split tasks that are too big, merge
trivial ones.

Show the user the division — table (id, title, depends on, area) and an ASCII dependency graph —
and adjust it if they want. If something in the plan turns out ambiguous while dividing, ask.

## Phase 3 — Refute each task

Before writing a task file, check it against the repository:

- Every file it lists exists, or is new on purpose (`ls`, `git ls-files`).
- Every command it gives runs in this repo (script names in `package.json`, compose services, make
  targets) and uses `docker compose --env-file .env -f dev/docker-compose.yml`.
- Every DoD item can be checked by a command, and the PASS condition is unambiguous.
- Its dependencies are real: it needs what the earlier task produces, and nothing a later one does.
- Tasks written long ago (an earlier series being picked up) are re-read against today's code: what
  changed since is written into the task before it runs.

Fix the task where the check fails; if the fix changes the plan, update the plan and tell the user.

## Phase 4 — Write the task files

Ids continue from INDEX.md. File: `docs/tasks/TXXX_<slug>.md`:

```markdown
# TXXX — Title

## Context
Why this task exists within the feature. **Plan**: docs/plans/<slug>.md.

**Dependencies**: TXXX | None.

## Objective
What is true when it is done.

## Step 1 — ...
Concrete instructions. Example code only to illustrate a pattern.

## DoD — Definition of Done
1. Each item verifiable with a real command — never "works correctly".

## Evidence to produce
| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|

## Files to create/modify
| File | Action |
|------|--------|
```

No TODOs or placeholders. Checks that need the user or the real phone are marked as such in the DoD
(`NEEDS USER`, or a line for `docs/tasks/PHONE_QA_PENDING.md`).

## Phase 5 — Index

Extend `docs/tasks/INDEX.md` (keep earlier series):

```markdown
## Series TXXX — Feature name

Plan: [docs/plans/<slug>.md](../plans/<slug>.md) · Branch: `feat/<slug>`

| ID | Title | Dependencies | Status | QA |
|----|-------|-------------|--------|----|
| TXXX | ... | — | Pending | — |

### Execution order
(ASCII graph)
```

Status: `Pending` → `In progress` → `Completed`. QA: `—` → `Approved` / `Returned (B1…)`.

Commit the tasks on the feature branch (`docs(<scope>): tasks for <feature>`), then continue with
`/dev-3-run` on the plan unless the user wants to review first.
