# Frontend UX audit — usability, consistency and colour

## Context

Nudge's frontend has grown feature by feature (routines, inventory, lots,
sharing, offline, regulatory data) and each series polished its own screens.
Nobody has looked at the app *as a whole* against established usability
guidelines. Testing PR #105 on a real phone (2026-11-18) surfaced a pattern
rather than isolated bugs:

- controls that look disabled when they are not (grey `.btnIcon`, the pin's pale
  "on" state, the grey group pill, the pale lot trash `--c-delete`);
- touch targets sized for a mouse (`.btn` ≈ 30 px tall at 0.8rem, icon
  buttons 32 px);
- per-component state that should be coordinated (regulatory chips that piled
  up instead of opening one at a time);
- an action living inside a list it does not belong to ("Add lot" inside the
  lots table).

Those were fixed one by one. This plan is the step back: **audit the whole
frontend first**, produce a prioritised and evidenced report, and only then
plan improvements on what the user approves.

The audience makes this matter more: the app is used by the user and family,
**older people**, and the general public (self-hosted by third parties). Older
users are exactly the ones hurt by small text, low contrast and small targets.

## Decisions confirmed with user

| Topic | Decision |
|-------|----------|
| Deliverable | **Audit first.** This plan produces a report with prioritised findings. Improvements get their own plan(s) afterwards, on what the user approves |
| Colour palette | **Open to a redesign**, primary colour included. The audit evaluates the current palette and proposes alternatives |
| Scope | **Mobile (real Android device + emulation) as the priority**, plus **desktop** layouts and a **dark mode** evaluation (it does not exist today) |
| Not in scope | Django admin |
| Accessibility bar | **WCAG 2.2 AA is mandatory**: 4.5:1 text, 3:1 non-text (icons, borders of controls, focus), targets ≥ 24 px (2.5.8), visible focus. 44–48 px targets are the *usability* goal on touch, above the AA floor |
| Users | User & family, **older people**, general public |
| Report format | **A private claude.ai page with annotated screenshots**, contrast tables and palette comparison, plus a Markdown source in `docs/plans/` |
| Report language | **Spanish** for the report, the published page and the task files (like the existing tasks). This plan stays in English, like the other plans |
| Uncommitted `/fix` changes | **Audit on top of them** (bigger lot-entry buttons, navy pin, outlined group pill, one-chip-at-a-time, "Add lot" out of the lots table). They are pushed later |

## Design proposal

The audit is four passes over the app, each producing evidence, then one
synthesis. Nothing in the app's code changes; all tooling is ad-hoc and lives
outside the repo (see *Tooling*).

### Pass 1 — Reference framework

Research the current versions of the main guidelines and condense them into a
single **checklist** the rest of the audit scores against. Each item names its
source, so every finding can cite one. Sources:

- **Nielsen's 10 usability heuristics** (NN/g) — the backbone for severity
  scoring (0–4 scale).
- **WCAG 2.2 AA** — the mandatory bar. Criteria with direct impact here: 1.4.3
  contrast, 1.4.11 non-text contrast, 1.4.4 resize text, 1.4.10 reflow, 1.4.12
  text spacing, 2.4.7 / 2.4.11 focus visible and not obscured, 2.5.7 dragging
  movements (**the swipe gestures need a single-pointer alternative**), 2.5.8
  target size, 3.3.x input assistance.
- **Material Design 3** (the platform most users are on: Android) — 48 dp
  targets, colour roles (primary / on-primary / container / surface / error…),
  type scale, state layers (how hover/pressed/disabled must differ).
- **Apple Human Interface Guidelines** — 44 pt targets, Dynamic Type, the
  general iOS expectations of a PWA on iPhone.
- **Laws of UX** — Fitts (target size and distance: thumb zone), Hick (choices
  per screen), Jakob (behave like other apps), proximity / common region
  (what belongs together).
- **Designing for older adults** (NN/g research, W3C WAI "older users") —
  text ≥ 16 px for body, high contrast, explicit labels over icon-only
  controls, forgiving gestures, no time pressure.

The checklist is a section of the report, not a separate deliverable.

### Pass 2 — Screen inventory and screenshot matrix

Every route and its meaningful **states**, captured at three widths:
**360 px** (small Android), **412 px** (Pixel-class, the reference) and
**1280 px** (desktop).

| Area | Screens and states |
|------|--------------------|
| Auth | Login (email step, password step, error), onboarding name step |
| Today (dashboard) | Routines due / not due / overdue, empty, pending-sync badge, swipe in progress, log-date modal, lot-selection modal |
| Routines | Detail, form (new/edit, interval phases), share modal |
| Inventory | List with groups and pins, search and filter chips, alert banner (collapsed/expanded), empty, swipe/−1 |
| Product | Detail (with/without regulatory data, owner/recipient), lots table, add-lot entry and form, scanner (fallback states), consume modals, group picker |
| Product form, groups | New/edit stock, stock groups page |
| History | List, filters, date range picker, notes editor |
| Settings | Every section, change password, install card |
| Cross-cutting | Offline banner and locked routes, toasts (success/error), confirm/conflict modals, install banner/sheet, loading and error states |

The main language is Spanish. Galician and English are checked on the screens
with the longest strings, for truncation and overflow only.

### Pass 3 — Automated measurements

Run on every captured screen, with numbers in the report:

1. **axe-core** (WCAG 2.2 AA rules): violations per screen, deduplicated by
   rule.
2. **Contrast matrix of the colour tokens** against their real backgrounds.
   Already measured on 2026-11-18 (see *Preliminary findings*).
3. **Touch-target scan**: every interactive element's rendered box, flagged
   below 24 px (AA failure) and below 44 px (usability goal), with its
   spacing to neighbours.
4. **Design-system inventory from the CSS**: distinct font sizes, colours
   outside tokens, button variants, icon sizes, radii, spacing values. How
   many concepts the UI really uses versus how many it should.
5. **Text scaling**: the app at browser zoom 200 % and at Android's largest
   system font size. Nothing should be cut off or overlap (1.4.4, 1.4.10).

### Pass 4 — Real device walk-through (Android via adb)

Things emulation cannot judge, done by hand on the user's phone with
screenshots (`adb exec-out screencap`) and touch driven through CDP:

- one-handed reach (thumb zone) of the primary actions on each screen;
- swipe gestures: discoverability, accidental triggers while scrolling, the
  non-swipe alternative;
- the on-screen keyboard covering inputs and buttons in forms and modals;
- camera and scanner flow, permission prompts;
- installed PWA (standalone) versus browser tab: safe areas, back button;
- the system font size at "largest".

### Palette and dark mode evaluation

- Score the current palette: contrast (table below), **semantic roles**
  (primary, secondary, success/warning/danger, shared, brand, and their
  "on-…" text colours), and whether each role is used for one meaning only.
  Example of the problem today: `--c-success` #22c55e is used for text at
  2.28:1.
- Propose **2–3 alternative palettes**: one that keeps the current identity
  (navy + yellow) and fixes its roles, and one or two real redesigns. Each one
  includes its dark variant.
- **Render each option on the same three screens** (Today, Inventory, Product)
  by overriding the CSS variables in the browser at capture time. No repo
  change, so the user compares real screenshots, not swatches.
- **Dark mode readiness**: how many colours are hard-coded outside the tokens
  (25 `rgba()` literals, raw hex in 4 files today) and what a dark theme would
  cost.

### Synthesis — the report

Each finding records:

| Field | Content |
|-------|---------|
| ID and title | `UX-012 — Icon buttons look disabled` |
| Where | Screens and components (`.btnIcon`, `StockDetailPage` pin…) |
| Evidence | Annotated screenshot, measured number (contrast, px) |
| Guideline | The checklist item(s) it breaks (heuristic #, WCAG criterion, M3/HIG rule) |
| Severity | Nielsen 0–4. Any WCAG AA failure is at least 3 |
| Effort | S / M / L |
| Proposal | What to change, at the level of design, not code |

The report is grouped by theme (visual hierarchy and affordance, touch and
gestures, typography, colour, consistency of components, feedback and
errors, navigation and information architecture, forms, offline, desktop,
older users). It opens with a **top 10** ranked by severity × reach / effort,
followed by the palette options and dark-mode assessment. It closes with a
**proposed split into improvement plans** (e.g. "design tokens and type
scale", "buttons and touch targets", "palette + dark mode"…) for the user to
approve.

### Tooling (outside the repo)

- Screenshot matrix, axe and target scans: Node scripts in the session
  scratchpad, run in the `nudge-e2e` image with the script mounted into `/e2e`
  (MEMORY: "ad-hoc browser checks"). `@axe-core/playwright` is installed
  inside that throwaway container, not added to `e2e/package.json`.
- Real device: `adb reverse tcp:15173 tcp:15173` (localhost = secure context,
  so the camera works) plus `adb exec-out screencap -p`.
- Evidence (screenshots, raw JSON from the scans) under
  `docs/plans/frontend-ux-audit/` — gitignored with the rest of
  `docs/plans/`, so it survives but is not published to the public repo.

### Preliminary findings (measured 2026-11-18, to be confirmed in the audit)

| Token | Value | Contrast on white | AA for text (4.5) | AA for UI (3.0) |
|-------|-------|-------------------|-------------------|-----------------|
| `--c-primary` / `--c-text` | #454961 | 8.83 | ✅ | ✅ |
| `--c-text-2` | #6c7188 | 4.82 | ✅ (barely; 4.62 on `--c-bg`) | ✅ |
| `--c-text-3` | #a1a1aa | **2.56** | ❌ | ❌ |
| `--c-success` | #22c55e | **2.28** | ❌ | ❌ |
| `--c-warning` | #ca8a04 | **2.94** | ❌ | ❌ |
| `--c-danger` | #ef4444 | 3.76 | ❌ | ✅ |
| `--c-delete` | #fca5a5 | **1.90** | ❌ | ❌ |
| `--c-shared` | #4a56a1 | 6.69 | ✅ | ✅ |
| `--c-brand` text | #78350f on #fcd34d | 6.29 | ✅ | ✅ |

From the CSS inventory:

- **20 distinct font sizes**, from 0.6 rem (≈ 9.6 px) to 1.5 rem. There is no
  type scale, and 0.6–0.75 rem is used ~50 times, which is too small for older
  users.
- **27 classes in `buttons.module.css`**, some overlapping (`btnIcon`,
  `btnIconOutline`, `btnIconAction`, `btnIconShared`, `btnIconDelete`, …).
- Icon buttons are 32 px and `.btn` is ≈ 30 px tall: above the 24 px AA floor,
  below the 44/48 px touch goal.
- Both swipe gestures (complete a routine; consume a stock, in T130) fall under
  WCAG 2.5.7 and need a single-pointer alternative that is reachable without
  knowing the gesture.
- There is no `prefers-color-scheme`, so no dark mode.

## Scope

### What is included
- The four passes and the palette/dark-mode evaluation above, on every route
  of the app at 360 / 412 / 1280 px, plus the real-device pass.
- The report (claude.ai page + Markdown source) with prioritised findings,
  palette options rendered on real screens, and a proposed split into
  improvement plans.

### What is NOT included
- **Any change to the app's code.** Fixes come in later plans.
- Adding axe or other tooling to the repo or CI. It can be proposed as a
  finding.
- The Django admin, the landing page and the emails.
- Usability testing with other people (interviews, sessions). The audit is
  expert review plus measurements. A short test script for family members
  could be a later recommendation.
- iOS real-device testing (no device available); iOS is covered by the HIG
  checklist and WebKit emulation only.

## Affected layers

| Layer | Impact |
|-------|--------|
| Backend (Django/DRF) | None. Read-only use of the seeded dev stack |
| Frontend (React/Vite) | None (audited, not modified) |
| Celery/Redis | None |
| Infrastructure (Docker) | None. Throwaway runs of the `nudge-e2e` image |
| Database (PostgreSQL) | None beyond the seed. Captures may `resetSeed` for known states |

## Implementation order

1. **Reference framework**: research the guidelines (current versions, with
   sources) and write the scored checklist.
2. **Screenshot matrix + automated measurements**: capture script for all
   routes, states and widths; axe, target scan, CSS inventory, text-scaling
   captures.
3. **Real-device pass** on the Android phone (needs it connected and
   authorised for adb).
4. **Palette and dark mode**: score the current palette, design 2–3
   alternatives with dark variants, render them on Today / Inventory /
   Product.
5. **Synthesis**: findings, severity and effort, top 10, proposed improvement
   plans; publish the page and write the Markdown source.

Steps 2 and 3 can overlap; 4 needs the CSS inventory from 2; 5 needs all.

## Critical files

Read, not modified:

| File | Why |
|------|-----|
| `frontend/src/index.css` | Colour, radius, shadow tokens: the palette under evaluation |
| `frontend/src/styles/{buttons,cards,forms,layout}.module.css` | Shared components: button variants, cards, form controls, layout |
| `frontend/src/components/*.module.css`, `frontend/src/pages/*.module.css` | Per-component styles: where sizes and colours drift from the tokens |
| `frontend/src/App.jsx` | Route list for the screen inventory |
| `frontend/src/i18n/{es,gl,en}.json` | Wording consistency, longest strings |
| `e2e/tests/helpers/*`, `e2e/constants.js` | Login and seed fixtures reused by the capture script |
| `docs/design-poc.html` | The original design intent the tokens came from |
| `docs/plans/mobile-routines-visual-polish.md`, `inventory-at-scale.md` | Decisions already made (chevron, strip colours, bottom bar, row density) that the audit must respect or explicitly challenge |

Created: `docs/plans/frontend-ux-audit-report.md` and
`docs/plans/frontend-ux-audit/` (evidence), plus the published page.

## Risks and considerations

- **Earlier UX decisions.** Several plans recorded deliberate choices (only the
  active tab shows its label, a bare chevron, grey package icon when fine…).
  The audit must not silently contradict them. When it disagrees, it says so
  as a finding that cites the original decision.
- **Seed state drifts.** A concurrent E2E run reseeds the database mid-capture
  (MEMORY). Don't overlap runs, and use `resetSeed` before the matrix so the
  states are known and reproducible.
- **Time-of-day states.** "Due / overdue" depend on the clock. Captures pin the
  timezone (Europe/Madrid) and accept that some states need seed tweaks.
- **The real device must be connected.** `adb devices` was empty when this
  plan was written. Step 3 waits for the phone.
- **Emulated touch is not a thumb.** Emulation measures targets but cannot
  judge reach or swipe feel. That is why step 3 exists.
- **The published page shows the app.** Screenshots contain seed data only
  (fake people and products). Nothing personal is published, and the page is
  private by default.
- **Scope creep.** Findings will tempt immediate fixes. The rule of this plan
  is to fix nothing, and record everything with a severity.
- **The audit includes the uncommitted `/fix` changes.** If PR #105 changes
  before the audit ends, the screens affected are re-captured.

## Open design decisions

None. All closed with the user on 2026-11-18.
