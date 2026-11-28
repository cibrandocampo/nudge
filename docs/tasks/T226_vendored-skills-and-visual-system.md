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

## Execution evidence

**Date**: 2026-11-28
**Modified files**:
- `.claude/skills/modern-web-guidance/**`, `.claude/skills/frontend-design/**`, `.claude/skills/security-audit/**` — copied from the template (same upstream commits); each `UPSTREAM.md` gains an "In Nudge" section.
- `.claude/skills/modern-web-guidance/SKILL.md` — the template's one Mantine line replaced by nudge's primitives (`ModalFrame`, CSS modules, `index.css` tokens), recorded in its `UPSTREAM.md`.
- `.claude/skills/frontend-patterns/SKILL.md` — new `## Visual system` section (tokens from `index.css`, type scale, buttons, rules, the four exceptions kept, process for new screens); stale content removed from "CSS conventions" (the six-value type scale superseded by T146's `--fs-*` tokens, the T150-superseded button sizes, `--c-muted`, the 540 px width — the layout is 600 px).
- `CLAUDE.md` — three skills rows and the vendored-skills note.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Vendored copies vs template | `docs/tasks/evidence/T226/vendored_diff.txt`, `mwg_skill_diff.txt` | PASS with one documented deviation: `UPSTREAM.md` ×3 and the Mantine line of `modern-web-guidance/SKILL.md` (a component library nudge does not have) |
| 2 | Upstream notes: commit, licence, nudge | `docs/tasks/evidence/T226/upstream.txt` | PASS (all three files) |
| 3 | Every hex in the Visual system exists in `index.css` | `docs/tasks/evidence/T226/tokens.txt` | PASS (24 values, none with count 0) |
| 4 | Four exceptions listed | `docs/tasks/evidence/T226/exceptions.txt` | PASS |
| 5 | Guidance CLI in Docker | `docs/tasks/evidence/T226/mwg_search.txt` | PASS (JSON array, 10 ids, incl. `navbar`) |
| 6 | Skills table rows | `docs/tasks/evidence/T226/skills_table.txt` | PASS |

### Design decisions

- DoD 1 asked for "only `UPSTREAM.md`" differences; the Mantine line would have told the agent to prefer components nudge does not have, so it was adapted the same way the template adapted upstream, and recorded.
- The stale "Typography scale" and "Buttons — 3 standard sizes" subsections contradicted the tokens and the T150 button system; the Visual system replaces them instead of living next to them.

## QA — RETURNED (round 1)

**Date**: 2026-11-28

Documentation/config only (vendored skills, `frontend-patterns`, CLAUDE.md): no frontend source, CSS,
test or dependency changed, so lint, unit suites, coverage, builds and E2E are N/A. The `validate-*.cjs`
scripts were not run (nothing to validate; never on the host).

| # | Check | Evidence | Result |
|---|-------|----------|--------|
| 1 | Vendored copies vs template | `docs/tasks/evidence/T226/qa/vendored_diff.txt` | PASS — `UPSTREAM.md` ×3 plus the documented Mantine line of `modern-web-guidance/SKILL.md` (recorded in its `UPSTREAM.md` and the Design decisions) |
| 2 | Each `UPSTREAM.md`: source commit, licence, nudge adaptation; licence files present | `docs/tasks/evidence/T226/qa/upstream.txt` | PASS |
| 3 | Every hex of the Visual system appears in `index.css` (24 values) | `docs/tasks/evidence/T226/qa/tokens.txt` | PASS |
| 4 | Four exceptions listed | `docs/tasks/evidence/T226/qa/exceptions.txt` | PASS |
| 5 | Guidance CLI search in Docker returns JSON (10 ids, incl. `navbar`) | `docs/tasks/evidence/T226/qa/mwg_search.txt` | PASS |
| 6 | CLAUDE.md: three rows and the vendored note | `docs/tasks/evidence/T226/qa/skills_table.txt` | PASS |
| 7 | Content accuracy: 25 claims checked, light **and** dark per token | `docs/tasks/evidence/T226/qa/claims_ledger.txt`, `visual_claims.txt` | FAIL (3 mismatches) |

### Blockers
- **B1**: `.claude/skills/frontend-patterns/SKILL.md:180` — `--c-warning-text` dark column is "—", but
  both dark blocks set it to `#fcd34d` (`frontend/src/index.css:133`, `:182`). DoD check 3 only proves
  the hex exists somewhere; the column is wrong. Ledger #7.
- **B2**: `.claude/skills/frontend-patterns/SKILL.md:231-232` — "the bottom nav's block slides on a 240 ms
  spring (`cubic-bezier(0.34, 1.25, 0.64, 1)`)": the block (`.indicator`) slides on
  `240ms cubic-bezier(0.2, 0.8, 0.2, 1)` with a "No overshoot" comment (`Layout.module.css:62-83`); the
  spring (`--nav-spring`) drives the icon's press scale and fill grow (`.iconWrap` :102, `.iconFill` :124).
  This is one of the four recorded exceptions, so phase 3 would inventory the wrong thing. Ledger #20.
- **B3**: `.claude/skills/frontend-patterns/SKILL.md:186` and `:206` — `--c-ring` is given as "Focus ring"
  and the rule says focus is "always visible (`--c-ring`)", but the global ring is
  `:focus-visible { outline: 2px solid var(--c-primary); outline-offset: 2px }` (`index.css:252-254`);
  `--c-ring` only feeds `--shadow-focus` on inputs (`forms.module.css:38`, `LoginPage.module.css:141`) and
  `InventorySearchBar`. Step 2 also asked for "visible 2 px focus", which the rule omits. Ledger #12.

### Observations (non-blocking)
- `frontend-patterns:174`: the nav's current tab is `--c-nav-active` (`#2a2e42` in dark), not
  `--c-primary`. Ledger #21.
- `frontend-design/UPSTREAM.md:18` says a redesign "starts from `docs/design/template-differences.md`",
  which does not exist until phase 3; the Visual system section words it correctly ("lands in").
- Below the new section, "Selectable list items" still uses literal `font-size: 1.1rem`, `border-radius: 8px`
  and `--c-border` on control edges, and "Active-state buttons" uses opacity, against the rules the new
  section states (T145/T146); it also names `LotSelectionModal`. Out of this task's listed removals;
  worth a follow-up.

## Execution evidence — round 2

**Date**: 2026-11-28

- **B1** `--c-warning-text` dark value: `#fcd34d` (`index.css:133`, `:182`), now in the dark column.
- **B2** spring exception: the spring (`--nav-spring`, `cubic-bezier(0.34, 1.25, 0.64, 1)`, 240 ms) is on the icons' press scale and fill (`Layout.module.css:102,124`); the current-tab block slides in 240 ms on `cubic-bezier(0.2, 0.8, 0.2, 1)` without overshoot (`:62-83`). The exception now says exactly that; the master plan's phase-2 sentence was corrected to match.
- **B3** focus: the global `:focus-visible` is a 2 px `--c-primary` outline, 2 px offset (`index.css:252-254`); `--c-ring` is the input focus shadow (`--shadow-focus` in `forms.module.css:38`, `LoginPage.module.css:141`, and the search bar). Token row and rule rewritten; "2 px" included.
- Observation fixed too: `--c-nav-active` (`#454961` / `#2a2e42`) added to the token table; `--c-primary`'s row no longer claims the nav's current tab.
- Observation → issue #154: the older "Selectable list items" and "Active-state buttons" sections contradict the visual system.
- The hex check of DoD 3 only proved presence anywhere in `index.css`; the light and dark column of each row were re-checked by hand against the light block and both dark blocks for this round.

## QA — APPROVED (round 2)

**Date**: 2026-11-28

Documentation/config only (vendored skills, `frontend-patterns`, CLAUDE.md, one plan sentence): no
frontend source, CSS, test or dependency changed, so lint, unit suites, coverage, builds and E2E are
N/A. The `validate-*.cjs` scripts were not run (nothing to validate; never on the host).

| # | Check | Evidence | Result |
|---|-------|----------|--------|
| 1 | Round-1 B1 (`--c-warning-text` dark), B2 (spring vs block slide), B3 (focus ring) and the `--c-nav-active` observation | `docs/tasks/evidence/T226/qa/round2_blockers.txt` | PASS |
| 2 | Light **and** dark column of every token row vs the light block (1-100) and both dark blocks (109-157, 159-205) of `index.css` | `docs/tasks/evidence/T226/qa/token_columns.txt` | PASS (21 tokens; both dark blocks agree; `--c-brand`, `--c-brand-text`, `--c-warning` have no dark override, so "same" / `#fcd34d` is right; `--c-pressed` mixes 82 % black / 78 % white) |
| 3 | Vendored copies vs template | `docs/tasks/evidence/T226/qa/vendored_diff.txt` | PASS (`UPSTREAM.md` ×3 and the documented Mantine line of `modern-web-guidance/SKILL.md`) |
| 4 | Each `UPSTREAM.md`: commit, licence, nudge adaptation | `docs/tasks/evidence/T226/qa/upstream.txt` | PASS |
| 5 | Every hex of the Visual system appears in `index.css` (25 values) | `docs/tasks/evidence/T226/qa/tokens.txt` | PASS |
| 6 | Four exceptions; spring on `.iconWrap`/`.iconFill` (`Layout.module.css:102,124`), block on `cubic-bezier(0.2, 0.8, 0.2, 1)` (:82); radius 4-12 px; `--shadow-card`; `cards.dotBrand` | `docs/tasks/evidence/T226/qa/exceptions.txt`, `round2_blockers.txt` | PASS |
| 7 | Guidance CLI search in Docker (10 ids, incl. `navbar`) | `docs/tasks/evidence/T226/qa/mwg_search.txt` | PASS |
| 8 | CLAUDE.md: three rows and the vendored note | `docs/tasks/evidence/T226/qa/skills_table.txt` | PASS |

### Observations (non-blocking)
- Round-1 observation still open: `frontend-design/UPSTREAM.md:18` says a redesign "starts from
  `docs/design/template-differences.md`", which does not exist until phase 3.
- Issue #154 (older "Selectable list items" / "Active-state buttons" sections) was opened for the other
  round-1 observation.
