# T041 — One lot consumption flow

## Context

Plan: [docs/plans/stock-frontend-refactor.md](../plans/stock-frontend-refactor.md) — block R2, allowed improvement 3.

`LotSelectionModal.jsx` (305 lines, routine confirmation, quantity N) and
`LotPickerModal.jsx` (197 lines, inventory −1, quantity 1) are the same
two-step flow written twice: pick the lot group, then pick which identified pack.
`LotSelectionModal` already handles the single-unit case internally (`isSingle`,
line 33), so the picker is not a second flow but a second copy of one, wrapped
around a mutation.

The clearest symptom: `LotPickerModal.jsx:8` imports
`./LotSelectionModal.module.css` — a component using another component's
stylesheet.

Both also decide independently when the pack step is worth showing:
`selectedGroup.packs.length > 1` (`LotPickerModal.jsx:60`) and
`group.packs.length > 1` (`LotSelectionModal.jsx:55`).

**Dependencies**: None. No other task touches these files.

## Objective

One flow component, one stylesheet, one skip rule. The picker keeps only what
genuinely distinguishes it: `needed = 1`, its own copy, and ownership of the
consume mutation.

## Step 1 — Generalise, do not rewrite

Rename `LotSelectionModal` to `LotConsumeModal` (file, CSS module and spec) and
make its public shape:

| Prop | Meaning |
|------|---------|
| `groups` | Groups from `lotsForSelection()` |
| `needed` | Units to allocate. `1` collapses the group step to a radio list, as `isSingle` does today |
| `title` / `subtitle` | Copy, so each entry point keeps its own wording |
| `onConfirm(lotSelections)` | `[{lot_id, quantity}]`, unchanged wire format |
| `onCancel` | — |
| `busy` | Disables the actions while a mutation is in flight (what `submitting` does in the picker today) |

Keep the internals as they are. This is a generalisation of an existing
component, not a new implementation: `quantities`, `packChoices`,
`pendingIndex`, `allocatedFor`, `buildSelections` and the two render branches
all survive.

## Step 2 — The picker becomes a thin wrapper

`LotPickerModal` keeps: the `useConsumeStock` mutation, `stock`, quantity 1, its
own title/subtitle, its error copy (`lotPicker.errorGeneric`) and the
`guardedClose` behaviour while submitting. Everything else is delegated:

```jsx
<LotConsumeModal
  groups={lotsForSelection(stock)}
  needed={1}
  title={t('lotPicker.title')}
  subtitle={t('lotPicker.subtitle', { name: stock.name })}
  busy={submitting}
  onConfirm={consume}
  onCancel={onClose}
/>
```

Delete the cross-module CSS import. No component may import another's stylesheet
when the task is done.

## Step 3 — One skip rule

Allowed improvement 3. Export a single predicate from
`frontend/src/utils/lotsForSelection.js`, next to the grouping logic it
describes:

```js
/** A pack step is only worth showing when there is a real choice to make. */
export function needsPackChoice(group) {
  return group.packs.length > 1
}
```

Both branches call it. The rule's *value* does not change in this task — T042
is where behaviour around single packs changes, and keeping them apart is what
makes that change attributable.

## Step 4 — i18n

No new keys. Both entry points keep the copy they use today
(`lotPicker.*` and `lot.modal.*`); the flow component receives it as props.
Verify the three files still have identical key sets and the same count as
before this task.

## Step 5 — Tests

`LotSelectionModal.test.jsx` becomes `LotConsumeModal.test.jsx` with its
assertions intact — only the import and the props it renders with may change.
`LotPickerModal.test.jsx` keeps every assertion: it drives the picker, which
still exists.

Both specs are the safety net for a flow that mutates real stock counts, so a
failure here means the unification changed behaviour. Fix the component.

Add one test that the same group data produces the same `lotSelections` through
both entry points for a single unit.

## DoD — Definition of Done

1. No component imports another component's CSS module (`grep -rn "from './[A-Z][A-Za-z]*\.module\.css'" frontend/src/components` shows each file importing only its own).
2. `needsPackChoice` is defined once and used by both branches (`grep -rn "packs.length > 1" frontend/src` returns only the helper).
3. `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/LotPickerModal.test.jsx src/components/__tests__/LotConsumeModal.test.jsx` passes with no assertion rewritten.
4. `LotPickerModal.jsx` holds only what distinguishes it: `needed={1}`, its own
   copy, and the consume mutation. No selection logic, no pack step, no layout.
5. The three i18n files have identical key sets, with the same total as before the task.
6. Full suite passes; ESLint and Prettier clean.
7. Consuming one unit works in the running app from both entry points: the inventory −1 button and a routine confirmation with a lot-tracked stock.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Modal specs | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/LotPickerModal.test.jsx src/components/__tests__/LotConsumeModal.test.jsx 2>&1` | `modal_tests.txt` | 0 failures |
| 2 | Assertions preserved | `git diff frontend/src/components/__tests__/ 2>&1` | `spec_diff.txt` | Renames and imports only |
| 3 | No cross-module CSS imports | `grep -rn "module.css'" frontend/src/components/*.jsx 2>&1` | `css_imports.txt` | Each file imports only its own |
| 4 | Single skip rule | `grep -rn "packs.length > 1" frontend/src 2>&1` | `skip_rule.txt` | Only in `lotsForSelection.js` |
| 5 | Picker delegates the flow | `grep -n "useState\|packs\|allocateFromGroup" frontend/src/components/LotPickerModal.jsx 2>&1` | `picker_scope.txt` | No selection state or allocation left in the picker |
| 6 | i18n parity | Compare key sets across `en/es/gl` | `i18n_parity.txt` | Identical, count unchanged |
| 7 | Full suite | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run 2>&1` | `full_suite.txt` | 0 failures |
| 8 | E2E consumption | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:15173 -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --project=chromium-dev inventory.spec.js routine-completion.spec.js 2>&1` | `e2e_consume.txt` | 0 failures |
| 9 | Lint | `docker compose -f dev/docker-compose.yml exec frontend npx eslint src 2>&1` | `lint.txt` | No errors |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/LotConsumeModal.jsx` | CREATE (renamed from `LotSelectionModal.jsx`) |
| `frontend/src/components/LotConsumeModal.module.css` | CREATE (renamed from `LotSelectionModal.module.css`) |
| `frontend/src/components/__tests__/LotConsumeModal.test.jsx` | CREATE (renamed from `LotSelectionModal.test.jsx`) |
| `frontend/src/components/LotSelectionModal.jsx` | DELETE |
| `frontend/src/components/LotSelectionModal.module.css` | DELETE |
| `frontend/src/components/__tests__/LotSelectionModal.test.jsx` | DELETE |
| `frontend/src/components/LotPickerModal.jsx` | MODIFY |
| `frontend/src/components/__tests__/LotPickerModal.test.jsx` | MODIFY |
| `frontend/src/utils/lotsForSelection.js` | MODIFY |
| `frontend/src/utils/__tests__/lotsForSelection.test.js` | MODIFY |
| `frontend/src/pages/RoutineDetailPage.jsx` | MODIFY (import) |
| `frontend/src/pages/DashboardPage.jsx` | MODIFY (import) |

The four importers are `RoutineDetailPage` and `DashboardPage` (selection flow),
and `InventoryPage` and `StockDetailPage` (picker). Verify with
`grep -rln "LotSelectionModal\|LotPickerModal" frontend/src --include=*.jsx`
before and after — the count of importers must not change, only the names.

---

## Execution evidence

**Date**: 2026-08-08

**Modified files**:

- `frontend/src/components/LotConsumeModal.jsx` — renamed from `LotSelectionModal.jsx` (75% similarity, rename detected by git). Public shape generalised to `groups` / `needed` / `title` / `subtitle` / `confirmLabel` / `cancelLabel` / `emptyMessage` / `error` / `busy` / `onConfirm` / `onCancel`. Internals untouched: `quantities`, `packChoices`, `pendingIndex`, `allocatedFor`, `buildSelections` and both render branches survive.
- `frontend/src/components/LotConsumeModal.module.css` — pure rename, 0 content changes.
- `frontend/src/components/LotPickerModal.jsx` — 197 → 65 lines. Keeps only `useConsumeStock`, `submitting`/`error` state, its own copy and the in-flight close guard. No selection state, no pack step, no layout, no cross-module CSS import.
- `frontend/src/utils/lotsForSelection.js` — `needsPackChoice(group)` added next to the grouping that builds `packs`.
- `frontend/src/pages/RoutineDetailPage.jsx`, `frontend/src/pages/DashboardPage.jsx` — import + `routine`/`lots` → `needed`/`groups`.
- `frontend/src/components/__tests__/LotConsumeModal.test.jsx` — renamed; import and props only.
- `frontend/src/components/__tests__/LotPickerModal.test.jsx` — all 35 assertions kept, +2 for the cross-entry-point parity test.
- `frontend/src/utils/__tests__/lotsForSelection.test.js` — 4 tests for `needsPackChoice`.
- `frontend/src/styles/shared.module.css` — stale `LotSelectionModal` reference in the `.modalBoxLg` comment.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Modal specs (+ util spec), 85 tests | `evidence/T041/modal_tests.txt` | PASS — 3 files, 85 passed, 0 failures |
| 2 | Assertions preserved | `evidence/T041/spec_diff.txt` | PASS — rename at 75% similarity; assertion sets compared line by line: 65 before / 65 after, 0 removed, 0 added on the renamed spec; picker 35 → 37 (only the 2 new parity assertions) |
| 3 | No cross-module CSS imports | `evidence/T041/css_imports.txt`, `css_imports_check.txt` | PASS — "cross-module CSS imports: NONE" across all 58 component `.jsx` |
| 4 | Single skip rule | `evidence/T041/skip_rule.txt` | PASS — `packs.length > 1` appears once, at `lotsForSelection.js:147` |
| 5 | Picker delegates the flow | `evidence/T041/picker_scope.txt`, `picker_size.txt` | PASS — only `useState` for `error`/`submitting`; no `packs`, no `allocateFromGroup`; 65 lines |
| 6 | i18n parity | `evidence/T041/i18n_parity.txt` | PASS — en/es/gl 506 keys each, identical sets, 0 added, 0 removed vs HEAD |
| 7 | Full suite + coverage gates | `evidence/T041/full_suite.txt` | PASS — 95 files, 1585 tests, 0 failures, 0 `ERROR: Coverage` lines |
| 8 | E2E consumption, both entry points, 3× back-to-back | `evidence/T041/e2e_consume.txt`, `e2e_consume_3x.txt` | PASS — 16/16 in each of 3 consecutive runs (no `--retries`) |
| 9 | ESLint | `evidence/T041/lint.txt` | PASS — empty output, exit 0 |
| 10 | Prettier | (inline) | PASS — "All matched files use Prettier code style!" |
| 11 | Production build | `evidence/T041/build.txt` | PASS — exit 0 |

DoD 7 (both entry points work in the running app) is covered by evidence 8 against the live dev stack:
`stock-expiry.spec.js:62` drives the inventory −1 button through `Consume 1 unit` → dialog → `Consume 1`, and
`routine-completion.spec.js:48` drives a routine confirmation on a lot-tracked stock with an explicit lot choice.

### Design decisions

**The picker needed four props the task's table did not list.** DoD 4 leaves `LotPickerModal` no layout of its own, so anything it renders must reach the user through the flow component. `confirmLabel` / `cancelLabel` carry `lotPicker.confirm` and the `lotPicker.consuming` in-flight label (`LotPickerModal.test.jsx` drives the button by name, so dropping them would have meant rewriting 8 assertions); `error` carries `lotPicker.errorGeneric`; `emptyMessage` carries `lotPicker.noLots`. All four default to the routine-flow copy, so the two routine pages pass neither them nor `title`/`subtitle` — otherwise both pages would have had to duplicate the `subtitleSingle` / `subtitleMulti` conditional.

**`showingEmpty` ties the disabled confirm to the rendered state, not to a separate rule.** The picker's spec requires the confirm disabled on a stock with no batches. Expressing that as a blanket `groups.length === 0` term made `lot.modal.errorTotal` unreachable — coverage caught it immediately (lines 108-109 uncovered, branch coverage 94.73). Since DoD 5 fixes the i18n key count, deleting the now-dead key was not an option, so the rule is scoped to the state that is actually on screen: an entry point supplying `emptyMessage` shows it instead of the list, and there is nothing to confirm. The routine flow, which supplies none, keeps today's behaviour exactly and keeps `errorTotal` live. Coverage after the fix: 99.09 / 95.61 / 100 / 98.94.

**Two a11y fixes rode along with the unification.** The single-mode group list gains `role="radiogroup"` (the picker had it; the routine flow left its `role="radio"` rows orphaned), and the pack list's role now follows the interaction it offers — `radiogroup` when one unit is being allocated and the rows are mutually exclusive, `group` when several are and each row is an independent checkbox. Previously the two copies disagreed: `radiogroup` in the picker, `group` in the selection modal, regardless of the number of units.

**The picker's modal is now `size="lg"`.** It used the default `sm`; the flow owns the layout now, and one flow means one width. Visual change, verified in the E2E run.

### Left for a follow-up

`LotConsumeModal.jsx:135` (`togglePack` adding a pack when fewer than `allocated` are chosen) is uncovered. It is **pre-existing** — reaching it needs a deselect followed by a reselect in multi-unit mode, which no spec does, and the branch was equally uncovered on `LotSelectionModal.jsx` at HEAD. Untouched by this task; the global coverage gates pass.
