# T226 — Vendored design and security skills, and nudge's visual system

## Context

Phase 1 of `docs/plans/template-alignment-and-release.md`. The template vendors three third-party
skills: `modern-web-guidance` (Google Chrome; its CLI runs in a throwaway Docker container),
`frontend-design` (Anthropic) and `security-audit` (Cloudflare), each with an `UPSTREAM.md` recording
source commit, licence and local adaptation. Its `frontend-patterns` has a "Visual system" section;
nudge's `frontend-patterns` documents tokens and primitives but no written visual system.

The user decided to keep nudge's design exceptions for now (amber on the nav and the pending dot, card
shadows, radius scale, spring motion); they are inventoried in phase 3
(`docs/design/template-differences.md`, not created here).

**Dependencies**: T223.

## Objective

The three skills are present unchanged except for the documented local adaptation, and
`frontend-patterns` states nudge's visual system in its own tokens.

## Step 1 — Vendor the three skills

Copy from `/home/cibran/workspace/fastapi-react-template/.claude/skills/`:
`modern-web-guidance/` (SKILL.md, guides/, LICENSE, UPSTREAM.md), `frontend-design/` (SKILL.md,
LICENSE.txt, UPSTREAM.md), `security-audit/` (all files). Then:

- `diff -r` each copy against the template: identical except `UPSTREAM.md`.
- Edit each `UPSTREAM.md`'s "local adaptation" paragraph for nudge: `frontend-design` → its design plan
  is nudge's visual system in `frontend-patterns`; `modern-web-guidance` → the Docker command is
  unchanged (`node:24-alpine`, never `npx` on the host); `security-audit` → guidance mode by default,
  a full audit only when the user asks, and findings of an audit never go into the public repo.
- `security-audit` ships `validate-*.cjs` scripts and their tests: they run only inside a Node
  container, never on the host. Say so in its `UPSTREAM.md`.

## Step 2 — Visual system section in frontend-patterns

Add a "Visual system" section to `.claude/skills/frontend-patterns/SKILL.md`, written from
`frontend/src/index.css` and the existing rules (T145 colour roles, T146 type scale, T147 dark theme,
T150 buttons and hit areas, T153 edit mode), in the shape of the template's section:

- A token table (light / dark / use) for primary, on-primary, brand, danger, success, page, surface,
  text, text-2/3, border, outline — values read from `index.css`, not from the template.
- Rules nudge follows, as the template states them: 4.5:1 text and 3:1 controls in both schemes,
  visible 2 px focus, 44 px targets, sentence case, progressive disclosure, copy that says what
  happens and what to do, motion only in answer to an action, reduced motion respected.
- **Exceptions kept for now**: amber (`--c-brand`) on the nav's current tab and the pending dot, card
  shadows (`--shadow-card`), the 4–12 px radius scale, the nav's spring easing — "recorded for a
  future redesign; the inventory lands in `docs/design/template-differences.md` (phase 3)". Phase 2
  changes the nav: do not describe the new nav here.
- New screens: critique with screenshots in light, dark and at 320 px with Extra large text, using
  `frontend-design`'s process and the matching `modern-web-guidance` guides.

## Step 3 — CLAUDE.md skills table

Add the rows from the template: `modern-web-guidance` (any HTML/CSS/client-side JS: search and read
the matching guides first; CLI in Docker), `frontend-design` (new screens or visual changes: follow
the visual system in `frontend-patterns`, critique with screenshots), `security-audit` (security
questions and reviews in guidance mode; a full audit only on request). Add the note that they are
vendored, with `UPSTREAM.md`, and that their content is agent instructions — review the upstream diff
before updating.

## Step 4 — Smoke-test the guidance CLI

Run one search through Docker as the skill documents (e.g. `"bottom navigation bar"`, useful for
phase 2) and save the output.

## DoD — Definition of Done

1. `diff -r` between each vendored skill and the template's copy shows only `UPSTREAM.md`.
2. Each `UPSTREAM.md` names its source commit, licence and nudge's local adaptation.
3. `frontend-patterns` has a `## Visual system` section whose hex values all appear in
   `frontend/src/index.css`.
4. The section lists the four kept exceptions.
5. The guidance CLI search returns JSON results from inside Docker.
6. CLAUDE.md's skills table has the three rows.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Vendored copies | `for s in modern-web-guidance frontend-design security-audit; do diff -r /home/cibran/workspace/fastapi-react-template/.claude/skills/$s .claude/skills/$s; done` | `vendored_diff.txt` | only `UPSTREAM.md` differs |
| 2 | Upstream notes | `grep -n -i -E 'commit\|licen\|nudge' .claude/skills/*/UPSTREAM.md` | `upstream.txt` | all three present per file |
| 3 | Token values | extract `#[0-9a-fA-F]{6}` from the Visual system section and `grep -c` each in `frontend/src/index.css` | `tokens.txt` | every count ≥ 1 |
| 4 | Exceptions | `grep -n -i -E 'exception\|shadow-card\|radius\|spring\|brand' .claude/skills/frontend-patterns/SKILL.md` | `exceptions.txt` | four exceptions listed |
| 5 | CLI smoke test | the `docker run … modern-web-guidance@1.0.2 search "bottom navigation bar" …` command from the skill | `mwg_search.txt` | a JSON array with ≥ 1 `id` |
| 6 | Skills table | `grep -n -E 'modern-web-guidance\|frontend-design\|security-audit' CLAUDE.md` | `skills_table.txt` | three rows |

## Files to create/modify

| File | Action |
|------|--------|
| `.claude/skills/modern-web-guidance/**` | CREATE (vendored) |
| `.claude/skills/frontend-design/**` | CREATE (vendored) |
| `.claude/skills/security-audit/**` | CREATE (vendored) |
| `.claude/skills/frontend-patterns/SKILL.md` | MODIFY (Visual system section) |
| `CLAUDE.md` | MODIFY (skills table) |
