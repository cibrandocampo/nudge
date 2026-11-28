# T052 — The last identified box can still be read

## Context

Plan: [docs/plans/manual-serial-and-faster-lot-entry.md](../plans/manual-serial-and-faster-lot-entry.md)
— implementation order, step 7, and two rows of the confirmed decisions table.

The lots list offers the expander only when a group holds more than one row
(`isSplit`, `StockLotsList.jsx:68`):

```js
const isSplit = group.rows.length > 1
```

A group of exactly one serialized pack therefore hides its serial, and the row's
trailing button is the delete button, so there is no way in. `StockCard`
documents that "the individual serials live in the detail" — which, for the last
remaining box, is not true. The user's case is literal: *"if I need to look up
the serial of a product it would be impossible if it is the last one"*.

This was **observed on a real box** during T028's manual verification: a lot
created by scanning showed `VS6RE45` in the list with its serial
`1788779824496` nowhere reachable. It is recorded in
`docs/tasks/evidence/T028/t028_manual.md`.

**Dependencies**: None.

## Objective

A group is expandable whenever there is something inside worth seeing — which
includes a single identified box.

## Step 1 — Replace the predicate

```js
const isSplit = group.rows.length > 1 || group.rows.some((row) => row.serial_number)
```

The name `isSplit` no longer describes it. Rename it to something that says what
it means — `isExpandable`, or whatever reads best at the call sites
(`StockLotsList.jsx:68, 73, 93`). This is a local variable in one component, so
the rename costs nothing and leaves the code honest.

Nothing else changes:

- with no serials and one row the group renders exactly as today, trailing
  delete button included;
- with a serial the chevron is always there, and **delete lives in the expanded
  pack row** — which is already how multi-row groups behave;
- the pack counter keeps rendering the row count, `1` included.

## Step 2 — Delete moves inside, for this case too

For a single serialized group the trailing button becomes the chevron, so the
delete affordance moves into the expanded row. That is one extra tap to delete
such a lot. It is the accepted price of consistency with multi-pack groups, and
it puts a confirmation-free destructive action one step further away.

Confirm the expanded row's delete still works for a group of one — it is the
same code path multi-row groups use, but it has never run with a single row.

## Step 3 — Tests

In `StockLotsList.test.jsx` (and `StockDetailPage.test.jsx` where the list is
driven through the page):

1. a group of one row **with** a serial renders the expander;
2. expanding it shows the serial;
3. a group of one row **without** a serial renders no expander and keeps its
   trailing delete button — the unchanged case;
4. deleting the single pack from inside the expanded row works;
5. a multi-row group is unaffected;
6. the pack counter reads `1` for a single serialized group.

Two existing specs assert the expander's *absence*
(`StockDetailPage.test.jsx:781, 790`). Both use serial-free fixtures, so they
should still hold — **confirm that rather than assuming it**, and if either uses
a serialized fixture, the fixture is what changes, not the assertion.

## DoD — Definition of Done

1. The predicate is `rows.length > 1 || rows.some(r => r.serial_number)` and the variable no longer claims to mean "split".
2. A single serialized group is expandable and shows its serial (tests 1 and 2).
3. A single serial-free group is byte-for-byte unchanged: no expander, trailing delete (test 3).
4. Deleting the only pack from the expanded row works (test 4).
5. The two existing absence assertions (`StockDetailPage.test.jsx:781, 790`) still pass unmodified.
6. Full suite passes with the coverage gates (95 statements/functions/lines, **93 branches**).
7. ESLint and Prettier clean.
8. The four visual e2e specs pass, run individually — the lot row is a 4-column subgrid and the trailing button changes identity in this case.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | List + page specs | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npx vitest run src/components/__tests__/StockLotsList.test.jsx src/pages/__tests__/StockDetailPage.test.jsx 2>&1` | `list_tests.txt` | 0 failures, the six cases present |
| 2 | Absence assertions untouched | `git diff frontend/src/pages/__tests__/StockDetailPage.test.jsx 2>&1` | `absence_kept.txt` | Lines 781 and 790 unchanged |
| 3 | Full suite + coverage | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npx vitest run --coverage 2>&1` | `full_suite.txt` | 0 failures, no `ERROR: Coverage for` line |
| 4 | Visual e2e, one by one | `docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:15173 -v "$PWD/e2e/tests":/e2e/tests -v "$PWD/e2e/playwright.config.js":/e2e/playwright.config.js -v "$PWD/e2e/global-setup.js":/e2e/global-setup.js nudge-e2e npx playwright test --project=chromium-dev <spec> 2>&1` | `e2e_visual_<spec>.txt` | Each green on its own |
| 5 | E2E regression on the lots list | Same runner, `inventory.spec.js` and `stock-expiry.spec.js` | `e2e_regression.txt` | 0 failures |
| 6 | Lint + format | `npx eslint src` and `npx prettier --check src` | `lint.txt` | No errors |
| 7 | Manual: the seeded single serialized box | Phone or browser, `Metformin 850mg` lot `MET-B` (one pack, serial `B4T8L1N6WZ`) | `manual.md` | The group expands and the serial is readable — the case that motivated the feature |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/StockLotsList.jsx` | MODIFY |
| `frontend/src/components/__tests__/StockLotsList.test.jsx` | MODIFY |
| `frontend/src/pages/__tests__/StockDetailPage.test.jsx` | MODIFY (new cases only; the two absence assertions stay) |

---

## Execution evidence

**Date**: 2026-08-09

**Modified files**:

- `frontend/src/components/StockLotsList.jsx` — `isSplit` → `isExpandable`, with the serial clause.
- `frontend/src/components/__tests__/StockLotsList.test.jsx` — 6 cases added.
- `e2e/tests/helpers/stocks.js` — `addLot` reveals the folded fields (regression from T049, see below).
- `e2e/tests/history.spec.js` — a note-editor spec that had been failing since T035, unrelated to this series (see below).

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | List + page specs | (inline; 101 tests across the two files) | PASS — 0 failures |
| 2 | Absence assertions untouched and green | `evidence/T052/absence_kept.txt` | PASS — both still present, fixtures confirmed serial-free, this task edited neither |
| 3 | Full frontend suite + coverage | `evidence/T052/full_suite.txt` | PASS — 99 files, 1659 tests, no `ERROR: Coverage for` line |
| 4 | Visual e2e, one by one | `evidence/T052/e2e_visual_*.txt` | PASS — bottomnav 1, pendingbadge 1, stockform-buttons 1, container-width 2 |
| 5 | E2E regression on the lots list | `evidence/T052/e2e_regression.txt` | PASS — inventory + stock-expiry, 11/11 |
| 6 | Whole E2E suite | `evidence/T052/e2e_full.txt` | PASS — **83/83** |
| 7 | Lint + Prettier | `evidence/T052/lint.txt` | PASS |
| 8 | The seeded single identified box | `evidence/T052/manual_1_expander.png`, `manual_2_serial_readable.png` | PASS — `MET-B` shows the expander with a count of `1` and reveals `B4T8L1N6WZ`; `MET-C`, which has no serial, keeps its trailing delete and no expander |

### Two broken E2E specs found and fixed

The DoD's e2e regression is what surfaced both. Neither was caused by the change
in this task, and both are fixed here rather than labelled pre-existing.

**1. `helpers/stocks.js` — a real regression from T049.** `addLot` filled the
batch-number field without revealing it, so every caller timed out once T049
folded that field. Two `stock-expiry` specs failed. The helper now presses the
reveal control when it needs the field. **T049's DoD had no e2e step, which is
why it shipped green** — worth noting for the tasks still to come: a change to
this form's shape needs an e2e run, not just the unit suite.

**2. `history.spec.js` — failing since T035, unrelated to this series.**
Confirmed by stashing every change in the branch and running it against clean
`main`: identical failure, 3/3 deterministic, not the flake MEMORY documents for
`stock-expiry` and `pendingbadge-mobile-visual`.

The cause: T035 turned the note at rest into plain text with a pencil beside it,
and the spec still reached for the old `<button>` whose name was the note text.
Rewritten against the current controls (`edit-note`, `note-input`).

One subtlety worth recording: the entry locator filters on the note's text, and
that text becomes an **input value** the moment the editor opens, so re-resolving
the filtered locator matches nothing. The input is therefore addressed globally —
only one editor can be open at a time.

The full e2e suite now passes end to end, 83/83.

### Design decisions

**The variable was renamed, not just re-assigned.** `isSplit` described a group
with more than one row; the predicate no longer means that. `isExpandable` says
what the code does — there is something inside worth seeing — and the rename cost
nothing, being a local in one component.

**The pack counter still reads the row count, `1` included.** A count of one
alongside a chevron is honest: the group holds one box and opening it shows that
box. Hiding the number for single groups would have been a second rule to
remember for no gain.

**Delete moves inside for this case too**, which costs one extra tap. Accepted as
the price of consistency with multi-pack groups, and it puts a confirmation-free
destructive action one step further from the finger. The expanded-row delete path
already existed but had never run with a single row, so it has a test of its own.
