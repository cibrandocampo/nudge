# T047 — Lot suggestions carry their expiry date

## Context

Plan: [docs/plans/manual-serial-and-faster-lot-entry.md](../plans/manual-serial-and-faster-lot-entry.md)
— implementation order, step 1.

`AddLotForm` builds its lot-number suggestions today as a bare set of strings
(`AddLotForm.jsx:72`):

```js
const lotSuggestions = Array.from(
  new Set((stock?.lots || []).map((l) => l.lot_number).filter((n) => n && n.trim().length > 0)),
)
```

Two things are wrong with that list once picking a suggestion is supposed to
fill the expiry date as well (T050): it carries no expiry, and it offers lots
whose expiry has already passed — dates the backend refuses
(`StockLotSerializer.validate_expiry_date`), so the form would autofill a value
that cannot be saved.

This task builds the helper only. Nothing consumes it yet; T050 wires it in.
Keeping it apart means the rules are tested against data rather than through a
component.

**Dependencies**: None.

## Objective

A pure module that turns a stock's lots into the suggestion list the lot-number
field will offer, with each suggestion carrying the expiry to inherit.

## Step 1 — Create `frontend/src/utils/lotSuggestions.js`

One exported function:

```js
/**
 * @returns {Array<{ lot_number: string, expiry_date: string | null }>}
 */
export function lotSuggestions(stock, today) { ... }
```

`today` is passed in rather than read from the clock, matching
`lotsForSelection`'s neighbours (`AddLotForm` already receives a
local-midnight `today` prop and hands it around) so a test never depends on
when it runs.

## Step 2 — The rules

In this order:

1. **Only lots with a lot number.** A lot with `lot_number` null or blank after
   trimming is not a suggestion — there is nothing to suggest.
2. **Expired lots are dropped.** `expiry_date` strictly before `today` is
   excluded: the backend rejects a past expiry, so offering it would autofill an
   unsaveable value. A lot expiring *today* is kept — it is still valid.
3. **Lots with no expiry are kept**, as `expiry_date: null`. There is simply
   nothing to inherit from them later.
4. **One entry per lot number.** A lot number appearing under two different
   expiry dates resolves to the **earliest** one. Pharmaceutically this cannot
   happen, but the model allows it (lots group by lot number *and* expiry), so
   an old typo must not put the same number in the list twice. A deterministic
   tiebreak, not a feature — say so in a comment.
   - A lot number that appears both with a date and without: the **date wins**,
     since a real expiry is more useful to inherit than nothing.
5. **Order**: by expiry date ascending, nulls last, ties broken by lot number.
   The soonest-expiring batch is the one most likely being restocked.

Malformed input (`null` stock, `lots` not an array) returns `[]`, like
`lotsForSelection` does.

## Step 3 — Tests

New `frontend/src/utils/__tests__/lotSuggestions.test.js`. One concept per
test, covering each rule above and its boundary:

1. empty array for `null` / `undefined` / `{}` / `{ lots: null }`;
2. a lot with no lot number is not suggested;
3. a lot whose number is only whitespace is not suggested;
4. a lot expiring before `today` is dropped;
5. a lot expiring **on** `today` is kept;
6. a lot with no expiry is kept, with `expiry_date: null`;
7. the same lot number under two dates yields one entry with the earlier date;
8. the same lot number with and without a date yields one entry carrying the date;
9. ordering: soonest expiry first, nulls last;
10. two different lot numbers sharing an expiry are ordered by lot number.

## DoD — Definition of Done

1. `frontend/src/utils/lotSuggestions.js` exists and exports `lotSuggestions`.
2. The ten cases above exist as distinct tests and pass.
3. Each rule is verified to be load-bearing: breaking it in the implementation
   makes at least one test fail. Record the mutations tried in the evidence.
4. The helper is pure — no import of React, no import of a stylesheet, no clock
   read (`grep -n "import\|Date.now\|new Date()" frontend/src/utils/lotSuggestions.js`).
5. Nothing imports it yet (`grep -rn "lotSuggestions" frontend/src --include=*.jsx` returns nothing) — T050 wires it in.
6. Full suite passes with the coverage gates (95 statements/functions/lines, **93 branches**); the new file is at 100%.
7. ESLint and Prettier clean.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Helper spec | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npx vitest run src/utils/__tests__/lotSuggestions.test.js 2>&1` | `helper_tests.txt` | 10 cases, 0 failures |
| 2 | Rules are load-bearing | Break each rule in turn, re-run, revert | `mutations.txt` | Every rule has at least one test that fails without it |
| 3 | Helper is pure | `grep -n "import\|Date.now\|new Date()" frontend/src/utils/lotSuggestions.js 2>&1` | `purity.txt` | No React, no stylesheet, no clock read |
| 4 | Not wired yet | `grep -rn "lotSuggestions" frontend/src --include=*.jsx 2>&1` | `not_wired.txt` | No matches |
| 5 | Full suite + coverage | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npx vitest run --coverage 2>&1` | `full_suite.txt` | 0 failures, no `ERROR: Coverage for` line, `lotSuggestions.js` at 100% |
| 6 | Lint + format | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npx eslint src 2>&1` and `npx prettier --check src` | `lint.txt` | No errors; "All matched files use Prettier code style!" |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/utils/lotSuggestions.js` | CREATE |
| `frontend/src/utils/__tests__/lotSuggestions.test.js` | CREATE |

---

## Execution evidence

**Date**: 2026-08-08

**Modified files**:

- `frontend/src/utils/lotSuggestions.js` — CREATED. One export, `lotSuggestions(stock, today)`, no imports at all.
- `frontend/src/utils/__tests__/lotSuggestions.test.js` — CREATED. 12 cases (the 10 the task listed, plus 2 explained below).

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Helper spec | `evidence/T047/helper_tests.txt` | PASS — 12 cases, 0 failures |
| 2 | Every rule is load-bearing | `evidence/T047/mutations.txt` | PASS — 6 mutations, each caught; control back at 10/10 at the time it ran |
| 3 | Helper is pure | `evidence/T047/purity.txt` | PASS — 0 matches for `import` / `Date.now` / `new Date()` |
| 4 | Not wired yet | `evidence/T047/not_wired.txt` | PASS — nothing imports the module (see the note on the grep below) |
| 5 | Full suite + coverage | `evidence/T047/full_suite.txt` | PASS — 98 files, 1616 tests, 0 failures, no `ERROR: Coverage for` line |
| 6 | New file at 100% | (inline, coverage-final.json) | PASS — statements 100%, branches 100%, functions 100% |
| 7 | Lint + Prettier | `evidence/T047/lint.txt` | PASS — ESLint exit 0; "All matched files use Prettier code style!" |

### The mutation check (DoD 3)

Each rule was broken in turn and the suite re-run, so no rule rests on a test
that would pass without it:

| Rule broken | Result |
|-------------|--------|
| Control, unmutated | 10 passed |
| 1 — no blank-number filter | 2 failed |
| 2 — no expired filter | 1 failed |
| 2 — boundary moved to `<=`, dropping a batch expiring today | 1 failed |
| 4 — keep the first row seen instead of the earliest date | 2 failed |
| 5 — no sort | 2 failed |
| 5 — no tiebreak by batch number | 1 failed |

### Two tests beyond the ten the task listed

Coverage came back at **branches 92%** with statements and functions at 100%.
The uncovered path was the `else` of the dedup decision (line 51): a *later*
date arriving second, or a null arriving after a date.

That is not a coverage technicality. Rule 4 is stated as a rule — earliest date
wins, and a real date beats none — not as "whatever the first row said", so it
has to hold whichever order the rows arrive in, and only one order was tested.
The two added cases are the same scenarios read backwards. Branches went to
100% as a consequence, not as the goal.

### A correction to this task's own DoD 5

The command written into the task was:

```
grep -rn "lotSuggestions" frontend/src --include=*.jsx
```

It returns two hits and always would have, because `AddLotForm` has had a
**local variable** of that name since before this task — `git log -S` places it
in `53437b2` (PR #75). The name matching is not a wiring.

The condition the DoD actually means is "nothing imports the module", checked
with `grep -rn "from '.*utils/lotSuggestions'" frontend/src`, which returns
nothing. Both greps are recorded in `not_wired.txt` with the distinction
spelled out, so QA reads the right one. T050 is what wires it in and replaces
that local variable.

### Design decisions

**`today` is a `Date`, passed in, not read from the clock.** It matches the
convention `lotExpirySeverity(lot, today)` already set and the shape the pages
build (`new Date(new Date().toISOString().slice(0, 10))`, local midnight). A
test therefore never depends on when it runs, and a caller and its helper can
never disagree about what "today" is across a midnight boundary.

**No guard for a missing `today`.** The sibling helpers have none either, every
caller passes one, and a branch that can never fire would only suggest the
invariant is weaker than it is — the same reasoning `fefoCompare` documents for
its own missing nullish guard.

**Ordering mirrors `fefoCompare`, sentinel included.** Undated batches sort last
via `'9999-12-31'` rather than a separate comparator branch, so the two files
read the same way. The tiebreak is the batch number rather than `created_at`,
because a suggestion has no creation date once it is deduplicated.

**The dedup is documented as an anomaly handler, not a feature.** A batch number
under two expiry dates cannot happen pharmaceutically, but the model allows it
(lots group by number *and* expiry). The comment says so, so nobody later reads
the earliest-wins rule as intentional support for it.
