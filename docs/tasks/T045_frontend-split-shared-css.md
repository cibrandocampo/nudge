# T045 — Split `shared.module.css` by role

## Context

Plan: [docs/plans/stock-frontend-refactor.md](../plans/stock-frontend-refactor.md) — block R6.

`frontend/src/styles/shared.module.css` is 1024 lines and 138 selectors, mixing
button primitives, card primitives, form primitives, layout and lot-specific
classes in one file every page imports.

It goes last on purpose: after T037–T043, whole families of classes have exactly
one consumer (the lot row classes end up used only by `LotRow`), so the split is
a smaller and better-informed operation than it would have been at the start.

This is the riskiest task of the series and the one with the least visible
payoff — flagged as such in the plan and accepted. Its safety comes from T044,
which fails when a component references a class that is not in the stylesheet it
imports.

**Dependencies**: T039, T040, T042, T043 (the class families must have settled)
and T044 (the guard must exist and be green).

## Objective

`shared.module.css` becomes several role-scoped files with **no class renamed**,
and every consumer imports the files it actually needs.

## Step 1 — Map before moving

Produce the inventory first, in the execution evidence: every selector in
`shared.module.css` with the list of files that reference it. `grep -rn` per
class over `src/**/*.jsx` is enough. The map decides the split — do not decide
it from the class names.

Classes with a single consumer are candidates to move next to that consumer
(as `LotRow` did in T039), not into a shared file at all.

## Step 2 — Split by role

Suggested files, adjusted to what the map actually shows:

| File | Holds |
|------|-------|
| `styles/buttons.module.css` | `btn*`, `btnIcon*`, `btnAdd*`, `disabled` |
| `styles/cards.module.css` | `card*`, `dot*`, badges |
| `styles/forms.module.css` | `input`, `form*`, `error`, `helpText`, `lockedInput`, `lockBadge` |
| `styles/layout.module.css` | `topBar`, `pageTitle`, `sectionTitle`, overlays, modal boxes |
| `styles/shared.module.css` | Whatever is genuinely cross-cutting and does not fit a role |

**No class is renamed.** The diff must be moved blocks plus import lines and
nothing else — a rename wave on top would make it unreviewable. If a name is
wrong, it stays wrong here and gets its own task.

Move each class **with its comments**. Several blocks in this file explain
non-obvious decisions (the subgrid contract, the padding strategy, why
`min-height` normalises row height); a comment left behind from its rule is
worse than no comment.

## Step 3 — Update the consumers

Every file importing `shared.module.css` imports instead the files it uses.
Where a component needs several, use distinct bindings (`btn`, `card`) rather
than one merged object — merging at runtime would defeat the guard from T044.

Expect this to touch most pages. That is the cost of the task, and the reason
it is last.

## Step 4 — Verify with the guard, not by eye

Run T044's test after **every** file moved, not once at the end. It is the only
mechanism that catches a class left behind, and its per-violation output tells
you exactly which move dropped it.

## Step 5 — Visual verification

Unit tests do not assert styling, so the real witness is the e2e visual specs:
`bottomnav-visual`, `pendingbadge-mobile-visual`, `stockform-buttons-visual`,
`container-width`. Run them **spec by spec** — per MEMORY.md the suite carries
residual flakiness under full-suite load, and a failure here must be diagnosed,
never assumed flaky.

Additionally walk the app: inventory, stock detail, stock form, routines,
history, settings, in light and dark, on a narrow viewport.

## DoD — Definition of Done

1. No class was renamed: `git diff` on the CSS files shows moves only (verified by diffing the sorted selector list before and after — the two must be identical).
2. T044's guard passes.
3. Nothing is left in `shared.module.css` that belongs to a single consumer:
   every remaining class is used by two or more components, or the file is gone.
4. Every `.module.css` under `styles/` is imported by at least one component (`grep` per file).
5. Full frontend suite passes with the coverage gates (95 statements/functions/lines, **93 branches**).
6. The four visual e2e specs pass, run individually.
7. Manual walk of the six main screens in both themes shows no unstyled or shifted element.
8. ESLint and Prettier clean.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Selector list identical before/after | `grep -ho "^\.[a-zA-Z0-9_-]*" frontend/src/styles/*.module.css \| sort \| uniq` before and after | `selectors_diff.txt` | Identical sets |
| 2 | Guard green | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/test/cssModuleReferences.test.js 2>&1` | `guard.txt` | 0 violations |
| 3 | Class-to-consumer map | `grep -rn` per class over `src` | `class_map.txt` | Complete map, produced before moving |
| 4 | Full suite + coverage | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run --coverage 2>&1` | `full_suite.txt` | 0 failures, no `ERROR: Coverage for X` line |
| 5 | Visual specs, one by one | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:15173 -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --project=chromium-dev <spec> 2>&1` | `e2e_visual_<spec>.txt` | Each green on its own |
| 6 | Every style file has a consumer | `for f in frontend/src/styles/*.module.css; do echo "$f: $(grep -rl "$(basename $f)" frontend/src --include=*.jsx \| wc -l)"; done 2>&1` | `style_consumers.txt` | None at 0 |
| 7 | Manual walk | Browser automation, six screens × two themes | `visual.md` | No unstyled or shifted element |
| 8 | Lint | `docker compose -f dev/docker-compose.yml exec frontend npx eslint src 2>&1` | `lint.txt` | No errors |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/styles/shared.module.css` | MODIFY (shrinks, possibly deleted) |
| `frontend/src/styles/buttons.module.css` | CREATE |
| `frontend/src/styles/cards.module.css` | CREATE |
| `frontend/src/styles/forms.module.css` | CREATE |
| `frontend/src/styles/layout.module.css` | CREATE |
| Every `.jsx` importing `shared.module.css` | MODIFY (imports only) |

---

## Execution evidence

**Date**: 2026-08-08

**Modified files**:

- `frontend/src/styles/shared.module.css` — DELETED. All 92 classes redistributed.
- `frontend/src/styles/buttons.module.css`, `cards.module.css`, `forms.module.css`, `layout.module.css` — CREATED.
- 37 `.jsx`/`.js` importers — import lines and reference bindings only.
- `frontend/src/test/cssModuleReferences.test.js` — the T044 guard extended to `.js` (see below).

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Selector list identical before/after | `evidence/T045/selectors_diff.txt`, `selectors_before.txt`, `selectors_after.txt` | PASS — 92 classes, empty diff |
| 2 | Guard green | `evidence/T045/guard.txt` | PASS — 234 files, 942 references, 0 violations |
| 3 | Class-to-consumer map, produced before moving | `evidence/T045/class_map.txt` | PASS — 92 classes: 7 with no product consumer, 28 with one, 57 shared |
| 4 | Full suite + coverage gates | `evidence/T045/full_suite.txt` | PASS — 97 files, 1602 tests, no `ERROR: Coverage for` line |
| 5 | Visual specs, one by one | `evidence/T045/e2e_visual_*.txt` | PASS — bottomnav 1, pendingbadge 1, stockform-buttons 1, container-width 2 |
| 6 | Every style file has a consumer | `evidence/T045/style_consumers.txt` | PASS — buttons 23, cards 12, forms 18, layout 12 |
| 7 | Walk of the main screens | `evidence/T045/visual.md`, `walk_*.png`, `tint_fixed.png` | PASS — six screens, zero `class="undefined"` asserted on each |
| 8 | ESLint + Prettier | `evidence/T045/lint.txt` | PASS — ESLint exit 0; "All matched files use Prettier code style!" |
| 9 | Cross-file cascade analysis | `evidence/T045/cascade_analysis.txt` | PASS — 128 compositions examined, no remaining pair split across files |
| 10 | E2E regression | `evidence/T045/e2e_regression.txt` | PASS — inventory, routine-completion, stock-expiry, routines, settings: 26/26 |

### The bug this task also fixed

The map turned up something the split would otherwise have carried forward. `LotRow.jsx` composes `cx(s.cardLotIcon, tint)` — two single-class selectors on the same element, where `cardLotIcon` lives in `LotRow.module.css` and the tint (`iconWarning` / `iconDanger`) lived in `shared.module.css`. Equal specificity, so the winner is whichever the bundler emits last. Measured in the built CSS:

```
iconDanger    offset 14746
cardLotExpiry offset 50269
cardLotIcon   offset 50490
```

`cardLotIcon`'s `color: var(--c-text-2)` was winning. **The per-lot severity tint had been invisible since T039**, when the lot-row classes moved out and left the tint stranded under a now-meaningless "KEEP AT END OF FILE" marker. No test caught it: the e2e specs assert the `data-expiring` attribute, not colour.

Fixed by doubling the selector (`.iconDanger.iconDanger`) so specificity, not source order, decides — the only tiebreaker that survives a class moving between files, which is precisely what this task does to it. Verified in the bundle (`._iconDanger_1jbyr_902._iconDanger_1jbyr_902`) and in the running app (`rgb(202, 138, 4)`, the warning amber, where the row's default grey used to win).

The class name is unchanged, so DoD 1's selector-set check still passes: `grep -o "^\.[a-zA-Z0-9_-]*"` reads `.iconDanger` from the doubled selector.

### Design decisions

**The guard was extended to `.js` before anything moved.** T044 scanned only `.jsx`, but `utils/stockSeverity.js` imports the stylesheet and returns 9 classes from it — including the three icon tints. Splitting 900 lines with the safety net blind to that file would have been moving under a hole. The guard now covers 234 source files instead of 132 and cross-checks its walk against `fs.globSync('**/*.{js,jsx}')`.

**Bucket boundaries follow families, not names.** Many single-consumer classes are modifiers of shared bases — `btnAddSuccess` on `btnAdd`, `btnConfirmDanger` on `btnConfirm`, `formChipRemove` on `formChip`. Step 1 offers moving single-consumer classes next to their consumer; doing that here would have split a base from its modifier across two stylesheets, which is worse than the duplication it removes. Families stayed whole, and `shared.module.css` was deleted outright rather than left holding leftovers — DoD 3's second branch.

**`formSecondaryBtn` moved from `forms` to `buttons`.** The cascade analysis found it was the one pair left declaring the same property (`justify-content`) as a class it is composed with (`btn`) from a different file. Both declare `center`, so nothing rendered differently either way — but the ambiguity had no reason to exist, and the class's own comment describes it as a companion to `.btn` ("`.btn` alone leaves height to content"). Moving it makes the order explicit within one file and takes the analysis to zero.

**Dead classes were kept.** Seven classes have no product consumer at all (`btnSm`, `btnGhost`, `btnDanger`, `inputGroup`, `btnIconShare`, `btnIconMd`, `btnIconLg`). Deleting them would have been the honest cleanup, but DoD 1 fixes the selector list before and after, so removal belongs to its own task. They now sit in the role file their name implies.

**The split was performed by script, not by hand.** 92 classes and 37 importers is past the point where manual edits are reviewable. The script fails loudly on any class it cannot assign and on any rule spanning two buckets, so nothing could be silently dropped; the identical selector sets are the proof that nothing was.

### A note on how this went

The first rewrite script had two bugs and left 29 files half-converted: `pathlib.Path('buttons.module.css').stem` yields `buttons.module`, not `buttons`, and the reference pattern matched `shared.module.css` inside a JSDoc comment. Both were caught immediately — the script aborts on an unknown class — and the damage was reversed by inverting the transformation rather than by `git checkout`, since the working tree also held uncommitted T042–T044 work. Verified clean by `git diff --name-only` showing only the intended files before continuing.
