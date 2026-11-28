# T037 — `StockLotsList` out of `StockDetailPage`

## Context

Plan: [docs/plans/stock-frontend-refactor.md](../plans/stock-frontend-refactor.md) — block R1.

`StockDetailPage.jsx` is 799 lines with 13 `useState`, the largest file in the
app, and it holds four unrelated concerns: the product header card, the lots
list, the add-lot form and the modals. The grouped lots list
(`StockDetailPage.jsx:466-583`) is the most self-contained of them: it renders
group rows, owns the expansion state, renders pack rows and offers the delete
affordance. Nothing about it needs the page's queries or mutations.

**Dependencies**: None.

## Objective

The grouped lots list lives in its own component with its own state, and
`StockDetailPage` only passes it data and a delete callback. No behaviour
changes and no test assertion changes: this is a move.

## Step 1 — Create `StockLotsList`

New `frontend/src/components/StockLotsList.jsx`. Props:

| Prop | Meaning |
|------|---------|
| `lots` | The raw lots array (`stock.lots`) |
| `today` | Local-midnight date the page already computes (`StockDetailPage.jsx:98`) |
| `reachable` | From `useServerReachable()`, gates the delete button |
| `onRemoveLot(lot)` | Called with the full lot row; the page owns the confirmation modal |

It owns:

- the `groupLots(lots, { minQuantity: 0 })` call, currently at line 251;
- `expandedGroups` + `toggleGroup` (lines 65, 253);
- the whole JSX from line 466 to 583, including `data-testid="lot-row"`,
  `data-testid="pack-row"`, `data-testid="group-expander"` and the
  `data-with-pills` attribute.

It does **not** own: `askRemoveLot`'s reachability toast, the confirmation
modal, or any mutation. `onRemoveLot` receives the lot and the page decides.

## Step 2 — Wire it into the page

`StockDetailPage` replaces the removed JSX with:

```jsx
<StockLotsList
  lots={stock.lots ?? []}
  today={today}
  reachable={reachable}
  onRemoveLot={askRemoveLot}
/>
```

`askRemoveLot` (line 256) stays in the page, unchanged, together with
`confirmRemoveLot` and `doRemoveLot`. Delete `lotGroups`, `expandedGroups` and
`toggleGroup` from the page — nothing else uses them (verify with `grep`).

The `<section>` wrapper, the `sectionTitle` and the `lotsCard` container stay in
the page: the add-lot form lives inside the same card and is not part of this
task.

## Step 3 — Move the CSS

Move from `StockDetailPage.module.css` to a new
`frontend/src/components/StockLotsList.module.css`, keeping the class names
identical: `.lotsList` (line 75), `.lotDeleteBtn` (87), `.packRow` (94),
`.packSerial` (99), `.packSerialCode` (109), `.groupExpander` (116),
`.packCount` (123).

`shared.module.css` is not touched — the row classes it holds
(`cardLotRow`, `cardLotMain`, `cardLotMeta`, `cardLotExpiry`,
`cardLotNumberPill`) stay where they are. T039 deals with them.

Check the comment block at `StockDetailPage.module.css:74` explaining the
4-column subgrid contract: it moves with the classes it documents.

## Step 4 — Tests

Create `frontend/src/components/__tests__/StockLotsList.test.jsx` covering the
component directly: a group of one row renders a delete button, a group of
several rows renders the expander with its count, expanding reveals one pack row
per lot with its serial or the unidentified-units fallback, and `onRemoveLot`
fires with the right lot from both the group row and a pack row.

In `frontend/src/pages/__tests__/StockDetailPage.test.jsx`, **do not rewrite
assertions**. The tests at lines 717-790 and 1195-1242 query by `lot-row`,
`pack-row` and `group-expander`, which still render identically through the new
component. If one of them fails, the extraction changed behaviour — fix the
component, not the test.

## DoD — Definition of Done

1. `StockDetailPage.jsx` no longer contains `groupLots`, `expandedGroups` or
   `toggleGroup` (`grep -n "groupLots\|expandedGroups\|toggleGroup" frontend/src/pages/StockDetailPage.jsx` returns nothing).
2. `StockDetailPage.jsx` is under 700 lines.
3. `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/pages/__tests__/StockDetailPage.test.jsx` passes **with no assertion edited** (only the import list may change).
4. `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/StockLotsList.test.jsx` passes.
5. Full suite passes.
6. `grep -rn "packRow\|groupExpander\|packCount" frontend/src/pages/StockDetailPage.module.css` returns nothing — the classes moved.
7. ESLint and Prettier clean.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Page specs unchanged and green | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/pages/__tests__/StockDetailPage.test.jsx 2>&1` | `page_tests.txt` | 0 failures |
| 2 | Assertions untouched | `git diff --stat frontend/src/pages/__tests__/StockDetailPage.test.jsx 2>&1` | `page_test_diff.txt` | Only import lines changed, or no change |
| 3 | New component specs | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/StockLotsList.test.jsx 2>&1` | `component_tests.txt` | All pass |
| 4 | Full suite | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run 2>&1` | `full_suite.txt` | 0 failures |
| 5 | Page shrank | `wc -l frontend/src/pages/StockDetailPage.jsx 2>&1` | `page_size.txt` | Under 700 |
| 6 | State removed from the page | `grep -n "groupLots\|expandedGroups\|toggleGroup" frontend/src/pages/StockDetailPage.jsx 2>&1` | `state_removed.txt` | No matches |
| 7 | Lint | `docker compose -f dev/docker-compose.yml exec frontend npx eslint src 2>&1` | `lint.txt` | No errors |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/StockLotsList.jsx` | CREATE |
| `frontend/src/components/StockLotsList.module.css` | CREATE |
| `frontend/src/components/__tests__/StockLotsList.test.jsx` | CREATE |
| `frontend/src/pages/StockDetailPage.jsx` | MODIFY |
| `frontend/src/pages/StockDetailPage.module.css` | MODIFY |

---

## Execution evidence

**Date**: 2026-08-07

**Modified files**:
- `frontend/src/components/StockLotsList.jsx` — new component: owns
  `groupLots({ minQuantity: 0 })`, the `expandedGroups` state and `toggleGroup`,
  and the whole group-row / pack-row markup moved verbatim from the page.
  Returns `null` when the stock has no lots, which is what the page's
  `lotGroups.length > 0 &&` guard did.
- `frontend/src/components/StockLotsList.module.css` — new: `.lotsList`,
  `.lotsList[data-with-pills]`, `.lotDeleteBtn`, `.packRow`, `.packSerial`,
  `.packSerialCode`, `.groupExpander`, `.packCount`, moved with their comments.
- `frontend/src/components/__tests__/StockLotsList.test.jsx` — new, 13 tests.
- `frontend/src/pages/StockDetailPage.jsx` — 799 → 680 lines; the list JSX
  replaced by `<StockLotsList />`; `lotGroups`, `expandedGroups`, `toggleGroup`
  and the now-unused `Fragment`, `groupLots`, `iconClassForLot`,
  `lotExpirySeverity` imports removed.
- `frontend/src/pages/StockDetailPage.module.css` — the eight moved classes
  removed, replaced by a pointer comment; `.lotsCard` deliberately kept.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Page specs green | `docs/tasks/evidence/T037/page_tests.txt` | PASS — 81 passed |
| 2 | Page spec untouched | `docs/tasks/evidence/T037/page_test_diff.txt` | PASS — empty diff, not even imports |
| 3 | New component specs | `docs/tasks/evidence/T037/component_tests.txt` | PASS — 13 passed |
| 4 | Full frontend suite | `docs/tasks/evidence/T037/full_suite.txt` | PASS — 1543 passed, 93 files |
| 5 | Page shrank | `docs/tasks/evidence/T037/page_size.txt` | PASS — 680 lines (< 700), one `useState` fewer |
| 6 | List state gone from the page | `docs/tasks/evidence/T037/state_removed.txt` | PASS — no matches |
| 7 | Classes moved out of the page stylesheet | `docs/tasks/evidence/T037/css_moved.txt` | PASS — no matches |
| 8 | Every CSS reference resolves | `docs/tasks/evidence/T037/css_refs.txt` | PASS — 7 `s.*` classes defined; only false positives (`s.map`, `shared.module`) |
| 9 | ESLint + Prettier | `docs/tasks/evidence/T037/lint.txt` | PASS — eslint exit 0, "All matched files use Prettier code style!" |

### Design decisions

**`today` is a prop, not computed inside.** The component could derive its own
local-midnight date, but the page also uses `today` for the scan's
expired-pack check. Two independent `new Date()` calls can straddle midnight,
and then the same lot would read as expired in one place and not the other.
One source, passed down.

**`onRemoveLot` receives the whole lot, not an id.** The caller needs
`updated_at` for optimistic locking and `serial_number` for the confirmation
copy (`stockDetail.confirmDeletePack`). Passing the row keeps the component
ignorant of what deletion requires.

**The page kept `.lotsCard`.** It wraps the list *and* the add-lot form, so it
describes the page's composition, not the list. Moving it would have coupled the
component to a container it does not own.

**Verified the CSS references by hand (evidence 8).** Moving classes between
modules is the one change unit tests cannot catch: a class left behind resolves
to `undefined` and renders unstyled without any error. T044 automates exactly
this check; until it exists, it was done manually for the moved file.

**Two of my own test assertions were wrong, not the code.** `toBeEmptyDOMElement`
failed because `renderWithProviders` always renders the toast region into the
same container, and the offline title asserted copy that does not exist
("This page is not available offline" vs the real "This section is not available
offline."). Both were fixed in the test, and the second one is a reminder that
i18n copy must be read from the JSON, not remembered.
