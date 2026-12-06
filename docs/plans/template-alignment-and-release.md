# Template alignment and release (master plan)

## Context

`fastapi-react-template` (`/home/cibran/workspace/fastapi-react-template`) became the base for new
projects on 2026-11-26. It was built from nudge, then evolved on its own: a stricter Claude Code setup
(principles in `CLAUDE.md`, a versioned `settings.json` with a deny list, an isolated `qa` subagent,
one commit per task and one PR per plan, a project `MEMORY.md`, vendored third-party skills), a written
visual system, and a new bottom navigation ("expanding label"). The palette is nudge's, so the two
look alike, but the rules and the workflow have drifted apart.

This plan brings nudge back in line with the template, then gets it ready for its next release. The
last release is **v2.9.0 (2026-08-12)**; `main` has 48 commits on top of it (inventory rework, offline
queue, regulatory data, accessibility, three UX phases, dependency majors). Two high-severity findings
of the local security review (not in the repository) are still open, and the real-phone checks
for everything since T150 have not been run.

It is a **master plan**: four phases, each a self-contained batch turned into tasks with its own
`/dev-2-tasks` run, its own branch and its own PR, merged in order. Phase 1 goes first, so the rest is
built with the new workflow.

## Decisions confirmed with user

| Topic | Decision |
|-------|----------|
| Structure | Master plan, 4 phases, one `/dev-2-tasks` run, branch and PR per phase (phase 4 has several PRs, see below) |
| Co-authorship | Claude is the project's co-author, stated in a README section that explains the workflow (model: nexus-home's README "Development" section). Commits and PR bodies carry **no** `Co-Authored-By` and **no** Claude session lines: in a squash merge they pile up into a huge, useless message. The rule is about readability; the README is the attribution for the whole repository |
| Memory | Project knowledge moves from the harness auto-memory to a versioned `MEMORY.md`, following the template's `memory-conventions`. The repo is public: anything that must not be public stays out |
| Findings | From 2026-11-28 on, every bug or improvement found is opened as a GitHub issue (first one: #153) |
| Design exceptions | nudge keeps its current exceptions to the template's visual system for now (amber in the nav and the pending dot, card shadows, its radius scale, spring motion…). The differences are written down for a future redesign |
| Navigation | The template's "expanding label" bottom nav |
| Refuting | Add nexus-home's "Refuting" step: the plan and every task are challenged against the code before building |
| Release gate | Before publishing: **C2** (idempotency hardening, T064–T065) **and S1 phase 2** (refresh token in an httpOnly cookie, T081–T083), plus a full real-phone pass |
| Phone QA | One real-phone pass before the release, after the new nav and the auth migration land, so both are covered. Failures become GitHub issues |
| Plans and tasks in git | Plans versioned (security plans and the UX audit captures excluded). Tasks were versioned in T222 and **taken out again on 2026-11-28** by the user's decision: they are local scaffolding, and tracked they added noise to every code search for little value |
| Nav pill | The template's colours and easing: primary-colour pill (navy light / lavender dark) with on-filled text, 200 ms ease. Amber stays only on the pending dot, recorded as an exception |
| Release version | **v2.10.0** |

## Design proposal

### Phase 1 — Claude Code setup (`chore/claude-template-alignment`)

Bring the template's way of working, adapted to Django/DRF/Celery. Nothing in the app changes.

**`CLAUDE.md`**: rewritten on the template's structure:
1. Language: repository in English, chat in the user's language.
2. Working mode: autonomous but ask (`AskUserQuestion` on functional doubts), plus the template's five hard stops (merge, destructive git, remote deletions, production, secrets).
3. Think before coding.
4. Simplicity first.
5. Surgical changes.
6. Goal-driven execution.
7. Development paths, with one PR per plan, one commit per task, QA by the subagent, and the new rule: findings outside the scope become GitHub issues.
8. Repository structure (backend, frontend, e2e, site, dev, docs).
9. Docker-first.
10. Skills table.

nudge's own rules stay: seed without asking, `--env-file .env`, the dev host ports.

**`.claude/settings.json`** (versioned, new): the template's deny list (force push, push to `main`,
`gh pr merge`, remote deletions, `gh api` PUT, `Read(**/.env)`). The current `settings.local.json`
stays personal and untracked. Its `ask` entries for commit/push/PR go away, which matches the
"work autonomously" preference already recorded.

**`.claude/agents/qa.md`** (new): the template's QA reviewer with nudge's commands:
- `python manage.py test` and `coverage run manage.py test`, never pytest;
- ruff;
- eslint and prettier through the frontend container;
- vitest coverage in its own reports dir when another run may overlap;
- E2E from the `nudge-e2e` image;
- evidence in `docs/tasks/evidence/<id>/qa/`, overwritten file by file and never `rm`-ed.

**Commands** (`.claude/commands/`):

| Command | Change |
|---------|--------|
| `dev-1-plan` | Template version, plus a **Refuting** phase before asking for approval: every assumption checked against the code, alternatives weighed, risks named |
| `dev-2-tasks` | Template version, plus a Refuting pass over each task (its files, commands and DoD exist and are right) |
| `dev-3-run` | Template version: one task or a whole plan, QA by the `qa` subagent per task, one commit per task, `/push` at the end |
| `dev-4-qa` | Thin wrapper that launches the subagent (fixes #153 by replacing the file) |
| `fix`, `audit`, `push` | Template versions, with Django commands |
| `pr-create` | Removed: `/push` opens the PR and the format lives in `git-conventions` |

**Skills**:

| Skill | Action |
|-------|--------|
| `git-conventions` | Template version (`<type>(<scope>): <subject>`, the PR body with Summary/Issues/Notes/Test plan, `gh api … PATCH` for bodies, stacked-PR rule), with the no-trailers rule **and its reason** instead of a bare "never" |
| `test-discipline` | Template wording, keeping nudge's concrete examples (Service Worker, `test.skip`) |
| `architecture`, `api-design`, `security`, `ci` | New, rewritten for nudge: Django apps, DRF viewsets, pagination, typed error bodies, idempotency, JWT, CSP, the four workflows (`ci`, `site-deploy`, `sync-disposable-email-domains`, `weekly-rebuild`) |
| `memory-conventions` | New, from the template |
| `modern-web-guidance`, `frontend-design`, `security-audit` | Vendored unchanged with their `UPSTREAM.md` and licence (the first one already runs its CLI in Docker) |
| `frontend-patterns` | Keeps its content. Gains a "Visual system" section written in nudge's tokens: the template's rules nudge follows (contrast, focus, 44 px targets, sentence case, progressive disclosure, copy) and a pointer to the differences document of phase 3 |
| `backend-patterns`, `dev-workflow`, `django-admin` | Unchanged except for references to removed or renamed commands |

**`MEMORY.md`** (versioned, new, at the root): the project entries of the auto-memory move here, in the
template's sections (Architecture decisions, Gotchas, Environment, Recurring patterns, Current
context). The detail files they link to (E2E runbook, React Query pitfalls, CSS-module failure
modes…) are either folded in, or moved to the skill that owns the topic when they are long.

These stay in the auto-memory:
- the user's preferences (`feedback-*`: issues, commit attribution, no line counts, autonomy, `gh pr edit`, stacked PR bases);
- the pointer to the local-only security review;
- personal machine details.

A filter pass before committing removes anything that should not be public: security findings, the
security review's location, private hosts, credentials beyond the documented dev seed.

**README**: a "Development" section on nexus-home's model:
- Claude as co-author, writing most of the code, tests and docs;
- the maintainer sets the direction, decides, reviews and merges every PR, and is the only one who acts on production;
- commits carry no per-commit co-author lines, because this section is the attribution for the whole repository;
- the six steps: brainstorming, planning, refuting, build, QA, CI and deploy.

The section points to `docs/development.md` for the details.

**Tracking of plans and tasks**: `docs/plans/` stops being git-ignored, as in the template. T222
versioned `docs/tasks/` as well; on 2026-11-28 the user took it out again (the task files are local
scaffolding of one change; tracked, they put 40,000 lines of mostly stale text in every search).

`.gitignore` keeps ignoring:
- `docs/tasks/evidence/`;
- `docs/plans/technical-review*.md` (findings and remediation design);
- `docs/tasks/` (since 2026-11-28; the per-task ignores of T063–T065 and T081–T083 are no longer needed).

Before the first commit, every existing plan and task goes through the same filter as `MEMORY.md`:
grep for security findings, hosts and credentials, then a read of what matches.

### Phase 2 — Expanding-label bottom nav (`feat/expanding-label-nav`)

The template's `BottomNav` mechanics on nudge's bar (`components/Layout.jsx` + `Layout.module.css`):

- **The current tab** is a pill with icon and label; **the other tabs** show only their icon. Every label stays in the DOM as the tab's accessible name.
- **One pill for the bar**: a pseudo-element anchored to the current tab with CSS anchor positioning, slid from the old tab to the new one with the Web Animations API, in step with the labels folding and unfolding. The tabs' transitions are jumped to their end to measure where the pill lands, then put back. Without anchor support, the current tab paints its own pill and nothing slides.
- This replaces the quarter-width `--tab` block (`nav-indicator`) and its `translateX`.

What nudge keeps, which the template does not have:

| Behaviour | Constraint |
|-----------|------------|
| Pending-routines dot | Still on the icon's corner (`iconWrap`), visible on the icon-only tab and on the pill |
| Offline-locked tabs (`/history`, `/settings`) | Still `button aria-disabled` with the toast; a locked tab is never the current one, so the pill never sits under it |
| Keyboard open | Bar hidden, `html[data-keyboard='open']` kept (toasts and scroll padding depend on it) |
| «Text size» | Pill, label and `--nav-h` in rem; 4 tabs must fit at 320 px with Extra large text, current label included (`scrollWidth` probe **and** a 320 px contact sheet, because truncation does not show in a reflow probe) |
| Line/fill icons | Filled icon on the current tab, line icon on the others |
| Reduced motion, forced colours | As in the template: no slide; the current tab gets a `CanvasText` border |

Colours and easing come from the template:
- the pill is `--c-primary` (navy in light, lavender in dark) with the icon and label in the on-filled colour (`--c-on-primary`);
- inactive icons in the secondary text colour;
- the pill slides in 200 ms with `ease`, the same as the labels.

The amber icon and label, and the spring on the icons, go away. Amber remains only on the pending dot, recorded in the
differences document. Every pair (pill on bar, label on pill, inactive icon on bar, focus ring) is
contrast-checked in both schemes, with dark tokens in both dark blocks of `index.css`.

Tests that move with it:
- `Layout` unit tests;
- E2E specs and helpers that read `nav-indicator` or the visible labels;
- the a11y scenes (m412, d1280, m412dark);
- the 320 px sweep;
- the T151 section of `PHONE_QA_PENDING.md`, replaced by the new nav's checks.

**Implemented** (T229–T230, `feat/expanding-label-nav`, 2026-12-05). Deviations and details settled
while building:
- `--nav-h` is now `3.5rem` (a 2.75rem pill plus margins); the label stays at `--fs-sm`, as in the
  template, and fits at 320 px with Extra large text in English and Spanish.
- The filled icons' cut-outs (`.icon-cut`) were painted in `--c-nav-active`; they follow the pill now
  (`--c-primary`). `--c-nav-active` stays for notices, the stock row's swipe and pending actions.
- The pending dot on the pill is `--c-on-primary` ringed in `--c-primary`; amber on the icon-only tab.
- The slide hook finds tabs by position, not by `a`, because offline-locked tabs are buttons.
- The navigation is named ("Main"/"Principal").
- The screenshots were not regenerated: phase 4d does it once.

### Phase 3 — Frontend impact analysis (`docs/frontend-template-alignment`)

An analysis, not a refactor. It produces:

1. **`docs/design/template-differences.md`** (versioned): every place where nudge departs from the template's visual system and skills, with where it lives and why it is kept. Each entry is marked *keep for now* or *problem*. Initial inventory from this plan's exploration:
   - amber on the nav and the pending dot;
   - shadows: `--shadow-card` used 12 times, `md` 5 times, `sm` 2, `lg` 2, `xs` 1;
   - radius scale 4/6/8/10/12 instead of 6/8;
   - spring easing on the nav;
   - all-caps labels in `layout.module.css:118`, `ConflictModal.module.css:63,78` and `RegulatoryAlerts.module.css:37`;
   - three ` · ` meta strings in `en.json`;
   - four hex literals outside `index.css`.
2. **A screen-by-screen pass** with `frontend-design`'s critique (screenshots in light, dark and at 320 px) and the matching `modern-web-guidance` guides: dialogs, forms, navigation, tables, toasts, sticky headers. It looks for real problems: accessibility, interaction patterns that the guides call obsolete, copy that breaks the rules (vague errors, buttons that don't say what happens).
3. **A GitHub issue per real problem**, labelled `bug` or `enhancement`, linked from the differences document. Nothing is fixed in this phase.
4. **An impact verdict** at the top of the document: how much of the frontend the new rules would touch if the exceptions were dropped, so the future redesign can be sized.

**Implemented** (T231–T233, `docs/frontend-template-alignment`, 2026-12-05). Deviations and details
settled while building:
- The plan's initial inventory was short. All-caps: 4 rules, one reaching 10 call sites. Hex
  literals: 2, after phase 2 removed the nav's. The pass also found the product detail without a
  heading, no jsx-a11y in the lint, unguarded animations and an English-literal toast region.
- The screen pass covered 320 px with Extra large text, 412 px and 1280 px, light and dark. The
  sweep's probe skips inputs and the nav, so clipped time fields were found on the captures.
- 11 issues (#163–#173): 6 bugs, 5 enhancements. The amber uses kept by the pass are written into
  the exception in `frontend-patterns`.

### Phase 4 — Before the release

Several PRs, in this order. The technical-review tasks were written in August: each is **refuted
against today's code** in its `/dev-2-tasks` pass before building. The offline queue's retry loop
(#120), the dependency majors and the inventory rework have changed the ground.

**4a — C2, idempotency hardening** (T064 → T065): as designed in the local remediation plan; the
details stay in the local security review and in the local task files. The fix
is staged: the client side goes first (T064), then the server side (T065), and the daily cleanup handles
what the change leaves behind.

**4a implemented** (T064–T065, `fix/idempotency-reserve-first`, 2026-12-05). Deviations: the client
retries only a 409 that carries `Retry-After` (the API already has a final 409); a stale reservation
(over 15 min) is taken over by the next request with its key instead of waiting for the daily cleanup,
which stays unchanged (7-day retention).

**4b — S1 phase 2, refresh token in an httpOnly cookie** (T081 → T082 → T083): wave J's design. The
template already implements the same pattern and serves as a reference:
- the refresh cookie path is `/api/auth`, and the cookie is cleared when the session ends;
- the access token lives only in memory;
- one shared refresh on 401, then a single retry;
- a second refresh, rejected because another tab rotated the token first, does not log out.

nudge-specific points:
- an offline-first PWA: a start without network uses the persisted TanStack Query snapshot, and the queue replays once a silent refresh succeeds;
- a compatibility window of one version for installed PWAs whose session is still in `localStorage`;
- `VITE_API_BASE_URL` deprecated in favour of `/api`;
- logout reads and expires the cookie.

**4b implemented** (T081–T083, `fix/refresh-token-cookie`, 2026-12-05). Deviations and additions:
- **Reuse window instead of the template's 409** (user's decision): a page load cut off mid-refresh
  left the browser with an already rotated cookie, and the 409 "retry" could not help. A token rotated
  in the last 10 s is accepted once more, within its own session: every token of a login carries a
  `sid` claim; logout revokes the whole session (`RevokedRefreshSession`); one reuse per token.
- The rotation runs in one transaction; the cookie's `Secure` follows `SESSION_COOKIE_SECURE`; the
  refresh has its own throttle (30/min).
- Frontend: a sign-out sticks (a `nudge_signed_out` mark until the server revokes; other tabs end
  their session through the storage event; revocation under the cross-tab lock); a session epoch
  discards a refresh that lands after a sign-out; the boot loads `me` before activating, offline too.
- Phone pass on the S23 for the session and the new bar: `PHONE_QA_PENDING.md`.

**4c — Real-phone pass**: everything in `PHONE_QA_PENDING.md` (T150 to T219, phase 3 included), plus
the new nav and the session migration of an installed PWA. Run with the phone connected. Each
failure becomes a GitHub issue; the user decides which ones block the release.

**4d — Release v2.10.0**: on the v2.8.1 model (`release-v2.8.1-documentation.md`):
- README and site parity with what has shipped since v2.9.0;
- screenshots regenerated with `make screenshots`, because the new nav changes every one of them;
- `docs/upgrade.md` notes for the new `celery-beat` service in the production compose, the cookie migration and the deprecated `VITE_API_BASE_URL`;
- the tag;
- the GitHub release.

**4c and 4d implemented** (2026-12-06). The phone pass turned up fixes that shipped before the tag:
#186, #188 (swipe vibration, the due strip), #189 (Back after a delete, #183), #190 (where the
national code is printed), #191 (session id on tokens from before 4b, #179), #192 (`/login` while
signed in, #185) and #193 (no empty dashboard headings, #184). Lot rows of uneven height stay open
as #194. Release documentation in #195: README, the site, `docs/upgrade.md`, and the screenshots
regenerated on a set-up device, plus one scene (`pending-actions.png`) that shows the notice of what
a device still needs. Tagged `v2.10.0` on `a610483` and published as a GitHub release.

## Scope

### What is included
- Phase 1: `CLAUDE.md`, `settings.json`, the `qa` agent, commands, skills, `MEMORY.md`, the README "Development" section, `docs/development.md`.
- Phase 2: the bottom nav and its tests.
- Phase 3: `docs/design/template-differences.md`, the issues, and the visual-system section of `frontend-patterns`.
- Phase 4: T064, T065, T081, T082, T083, the phone pass, the release documentation, the tag and the release.

### What is NOT included
- Migrating the frontend to Mantine, or any part of the template's stack.
- Dropping nudge's design exceptions (future redesign).
- The template's top bar (log out in the header, language and theme only in the profile).
- Technical-review items that are not high severity: T059, T063, T066–T077, T084. They stay in INDEX.md for later versions.
- The pending dependency tasks T220 (vite-plugin-pwa 2) and T221 (TypeScript 7 on the site).
- Fixing the issues that phase 3 opens.

## Affected layers

| Layer | Impact |
|-------|--------|
| Backend (Django/DRF) | 4a: idempotency middleware and model (one migration). 4b: `login_verify`, `auth/refresh/` and logout move the refresh token to a cookie; Origin/Referer check |
| Frontend (React/Vite) | 2: `Layout` nav. 4a: sync worker retry policy. 4b: `api/client.js` and `utils/auth.js`, access token in memory, silent refresh at start, `localStorage` migration |
| Celery/Redis | 4a: `cleanup_idempotency_records` extended |
| Infrastructure (Docker) | None in phases 1–3. 4d: upgrade notes only |
| Database (PostgreSQL) | 4a: one migration on `IdempotencyRecord` |
| Claude Code / docs | 1: most of the phase. 3: the differences document |

## Implementation order

1. Phase 1, Claude setup: the new commands, the `qa` agent and the Refuting step exist before anything else is planned into tasks.
2. Phase 2, bottom nav.
3. Phase 3, frontend analysis. It can run in parallel with phase 4a, since it does not touch code.
4. Phase 4a, C2: backend before frontend inside the wave, though T064 (client side) goes first, by design.
5. Phase 4b, S1 phase 2: T081 backend, T082 frontend, T083 E2E.
6. Phase 4c, phone pass.
7. Phase 4d, release.

## Critical files

| File | Changes |
|------|---------|
| `CLAUDE.md` | Rewritten on the template's principles |
| `.claude/settings.json` | New, deny list |
| `.claude/agents/qa.md` | New |
| `.claude/commands/*.md` | Template versions plus Refuting; `pr-create.md` removed |
| `.claude/skills/{architecture,api-design,security,ci,memory-conventions}/` | New |
| `.claude/skills/{modern-web-guidance,frontend-design,security-audit}/` | Vendored |
| `.claude/skills/{git-conventions,test-discipline,frontend-patterns}/SKILL.md` | Updated |
| `MEMORY.md` | New, from the auto-memory |
| `README.md`, `docs/development.md` | Development and co-authorship section |
| `frontend/src/components/Layout.jsx`, `Layout.module.css`, `index.css` (`--nav-h`) | Expanding-label nav |
| `e2e/tests/**`, `frontend/src/components/__tests__/Layout*` | Nav tests |
| `docs/design/template-differences.md` | New |
| `backend/apps/idempotency/{middleware,models,tasks}.py`, offline sync worker | C2 |
| `backend/apps/users/` auth views, `frontend/src/api/client.js`, `frontend/src/utils/auth.js` | S1 phase 2 |
| `docs/upgrade.md`, `site/`, `docs/screenshots/` | Release |

## Risks and considerations

- **Publishing unfixed vulnerabilities**: versioning the tasks of C2 and S1 before their fixes ship would document open weaknesses in a public repository. Handled first by a per-task ignore; since 2026-11-28 all of `docs/tasks/` is local, which removes the risk.
- **Public repository**: the move to `MEMORY.md`, and versioning plans and tasks, can publish what was meant to stay local, such as the security review and its findings. A grep pass for `technical-review`, security terms and hosts runs before the commit, and QA checks it.
- **Moving the memory without losing it**: the auto-memory is loaded into every session today; `MEMORY.md` is read by the commands. Until phase 1 lands both exist. Afterwards the auto-memory keeps only user entries and a pointer, or it duplicates what the repo now holds.
- **Settings precedence**: the versioned `settings.json` and the personal `settings.local.json` merge. `dontAsk` in local still applies, but the deny list wins, which is the intent.
- **Nav and text size**: four labelled tabs fit today because every tab is a quarter of the bar. With an expanding pill, the current label at Extra large text on 320 px is the tight case. If it does not fit, the fallback is to stop expanding below a width, which is a design question for the task, not a silent choice.
- **Anchor positioning support**: the PWA runs in Chrome on Android, which supports it. The fallback (the tab paints its own pill) must look right too, since jsdom and some WebViews take that path.
- **Every screenshot and visual spec shows the nav**: phase 2 updates the specs that compare it; phase 4d regenerates the screenshots once, at the end.
- **The cookie migration on installed PWAs**: a session in `localStorage` has to survive the first refresh after the update, or every installed user is logged out. The compatibility window and an E2E for it (T083) are required, not optional.
- **The August designs (C2, S1) may be stale**: each one's refuting pass may change its tasks. The waves' intent stays fixed.
- **Release size**: 48 commits plus this plan. The phone pass is the only real-device evidence, so its failures must be triaged before the tag.

## Open design decisions

None. Closed with the user on 2026-11-28: plans versioned with security exclusions (tasks local),
template colours and easing for the nav pill, release v2.10.0.
