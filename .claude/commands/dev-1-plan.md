---
description: Brainstorm and plan a new feature — design, scope and decisions agreed with the user, then refuted against the code
argument-hint: <brief description of the feature>
---

# Plan feature: $ARGUMENTS

**Goal**: a plan document the user has approved, with no open decisions, that has survived a
refuting pass against the real code.
**Behaviour**: think with the user, then write the plan. No code and no tasks yet.

---

## Phase 1 — Context

1. Read `CLAUDE.md`, `MEMORY.md`, `README.md`, existing `docs/plans/` and `docs/tasks/INDEX.md`.
2. Read the docs (`docs/`, skills) of every area the feature touches (`architecture`, `api-design`,
   `backend-patterns`, `frontend-patterns`, `security` as they apply).
3. Explore the affected code (directly, or with `Explore` agents for broad sweeps). Read the real
   code before proposing changes to it.
4. If the feature depends on an external system (an API such as CIMA, a library, a service), check
   its current documentation instead of relying on memory.
5. Check open GitHub issues (`gh issue list`) for ones the feature touches or could close.

## Phase 2 — Brainstorm

Share with the user, briefly:

- What you understood the problem to be, and what you found in the code that matters.
- 2–3 viable approaches with their trade-offs, and **your recommendation**.
- The questions only the user can answer.

Then ask with `AskUserQuestion` (several rounds if needed): goals, constraints, preferences, how
it will be deployed and used, what is out of scope. Recommended option first.

**Never assume a functional or conceptual point. Do not write the plan while one is open.**

## Phase 3 — Write the plan

`docs/plans/<feature-slug>.md`:

```markdown
# Feature name

## Context
What problem it solves and why now.

## Decisions confirmed with the user
| Topic | Decision | Why |
|-------|----------|-----|

## Design
Components, data flow, interfaces (APIs, Celery tasks, storage, offline queue), how it is deployed.
A small ASCII diagram if it helps. Concepts, not code.

## Scope
### Included
### Not included

## Affected areas
| Area | Impact |
|------|--------|
| backend/ (Django/DRF) | ... |
| Celery / Redis | ... |
| frontend/ (React, offline queue, Service Worker) | ... |
| database (migrations) | ... |
| e2e/ (specs, a11y scenes, screenshots) | ... |
| site/ | ... |
| Docker / CI | ... |

## Implementation order
High-level steps. Foundations (models, migrations, patterns skill, CI) first.

## Testing strategy
What is unit-tested (backend, frontend), what is covered end to end, what needs the real phone
(`docs/tasks/PHONE_QA_PENDING.md`), what needs a manual check by the user.

## Refuting
What the refuting pass checked and what it changed.

## Risks
```

The plan must be self-contained: someone without this conversation must understand it. The
repository is public: a plan that would describe an open security weakness stays out of git (add it
to `.gitignore` next to `technical-review*.md`) or describes the fix without the weakness.

## Phase 4 — Refute

Before presenting the plan, try to break it:

- **Assumptions**: every claim about the code (this view does X, this hook is used in Y, this field
  exists) checked against the code, with file and line. A claim you cannot point to is removed or
  turned into a question.
- **Alternatives**: the approaches you rejected, each with the reason, named in the plan.
- **Risks**: what could go wrong in production, offline, on the installed PWA, for shared stock, at
  320 px with Extra large text, in dark mode; and what the migration or the release does to existing
  data.
- **Cost**: is there a simpler design that meets the same decisions? If so, say so.

Write what the refuting changed in the plan's `## Refuting` section. If it reopened a decision, ask
the user again.

## Phase 5 — Approve

Present the plan (summary + path). Iterate until the user approves. Then create the feature branch
from an up-to-date `main` (`git-conventions`) and commit the plan as the branch's first commit
(`docs(<scope>): plan <feature>`). No push needed yet.

Continue straight to `/dev-2-tasks docs/plans/<feature-slug>.md` unless the user wants to stop.
