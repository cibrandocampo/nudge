# CLAUDE.md

Nudge: a self-hosted PWA to keep track of recurring routines and the medicine stock they consume.
Django + DRF + Celery backend, PostgreSQL and Redis, React (Vite) frontend that works offline,
a static landing site. Built hand in hand with Claude: see the README's "Development" section.

## 1. Language

- **Repository content: English**: code, comments, docs, plans, tasks, commits, PRs. Older plans and
  tasks written in Spanish stay as they are (they are history).
- **Chat: the user's language.**

## 2. Working mode: autonomous, but ask

Claude owns the whole cycle: brainstorm → plan → tasks → implementation → QA → commit → push → PR.
Git, `gh`, Docker and the project's tooling need no confirmation. **Seed commands run without asking.**

**Ask with `AskUserQuestion` whenever a functional or conceptual doubt appears**, at any phase, as
many times as needed. A question costs less than a rewrite. Do not ask what the code, the plan or a
sensible default already answer: decide, and say what you decided.

**Always ask first** (the only hard stops):

- **Merging a PR**: the user reviews and merges. Never `gh pr merge`.
- Destructive git on shared history: never `push --force`, never push to `main` directly.
- Deleting remote branches, releases, images or anything outside this repository.
- Acting on production: deployed instances, production databases, registry tags in use.
- Publishing secrets: never print or commit `.env`, tokens, keys or passwords. The repository is
  **public**: security findings that are not fixed yet stay out of it too.

## 3. Think before coding

- State assumptions. If several interpretations exist, present them; don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop and ask.

## 4. Simplicity first

Minimum code that solves the problem. No features beyond what was asked, no abstractions for
single-use code, no configurability nobody requested, no error handling for impossible cases.
Would a senior engineer call it overcomplicated? Then simplify.

## 5. Surgical changes

Touch only what the task needs. Match the existing style. Don't refactor what isn't broken; mention
unrelated dead code instead of deleting it. Remove only what your change made unused.

## 6. Goal-driven execution

Turn work into verifiable goals ("write a failing test, then make it pass") and loop until verified.

## 7. Development paths

| Situation | Path |
|-----------|------|
| New feature, several layers or a design to decide | `/dev-1-plan` → `/dev-2-tasks` → `/dev-3-run` (implements every task, QA per task, then PR) |
| Bug fix, CSS tweak, small isolated change | `/fix` (own branch, verify, PR) |
| Consistency review of an area | `/audit` |
| Re-run QA on one task | `/dev-4-qa <task>` |
| Close the cycle on the current branch | `/push` (docs, commit, push, PR, CI green) |

- **One branch and one PR per plan** (`feat/<plan-slug>`), or per phase of a master plan; **one commit
  per task**. `/fix` and `/audit` get their own PR. Run the `git-conventions` skill before any branch,
  commit or PR.
- QA runs in the **`qa` subagent** (`.claude/agents/qa.md`): independent, re-executes everything,
  never trusts the implementer's evidence.
- **Bugs and improvements found outside the current scope → a GitHub issue** (`gh issue create`,
  label `bug` or `enhancement`), linked in the final message. Never fixed silently, never left only in
  the chat or in a task file.
- Plans: `docs/plans/` (versioned, except the security material listed in `.gitignore`). Tasks:
  `docs/tasks/` (index in `docs/tasks/INDEX.md`) and their evidence (`docs/tasks/evidence/`) are
  **local**: git-ignored working material, kept out of the repository and of code searches. Never `rm`
  an evidence dir: earlier verdicts cite its files.
- Project memory: `MEMORY.md` (see the `memory-conventions` skill).

## 8. Monorepo structure

```
backend/               Django project: apps under backend/apps/ (core, users, routines, notifications,
                       regulatory, idempotency), Celery tasks, tests
frontend/              React (Vite) PWA: offline queue, Service Worker, tests; nginx config for production
e2e/                   Playwright end-to-end tests (own image)
site/                  static landing site (Astro), deployed by its own workflow
dev/                   docker-compose.yml (bind mounts, live reload) + dev Dockerfiles
scripts/               git hooks and operational scripts (Postgres upgrade…)
docker-compose.yml     production: pre-built images, Postgres, Redis, Celery worker and beat
.env / .env.example    shared by both compose files (.env is git-ignored)
docs/                  user docs (install, configuration, upgrade…), plans, tasks
```

- **`docker-compose.yml`** (root) is production: pre-built images, no bind mounts.
- **`dev/docker-compose.yml`** is development: local builds, bind mounts.
- Dev host ports are prefixed with `1`: frontend `15173`, backend API `18000`; internal ports are
  standard.

## 9. Docker-first: nothing runs on the host

**Never run language runtimes or install project dependencies on the host**: no `python`, `node`,
`npm`, `pip`… All project commands go through Docker:

```
docker compose --env-file .env -f dev/docker-compose.yml exec <service> <command>
```

Always with `--env-file .env`: without it `POSTGRES_PASSWORD` is blank and the backend cannot connect.
Host tools: `docker`, `git`, `gh`, `make`, `curl`. This includes the CLIs that skills call: their
commands run in a throwaway container. Details in the `dev-workflow` skill.

## 10. Skills

| Skill | When |
|-------|------|
| `git-conventions` | Before any branch, commit or PR |
| `test-discipline` | Before writing or debugging any test (unit, integration, E2E) |
| `dev-workflow` | Commands, services, environment |
| `backend-patterns`, `frontend-patterns` | Any backend or frontend change |
| `django-admin` | The admin panel, model registration, admin branding |
| `architecture`, `api-design` | Designing or changing structure or endpoints |
| `security` | Auth, sessions, permissions, input handling, secrets |
| `ci` | Workflows and pipelines |
| `memory-conventions` | Updating `MEMORY.md` |
| `modern-web-guidance` | Any HTML/CSS/client-side JS work: search and read the matching guides first (its CLI runs in Docker) |
| `frontend-design` | New screens or visual changes: follow the visual system in `frontend-patterns`, critique with screenshots |
| `security-audit` | Security questions and reviews (guidance mode); a full audit only when the user asks for one |

`modern-web-guidance` (Google Chrome), `frontend-design` (Anthropic) and `security-audit` (Cloudflare) are
vendored third-party skills: see each `UPSTREAM.md` for the source commit, licence, local adaptation and
how to update them. Their content is instructions to the agent — review the upstream diff before updating.
