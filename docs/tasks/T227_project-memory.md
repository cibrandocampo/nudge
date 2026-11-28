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

## Execution evidence

**Date**: 2026-11-28
**Modified files**:
- `MEMORY.md` — created at the root, five sections (Architecture decisions; Gotchas: Backend / Frontend / E2E / Docker and git; Environment; Recurring patterns; Current context).
- `~/.claude/projects/-home-cibran-workspace-nudge/memory/MEMORY.md` (outside the repo) — reduced to user preferences, git feedback and the private pointer, plus the line sending project knowledge to `MEMORY.md`.
- `~/.claude/…/memory/` — 17 moved files deleted; a copy of all 25 files is in `docs/tasks/evidence/T227/automemory_backup/` (local, git-ignored). `technical-review-doc-location.md` updated for T222's explicit ignores.
- No skill needed new procedural material: the E2E commands already live in `.claude/agents/qa.md` and `test-discipline` (T224, T225); the visual rules in `frontend-patterns` (T226).

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Five sections | `docs/tasks/evidence/T227/memory_sections.txt` | PASS |
| 2 | Every entry classified (index lines and 24 detail files) | `docs/tasks/evidence/T227/classification.txt` (+ `automemory_before_index.md`, `automemory_before_files.txt`) | PASS |
| 3 | Named identifiers exist | `docs/tasks/evidence/T227/identifiers.txt` | PASS (110 checked; the 10 not found verbatim explained at the end of the file: attribute-form patch, local evidence probes, platform/Celery APIs) |
| 4 | Public filter | `docs/tasks/evidence/T227/public_filter.txt` | PASS (5 matches, all benign; only the documented dev seed credentials) |
| 5 | Auto-memory after | `docs/tasks/evidence/T227/automemory_after.txt` | PASS (index: preferences, git feedback, private pointer, the pointer line; 8 files left) |

### Design decisions

- Entries verified against today's code before moving; stale ones corrected or dropped: the pinned-items cap (`STOCK_MAX_PINNED_ITEMS` no longer exists; pins have no limit), "a pinned product renders twice", the per-group collapse and `group-box` wait (the inventory is one filtered list since T200–T206), the i18n key count (633, was 532), prodcheck items fixed in #152, finished series (T124–T131, inventory rework).
- Omitted as personal or private: the LAN IP, the phone model and browser version, the password-manager note, the claude.ai artifact URL of the UX report.
- `feedback_e2e_unshare_persister_flake.md` was project knowledge despite its name: moved (the `keyval-store` fact and the flake lesson).

## QA — RETURNED (round 1)

**Date**: 2026-11-28

Documentation only (`MEMORY.md` and the auto-memory outside the repository): no source, test,
dependency or workflow changed, so lint, unit suites, coverage, builds and E2E are N/A.

| # | Check | Evidence | Result |
|---|-------|----------|--------|
| 1 | Five sections (Gotchas sub-grouped) | `docs/tasks/evidence/T227/qa/memory_sections.txt` | PASS |
| 2 | Every original entry landed or was dropped on purpose (25 backup files read against `MEMORY.md`, skills, CLAUDE.md, `docs/`) | `docs/tasks/evidence/T227/classification.txt`, `docs/tasks/evidence/T227/qa/dropped_entries.txt` | FAIL (B3) |
| 3 | Claims spot-checked against the code (73 claims) | `docs/tasks/evidence/T227/qa/claims_ledger.txt`, `stale_claims.txt` | FAIL (2 false: B1, B2; the other MISS lines resolve — #10 `${DOCKER_POSTGRES_VERSION:-17-alpine}`, #31 the test lives in `pages/__tests__/`, #40 `CSRF_TRUSTED_ORIGINS` is in `settings.py:158-165`, #5 is expected absent) |
| 4 | Public-repository filter (finding ids, IPs, hosts, URLs, `@`, passwords, personal data) | `docs/tasks/evidence/T227/qa/public_filter.txt` | PASS (only localhost URLs, `@playwright/test`, the documented dev seed; `cibran@nudge.test` is already in `seed.py:196`; "two security fixes" and the pending ids add nothing beyond the versioned master plan and INDEX) |
| 5 | Auto-memory slimmed: user/private entries + the pointer line; 8 files left | `docs/tasks/evidence/T227/qa/automemory_after.txt` | PASS |

### Blockers
- **B1**: `MEMORY.md:251-252` — "`DJANGO_ALLOWED_HOSTS` in the dev compose is `${DEV_ALLOWED_HOSTS:-*}`":
  `dev/docker-compose.yml:69` sets a fixed `"localhost,127.0.0.1,backend,host.docker.internal"`, and
  `DEV_ALLOWED_HOSTS` exists nowhere in the tree (`git grep`). A LAN address works because
  `settings.py:35` sets `ALLOWED_HOSTS = ["*"]` under `DEBUG`. Say that, and drop the variable.
  Evidence: `qa/stale_claims.txt`. (The identifier script missed it: its regex skips `${…}`.)
- **B2**: `MEMORY.md:245-246` — "Mailpit is not started by a bare `up -d`": `mailpit` has no profile
  and `celery` depends on it (`dev/docker-compose.yml:45,132`); `config --services` lists it among the
  default services. Remove the claim (or state what is true). Evidence: `qa/stale_claims.txt`.
- **B3**: `classification.txt` sends `e2e-runbook.md`, `frontend-ux-audit-plan.md` and
  `frontend-toolchain-and-volumes.md` wholesale to `MEMORY.md`, but these entries, still true in the
  tree, are neither in `MEMORY.md` / a skill / `docs/` nor recorded as dropped, and the source files are
  deleted: time-of-day-sensitive specs fail at night in CI (seed relative to the users' Europe/Madrid
  TZ); ad-hoc es/gl scripts set the language by `PATCH /api/auth/me/` + `i18nextLng`;
  `e2e/fakeCamera.js` is shared with `screenshots.js` and `launchOptions` are file-wide
  (`a11y.spec.js:41`); driving the real SW push via `ctx.serviceWorkers()[0].evaluate`; axe
  `target-size` quirks (`pointer-events:none` does not exempt a focusable widget); contacts keyed by
  email (`add-contact-email`, T197); the dev frontend image is `dev/Dockerfile.frontend`; the UX
  audit's palette decision (status colours teal/amber/crimson so they separate under deuteranopia).
  Move each, or list it in `classification.txt` as dropped with its reason. Evidence:
  `qa/dropped_entries.txt`.

### Observations (non-blocking)
- The audience and WCAG 2.2 AA decision of the UX audit is not in `MEMORY.md`, but it is in the
  versioned `docs/plans/frontend-ux-audit-report.md` (lines 42-48, 103), which `MEMORY.md` points to.
- Out of scope, before any push: the committed (not yet pushed) `docs/tasks/INDEX.md` (lines 303-305,
  321-323, 368-375, 440) and `docs/plans/template-alignment-and-release.md` (lines 33, 184-200, 234)
  name the pending security work at the level of "refresh token not yet in an httpOnly cookie", "access
  token in `localStorage`" and "open finding" for T064-T065 — the kind of text the `security` skill
  says never to write. T222 was approved with this; worth a decision by the maintainer.

## Execution evidence — round 2

**Date**: 2026-11-28

- **B1** LAN access: `MEMORY.md` now says it works because `settings.py` sets `ALLOWED_HOSTS = ["*"]` under `DEBUG` (`settings.py:35`); the dev compose's `DJANGO_ALLOWED_HOSTS` is a fixed list (`dev/docker-compose.yml:69`) and `DEV_ALLOWED_HOSTS` does not exist. The old note described a change that is no longer in the tree.
- **B2** Mailpit: starts with a plain `up -d` (no profile; `celery` depends on it, `dev/docker-compose.yml:45,132`).
- **B3** the eleven entries of `qa/dropped_entries.txt`: eight added to `MEMORY.md` (axe `target-size`, `fakeCamera.js` and file-wide `launchOptions`, time-of-day specs, es/gl ad-hoc scripts, Service Worker push events, contacts by email, `dev/Dockerfile.frontend`, audience + WCAG 2.2 AA + colour-blind-safe status colours), three recorded as dropped with their reason; see the "Round 2" block of `classification.txt`.
- The identifier check missed `${…}` variables: `docs/tasks/evidence/T227/env_identifiers.txt` now checks every env-style name in `MEMORY.md` against the tree (all found).

## QA — APPROVED (round 2)

**Date**: 2026-11-28

Documentation only (`MEMORY.md` and the auto-memory outside the repository): lint, suites, coverage,
builds and E2E are N/A.

| # | Check | Evidence | Result |
|---|-------|----------|--------|
| 1 | B1: LAN access now explained by `settings.py:35` (`ALLOWED_HOSTS = ["*"]` under `DEBUG`); compose list fixed (`dev/docker-compose.yml:69`); `DEV_ALLOWED_HOSTS` gone; Vite proxy has no `changeOrigin` | `docs/tasks/evidence/T227/qa/round2_claims.txt` | PASS |
| 2 | B2: Mailpit has no profile, is in `config --services`, ports 18025/11025 | `docs/tasks/evidence/T227/qa/round2_claims.txt` | PASS |
| 3 | B3: the round-1 dropped entries all landed in `MEMORY.md` or are recorded as dropped with a reason (`classification.txt`, "Round 2" block) | `docs/tasks/evidence/T227/classification.txt`, `docs/tasks/evidence/T227/qa/round2_claims.txt` | PASS |
| 4 | Round-2 entries true against the tree: `fakeCamera.js` shared with `screenshots.js`, file-wide `launchOptions` (`a11y.spec.js:41`), seed `Europe/Madrid` and `language: "en"` (`seed.py:200-201`), `PATCH /api/auth/me/` language, `add-contact-email` + `fullName`, `dev/Dockerfile.frontend` vs multi-stage `frontend/Dockerfile`, teal/amber/crimson (`--c-success #0f766e`, `--c-danger #9f1239`), WCAG 2.2 AA and older users in the report, T141 `target-size` | `docs/tasks/evidence/T227/qa/round2_claims.txt` | PASS |
| 5 | Five sections, Gotchas sub-grouped | `docs/tasks/evidence/T227/qa/memory_sections.txt` | PASS |
| 6 | Backticked identifiers (268 found verbatim; misses are expressions, commands, browser/library APIs or files that exist — resolved one by one) | `docs/tasks/evidence/T227/qa/identifiers.txt`, `identifiers_misses.txt`, `docs/tasks/evidence/T227/env_identifiers.txt` | PASS |
| 7 | Public-repository filter, second pass | `docs/tasks/evidence/T227/qa/public_filter.txt` | PASS (localhost URLs, `@playwright/test`, documented dev seed, Playwright's `Pixel 7` device; the technical-review line names only task ids already in INDEX) |
| 8 | Auto-memory slimmed: preferences, git feedback, private pointer, pointer line; 8 files | `docs/tasks/evidence/T227/qa/automemory_after.txt` | PASS |

### Observations (non-blocking)
- `MEMORY.md:188` writes `loginAs(email, password)`; the helper is `loginAs(page, email, password)`
  (`e2e/tests/helpers/session.js:14`). Cosmetic.
- The round-1 observation on the security wording in `docs/tasks/INDEX.md` and
  `docs/plans/template-alignment-and-release.md` still needs the maintainer's decision before push.
