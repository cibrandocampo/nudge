# Development — the Claude Code workflow

Nudge is built hand in hand with [Claude](https://claude.com/claude-code) through Claude Code (see the
README's "Development" section for who does what). The way of working is written down in the
repository, so every session starts from the same rules:

| Where | What |
|-------|------|
| `CLAUDE.md` | The principles: language, autonomy and the hard stops, simplicity, surgical changes, the development paths, Docker-first, the skills table |
| `.claude/skills/` | **Skills**: passive knowledge, loaded when relevant |
| `.claude/commands/` | **Commands**: the workflow steps, invoked as `/name` |
| `.claude/agents/qa.md` | The independent **QA subagent** |
| `.claude/settings.json` | Shared permissions: what is never allowed (force push, push to `main`, merging, deleting remote things, reading `.env`) |
| `MEMORY.md` | Project memory: traps, decisions, environment quirks, current context |

Personal settings (`.claude/settings.local.json`) and the harness's own auto-memory stay outside the
repository: the auto-memory keeps only the maintainer's preferences and pointers to local-only
material.

---

## The process

```
New feature (several layers, a design to decide):
  /dev-1-plan ──→ /dev-2-tasks ──→ /dev-3-run ─────────────────────────→ /push
  brainstorm,     tasks, each      per task: implement → verify →        docs, PR,
  plan, REFUTE    REFUTED against  qa subagent → one commit;             CI green
                  the code         the whole plan (or phase) in one run

Bug fix / small change:     /fix  (own branch, failing test first, qa subagent, PR)
Consistency review:         /audit (findings, agreed fixes in a PR, the rest as issues)
Re-check one task:          /dev-4-qa <task>
```

1. **Brainstorming**: the idea is discussed with the maintainer; open questions are asked
   (`AskUserQuestion`), not assumed.
2. **Planning** (`/dev-1-plan`): a plan in `docs/plans/` with the decisions, the design, the scope,
   the testing strategy and the risks. A large effort is a **master plan** split into phases, each
   with its own tasks, branch and PR.
3. **Refuting**: before the plan is approved, every claim about the code is checked (file and line),
   the rejected alternatives are named with their reason, and the risks are listed; `/dev-2-tasks`
   does the same for each task (its files exist, its commands run, its DoD is checkable).
4. **Build** (`/dev-3-run`): one task at a time, one commit per task, on one branch per plan or phase.
5. **QA**: the `qa` subagent re-runs every check from scratch, never trusting the implementer's
   evidence, and appends `APPROVED` or `RETURNED` with numbered blockers to the task file. A task is
   committed only once approved; after three returned rounds the maintainer decides.
6. **CI and release** (`/push`): the PR goes green in CI, the maintainer reviews and merges, releases
   are tagged and documented in `docs/upgrade.md`.

**Findings outside the current scope become GitHub issues** (`gh issue create`, label `bug` or
`enhancement`): never fixed silently, never left only in the chat or in a task file.

### Commits and pull requests

The `git-conventions` skill: `<type>(<scope>): <subject>`, one commit per task, one PR per plan or
phase, the PR body as Summary / Issues / Notes / Test plan. Commits and PR bodies carry **no
`Co-Authored-By` or Claude session lines**: PRs are squash-merged and those trailers would pile up
into a long, useless message; the README states Claude's co-authorship once for the whole
repository. Claude never merges.

---

## Skills

| Skill | When |
|-------|------|
| `git-conventions` | Before any branch, commit or PR |
| `test-discipline` | Before writing or debugging any test |
| `dev-workflow` | Docker commands, services, ports, environment |
| `architecture`, `api-design` | Designing or changing structure or endpoints |
| `backend-patterns`, `frontend-patterns` | Any backend or frontend change (`frontend-patterns` holds the visual system) |
| `django-admin` | The admin panel |
| `security` | Auth, sessions, permissions, input handling, secrets |
| `ci` | Workflows and pipelines |
| `memory-conventions` | Updating `MEMORY.md` |
| `modern-web-guidance` | Any HTML/CSS/client-side JS: search and read the matching guides first (its CLI runs in Docker) |
| `frontend-design` | New screens or visual changes: the plan → review → build → critique process |
| `security-audit` | Security questions and reviews (guidance mode); a full audit only on request |

`modern-web-guidance` (Google Chrome), `frontend-design` (Anthropic) and `security-audit` (Cloudflare)
are vendored: each `UPSTREAM.md` records the source commit, the licence, the local adaptation and how
to update. Their content becomes agent instructions, so an update starts by reviewing upstream's diff.

**Update a skill** when a pattern is introduced, a convention changes or a quirk is discovered that
the next change would trip on. Not for details of one task (those stay in the task file) or for traps
(those go to `MEMORY.md`).

---

## Artifacts

```
docs/plans/                     plans (/dev-1-plan)                        versioned
docs/tasks/INDEX.md             task index: status and QA per task         local
docs/tasks/TXXX_<slug>.md       task: context, steps, DoD, evidence table,
                                execution evidence, QA verdicts            local
docs/tasks/PHONE_QA_PENDING.md  checks that need the real phone            local
docs/tasks/evidence/TXXX/       command outputs (qa/ for the subagent)     local
```

Plans are versioned: they record the decisions and the design, so the reasoning behind a change is
reviewable next to it. The repository is public, so `.gitignore` keeps out the security review
(`docs/plans/technical-review*.md`) and the UX audit's captures. Tasks are local working material:
the scaffolding of one change (steps, evidence, QA verdicts), useful while it is built and noise in
the repository and in code searches afterwards. What outlives a task goes into its commit, the plan
or `MEMORY.md`. Evidence is local proof: never delete an evidence directory, earlier verdicts cite
its files.

---

## Quality gates

Every change goes through GitHub Actions (on a pull request, only the jobs of the areas it touches:
see the `ci` skill), and the gates are the same ones the
commands run locally:

- **Backend** — `ruff check`, `ruff format --check`, and the full Django suite
  under coverage.
- **Frontend** — ESLint (`npm run lint -- --max-warnings 0`) and the Vitest suite under coverage
  (`npm run test:coverage`). Prettier is not a CI gate: the pre-commit hook (`scripts/pre-commit`)
  checks it, together with ESLint and ruff. Coverage thresholds are
  **not uniform**: statements, functions and lines must reach 95 %, branches
  93 %. CI fails on whichever gate breaks, so read the `ERROR: Coverage for X`
  line rather than guessing from the exit code.
- **Coverage reporting** — [Codecov](https://codecov.io/gh/cibrandocampo/nudge)
  tracks project and patch coverage. The patch gate is a separate check: a pull
  request that leaves its own touched lines uncovered is flagged before merge.
- **End-to-end** — Playwright specs covering online and offline flows
  (dashboard, inventory, history, sharing, i18n, push, plus dedicated offline
  read / mutations / sync suites). CI runs the whole suite on every pull
  request to `main` that touches code, with no retries, split over five
  parallel runners; run it locally with `make test-e2e`.
- **Accessibility** — axe-core (WCAG 2.2 A/AA) runs over every screen state in
  `e2e/tests/a11y/scenes.js`, in three passes — a phone (Pixel 7, touch), a 1280 px desktop and the
  phone in dark mode — one spec file each (`e2e/tests/a11y-m412.spec.js`, `-d1280`, `-m412dark`,
  sharing `e2e/tests/a11y/pass.js`). It **fails on any `serious` or `critical` violation**. The failure message names
  the rule, the impact and the first offending elements; the full axe result is
  attached to the test in the Playwright report. The states live in
  `e2e/tests/a11y/scenes.js`: a new screen or modal should get a scene there.

Test counts are deliberately not quoted here — they change every week and a
stale number is worse than none. `make help` lists the targets that report them.

How to behave when a test fails is not a matter of taste: see
`.claude/skills/test-discipline/SKILL.md`.

---

## Python dependencies

`backend/requirements.in` and `dev/requirements.in` state the allowed ranges. The `requirements.txt` next to each pins every package with hashes, and images and CI install only the lock.

To add or bump a dependency:

1. Edit the `.in` file if the range changes.
2. Run `make lock`. It moves every package to the newest version the ranges allow.
3. Rebuild with `docker compose --env-file .env -f dev/docker-compose.yml build backend celery beat`, then run the backend tests.
4. Commit the `.in` file and its `requirements.txt` lock together.

## Demo seed

One management command wipes the business tables and rebuilds a deterministic
fixture, used by both the E2E suite and the public screenshots pipeline:

```bash
docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py seed
```

It is destructive: every non-superuser account, routine, stock and history row
goes. The `admin` superuser survives. It refuses to run unless
`DJANGO_DEBUG=True` (the default in `dev/docker-compose.yml`) **or**
`E2E_SEED_ALLOWED=true` is exported, and the production `docker-compose.yml`
hard-sets both to safe values — so it cannot run against a real deployment
without a deliberate override.

The fixture creates three users, all with `auth_method="password"` and the same
password (`DEMO_USERS_PASSWORD`, default `change-me`), so you can log in through
the email wizard without configuring SMTP:

| Email | Display name | Locale | Role |
|-------|--------------|--------|------|
| `cibran@nudge.test` | Cibrán Docampo | en | Protagonist of every screenshot. Owns most of the routines. |
| `maria@nudge.test` | María García | es | Sharing partner: one routine shared with cibran, one private. |
| `laura@nudge.test` | Laura Vázquez | gl | Third mutual contact with no resources, used by the `unshare` spec. |

The stock side is shaped to exercise the whole model rather than a happy path:
scanned packs with GS1 serials beside hand-counted lots, a scanned box whose
code carried no serial, every stock and expiry severity, a phase-based schedule,
and a shared item each side files under a different category. The full catalogue
lives in the source, which is the only copy that cannot go stale:
[`backend/apps/core/management/commands/seed.py`](../backend/apps/core/management/commands/seed.py).

### Regenerating the screenshots

Every image in the README and on the project site comes from that fixture in one
pass, against the running dev stack:

```bash
export DEMO_USERS_PASSWORD=change-me   # must match what the seed used
make screenshots
```

The scanner scene has no camera to work with inside a container, so it renders
the fixture's own GS1 DataMatrix, encodes it as a video file and hands it to
Chromium as a fake capture device. Nothing binary is committed — the clip is
rebuilt on every run.

The captures show a device that is set up: the script makes the browser report
an installed app with notifications on, so the «pending actions» notice stays
out of them. One scene, `pending-actions`, leaves it out on purpose, to show that
notice.

Review the output before committing it. A broken scene fails the run loudly; a
*wrong* one (an empty list, a modal caught mid-animation, a stale date) does
not.
