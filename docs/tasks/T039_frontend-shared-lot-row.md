# T039 — `LotRow` shared, and one grid contract

## Context

Plan: [docs/plans/stock-frontend-refactor.md](../plans/stock-frontend-refactor.md) — block R3.

The same lot row is written twice: `StockCard.jsx:118-142` and (after T037)
`StockLotsList`. Both render a package icon, a quantity, an expiry and a lot
pill, both colour them with `iconClassForLot`, and both are laid out by a CSS
subgrid — but by **two different contracts**: `.cardLotsBlock` in
`shared.module.css:590` declares 3 columns, `.lotsList` in
`StockLotsList.module.css` declares 4 (the extra one for the trailing button).
The two are coupled by `data-with-pills`, an attribute every caller has to
remember to compute and set (`StockCard.jsx:112`, `StockDetailPage.jsx:470`).

**Dependencies**: T037 — the row lands in `StockLotsList`, which must exist
first.

## Objective

One component renders a lot row wherever it appears, and one grid contract
describes it. `data-with-pills` stops being a caller's responsibility.

## Step 1 — Create `LotRow`

New `frontend/src/components/LotRow.jsx`. Props:

| Prop | Meaning |
|------|---------|
| `group` | A group from `groupLots()` — needs `quantity`, `expiry_date`, `lot_number` |
| `today` | Local-midnight date for severity |
| `testId` | `data-testid` to emit: `card-lot-row` for `StockCard`, `lot-row` for the detail list |
| `children` | Optional trailing control, rendered in the last column |

It renders the icon + quantity in `cardLotMain`, the expiry and pill in
`cardLotMeta`, and `children` last. Severity comes from `lotExpirySeverity` and
`iconClassForLot` exactly as both call sites do today, including
`data-expiring={sev}` and `cardLotQtyExpired` on a reached lot.

## Step 2 — One four-column contract

Define the grid once, in `frontend/src/components/LotRow.module.css`, with four
columns where the trailing one is `auto` and collapses to nothing when no
`children` are passed — which reproduces today's 3-column card layout without a
second declaration.

Move the contract comment from `shared.module.css:580-605` with it: it explains
why subgrid is used and why the row separator reaches the block's left edge, and
it must live next to the rules it describes.

`.cardLotsBlock` and `.lotsList` become thin wrappers that only set the grid on
the container; the row internals belong to `LotRow`.

## Step 3 — `data-with-pills` becomes a prop

Allowed improvement 4 of the plan. The container component computes it from the
lots it is given rather than each caller writing
`stock.lots.some((l) => l.lot_number) || undefined`. Expose it as a `withPills`
prop on the list containers, defaulting to derived, and keep emitting the same
`data-with-pills` attribute so the CSS selectors and any e2e expectations are
untouched.

## Step 4 — Adopt in both call sites

`StockCard` renders `<LotRow group={group} today={today} testId="card-lot-row" />`
with no children — the inventory list has no per-row control. Keep the
smart-hide condition at `StockCard.jsx:111` as it is; it decides whether the
block renders at all, which is not this task's business.

`StockLotsList` renders `<LotRow ... testId="lot-row">` with either the expander
or the delete button as `children`. Pack rows keep their own markup: they are a
different row (indented, serial instead of expiry) and forcing them through
`LotRow` would parameterise it into uselessness.

## Step 5 — Tests

Create `frontend/src/components/__tests__/LotRow.test.jsx`: renders quantity,
expiry and pill; omits the expiry span when the group has none; applies the
expired class when the group's expiry has passed; renders `children` in the
trailing slot; emits the `testId` it was given.

`StockCard.test.jsx` and `StockLotsList.test.jsx` keep their assertions — both
query by `card-lot-row` / `lot-row`, which still render.

## DoD — Definition of Done

1. `grep -n "cardLotMain\|cardLotMeta\|cardLotNumberPill" frontend/src/components/StockCard.jsx frontend/src/components/StockLotsList.jsx` returns nothing — both go through `LotRow`.
2. Only one file declares the lot-row grid contract (`grep -rn "grid-template-columns: subgrid" frontend/src` returns a single file).
3. `data-with-pills` is computed in one place (`grep -rn "data-with-pills" frontend/src --include=*.jsx` shows it set only by the list containers, not by pages).
4. `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/StockCard.test.jsx src/components/__tests__/StockLotsList.test.jsx src/components/__tests__/LotRow.test.jsx` passes with no assertion edited in the first two.
5. Full suite passes.
6. The lot rows still look right in the running app on a narrow viewport: inventory card and stock detail, one stock with lot numbers and one without.
7. ESLint and Prettier clean.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Row/card/list specs | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/StockCard.test.jsx src/components/__tests__/StockLotsList.test.jsx src/components/__tests__/LotRow.test.jsx 2>&1` | `row_tests.txt` | 0 failures |
| 2 | Single grid contract | `grep -rn "grid-template-columns: subgrid" frontend/src 2>&1` | `grid_contract.txt` | Exactly one file |
| 3 | Row markup gone from call sites | `grep -n "cardLotMain\|cardLotMeta" frontend/src/components/StockCard.jsx frontend/src/components/StockLotsList.jsx 2>&1` | `markup_moved.txt` | No matches |
| 4 | Full suite | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run 2>&1` | `full_suite.txt` | 0 failures |
| 5 | E2E inventory + expiry | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:15173 -v "$PWD/e2e/tests":/e2e/tests nudge-e2e npx playwright test --project=chromium-dev inventory.spec.js stock-expiry.spec.js 2>&1` | `e2e_lots.txt` | 0 failures |
| 6 | Visual check, narrow viewport | Browser automation, inventory + stock detail | `visual.md` | Rows on one line, columns aligned |
| 7 | Lint | `docker compose -f dev/docker-compose.yml exec frontend npx eslint src 2>&1` | `lint.txt` | No errors |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/LotRow.jsx` | CREATE |
| `frontend/src/components/LotRow.module.css` | CREATE |
| `frontend/src/components/__tests__/LotRow.test.jsx` | CREATE |
| `frontend/src/components/StockCard.jsx` | MODIFY |
| `frontend/src/components/StockLotsList.jsx` | MODIFY |
| `frontend/src/components/StockLotsList.module.css` | MODIFY |
| `frontend/src/styles/shared.module.css` | MODIFY |

---

## Execution evidence

**Date**: 2026-08-07

**Modified files**:
- `frontend/src/components/LotRow.jsx` — new. Exports `LotRowList` (the
  container: owns the grid contract and derives `data-with-pills`),
  `LotRowShell` (the row skeleton), `LotQty` (a quantity as every row renders
  it) and, as default, `LotRow` — the lot group as a row, with a trailing slot.
- `frontend/src/components/LotRow.module.css` — new: the whole layout contract,
  moved from `shared.module.css` and `StockLotsList.module.css` with its
  comments. No class renamed.
- `frontend/src/components/__tests__/LotRow.test.jsx` — new, 13 tests.
- `frontend/src/components/StockCard.jsx` — renders `LotRowList` + `LotRow`;
  32 lines of row markup gone, along with the `iconClassForLot` /
  `lotExpirySeverity` imports and the hand-computed `data-with-pills`.
- `frontend/src/components/StockCard.module.css` — gains `.lotsBlock`, the
  block's own skin (padding + dashed separator), moved from `shared`.
- `frontend/src/components/StockLotsList.jsx` — group rows are `LotRow`; pack
  rows are `LotRowShell` with their own content; one `deleteButton` helper now
  serves both.
- `frontend/src/components/StockLotsList.module.css` — the duplicated grid rules
  and `.lotDeleteBtn` removed (21 lines).
- `frontend/src/styles/shared.module.css` — 1024 → 901 lines: the nine lot-row
  classes and both `[data-with-pills]` blocks left, replaced by a pointer.
- `e2e/tests/helpers/stocks.js` — `addLot` now answers the product-values
  modal. See below: this fixed a failure that predates the task.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Row/card/list specs | `docs/tasks/evidence/T039/row_tests.txt` | PASS — 68 passed across the three files |
| 2 | Both existing specs untouched | `docs/tasks/evidence/T039/spec_diff.txt` | PASS — empty diff |
| 3 | One grid contract | `docs/tasks/evidence/T039/grid_contract.txt` | PASS — `subgrid` and the track list declared only in `LotRow.module.css` |
| 4 | Row markup gone from both call sites | `docs/tasks/evidence/T039/markup_moved.txt` | PASS — no matches |
| 5 | `data-with-pills` set in one place | `docs/tasks/evidence/T039/with_pills.txt` | PASS — only `LotRow.jsx` sets it; the rest are assertions |
| 6 | Full suite | `docs/tasks/evidence/T039/full_suite.txt` | PASS — 1571 passed, 95 files |
| 7 | E2E inventory + stock-expiry | `docs/tasks/evidence/T039/e2e_lots.txt` | PASS — 11 passed in 15.9s |
| 8 | Visual check, four layout cases | `docs/tasks/evidence/T039/visual.md`, `expanded_group.png` | PASS |
| 9 | ESLint + Prettier | `docs/tasks/evidence/T039/lint.txt` | PASS — exit 0, Prettier clean |

### An e2e failure that was not mine, fixed anyway

`stock-expiry.spec.js › adding a lot with different SN or expiry creates a new
row` failed with a 30s timeout: an overlay swallowing the click on the
Inventory link. **The same test fails identically on `HEAD`** — verified by
stashing every frontend change, reseeding and running it again — so it is not a
regression from T037–T039.

Root cause: `addLot` fills the form and clicks save, but never answers the
product-values modal (`StockValuesConfirmModal`, from T031/T033). The helper's
second call in that test saves a quantity that disagrees with the
`default_lot_quantity` the *first* call taught the product, so the modal opens
and its overlay blocks everything after it. The app is right; the helper was
written before the modal existed.

Fixed in the helper: answer with "keep the stored values" when the modal is
there, then assert it is gone. Keeping the values is the neutral answer — either
answer saves the lot, since the modal asks which product values to write, not
whether to create it. The spec run went from 1 failure in 1.3 min (with retries)
to 11 passed in 15.9 s.

### Design decisions

**A fourth column only when there is something to put in it.** The card list is
read-only and the detail list has a control per row — three tracks versus four.
Declaring four everywhere would leave the card with a phantom track *and* its
0.5rem gap, so `LotRowList` takes `trailing` and the CSS adds the track under
`[data-with-pills][data-trailing]`. One contract, one explicit variant.

**Every rule is class + attribute (0-2-0).** The callers keep their own base
skin as a plain class (0-1-0), so the layout wins regardless of the order the
two stylesheets happen to land in the bundle. Relying on import order across CSS
modules is exactly the kind of thing that breaks silently later.

**Pack rows share the skeleton, not the component.** A pack shows a serial where
a group shows expiry and batch; forcing both through one component would have
meant `showIcon`, `meta`, `className` and `variant` props — parameterised into
uselessness. `LotRowShell` gives them the same three cells and the same
separator, and each fills the cells itself.

**`LotQty` is a component, not an exported class name.** Pack rows need the
quantity to look identical; the alternatives were importing another module's
stylesheet (the very smell T041 exists to remove) or duplicating three
declarations. `composes:` would also have worked but the codebase does not use
it anywhere, and one mechanism is better than two.

**Two failing assertions made me undo a rename.** Moving the classes, I had
renamed them to fit their new home (`.cardLotQty` → `.qty`). Two `StockCard`
tests assert on class names (`[class*="cardLotQty"]`, `cardLotQtyExpired`) and
failed. Since renaming is what breaks silently — and the refactor plan defers
renames to their own task — the names travelled unchanged and the specs stayed
untouched. `.list` and `.trailing` are new roles, so they carry new names.
