# T050 — Picking a suggested lot inherits its expiry and locks the field

## Context

Plan: [docs/plans/manual-serial-and-faster-lot-entry.md](../plans/manual-serial-and-faster-lot-entry.md)
— implementation order, step 5, and four rows of the confirmed decisions table.

Adding a second box of a batch already in stock means retyping its expiry date.
Picking the lot number from the suggestion list should bring the date with it —
one lot has one expiry, so the date is not a guess.

Two things make this cheaper than the plan originally assumed. T047 built the
helper that produces `{ lot_number, expiry_date }` suggestions. And T040 gave
`Combobox` an **`onSelect` side-channel** (`Combobox.jsx:35`) that fires *only*
when an option is chosen from the list, alongside the `onChange` that free
typing drives — so "picked" versus "typed" is a prop, not a heuristic.

**Dependencies**: T047 — the helper must exist.

## Objective

Choosing a lot number from the list fills the expiry and locks it; typing in the
lot-number field unlocks it again.

## Step 1 — Feed the helper into the field

`AddLotForm` replaces its inline `lotSuggestions` (`AddLotForm.jsx:72`) with
`lotSuggestions(stock, today)` from T047. The `Combobox` renders each option
with its expiry beside the number, so the autofill is visibly sourced rather
than magic. An option with no expiry shows the number alone.

## Step 2 — Inherit on select, unlock on type

- **`onSelect`** writes the lot number, writes the expiry, and records that the
  expiry is inherited. A previously typed date **is overwritten** — picking from
  the list is an explicit act.
- **`onChange`** (every keystroke in the lot field) clears the inherited flag.
  A hand-typed lot number that matches nothing never locks anything.
- **A suggestion with no expiry inherits nothing and locks nothing.** There is no
  date, so there is nothing to lock.
- **A scanned expiry is never locked.** The date comes off the box; a misprint or
  a one-digit misread must stay correctable. Verify this explicitly — it is the
  rule most easily broken by wiring the lock to "expiry has a value".

## Step 3 — Render the lock

While inherited, the expiry input renders locked, reusing the existing
`lockedInput` + `lockBadge` pattern (`StockFormPage.jsx:233`).

Those two classes are still local to `StockFormPage.module.css:98` — T045 left
them there because they had a single consumer. `AddLotForm` becomes the second,
so **move them to `styles/forms.module.css`**, where form primitives live since
the split, and point `StockFormPage` at the shared ones.

This is exactly the operation the T044 guard exists for: a class left behind
resolves to `undefined` and renders unstyled with nothing reporting it. Run the
guard after the move, not at the end.

Watch the second failure mode too. If a moved class ends up composed on the same
element as one it used to share a file with, the winner becomes bundle order —
that is how the lot tint was found dead in T045. `lockedInput` wraps the input
and `lockBadge` is a sibling span, so neither is composed onto the same element
as the other; confirm that holds rather than assuming it.

## Step 4 — i18n

The lock needs a screen-reader label or title so the badge is not a bare icon.
Add to all three locales — flat objects with dotted keys:

| Key | en | es | gl |
|-----|----|----|----|
| `inventory.expiryInherited` | Taken from the batch | Heredada del lote | Herdada do lote |

## Step 5 — Tests

In `AddLotForm.test.jsx`:

1. picking a suggestion fills the expiry and locks the input;
2. picking a suggestion **overwrites** a date the user had already typed;
3. typing in the lot field after picking unlocks the expiry and keeps the date it holds;
4. picking a suggestion with no expiry locks nothing and leaves the field editable;
5. a scanned expiry is editable — never locked;
6. the dropdown shows the expiry beside the lot number;
7. an expired lot is not offered (the helper's rule, asserted through the component so the wiring is covered too);
8. a locked expiry still reaches `onSubmit` with the inherited value.

## DoD — Definition of Done

1. `AddLotForm` builds its suggestions from `utils/lotSuggestions.js`, not inline (`grep -n "lotSuggestions" frontend/src/components/AddLotForm.jsx`).
2. Inheritance hangs off `Combobox`'s `onSelect`, and unlocking off `onChange` — not off a comparison of values (`grep -n "onSelect" frontend/src/components/AddLotForm.jsx`).
3. `lockedInput` / `lockBadge` live in `styles/forms.module.css`, and `StockFormPage.module.css` no longer defines them.
4. The T044 class-reference guard passes.
5. A scanned expiry is never locked (test 5).
6. The three i18n files have identical key sets, `inventory.expiryInherited` in each.
7. Full suite passes with the coverage gates (95 statements/functions/lines, **93 branches**).
8. ESLint and Prettier clean.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Form spec | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npx vitest run src/components/__tests__/AddLotForm.test.jsx 2>&1` | `form_tests.txt` | 0 failures, the eight cases present |
| 2 | CSS guard after the move | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npx vitest run src/test/cssModuleReferences.test.js 2>&1` | `css_guard.txt` | 0 violations |
| 3 | Lock classes moved | `grep -rn "lockedInput\|lockBadge" frontend/src/styles frontend/src/pages/StockFormPage.module.css 2>&1` | `classes_moved.txt` | Defined in `forms.module.css`, absent from `StockFormPage.module.css` |
| 4 | StockFormPage still styled | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npx vitest run src/pages/__tests__/StockFormPage.test.jsx 2>&1` | `stockform_tests.txt` | 0 failures |
| 5 | i18n parity | Compare key sets across `en/es/gl` | `i18n_parity.txt` | Identical |
| 6 | Full suite + coverage | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npx vitest run --coverage 2>&1` | `full_suite.txt` | 0 failures, no `ERROR: Coverage for` line |
| 7 | Lint + format | `npx eslint src` and `npx prettier --check src` | `lint.txt` | No errors |
| 8 | Manual | Phone or browser against the dev stack, on a product with two batches | `manual.md` | Picking a batch fills and locks the date; typing unlocks it; the lock badge is visible and legible |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/AddLotForm.jsx` | MODIFY |
| `frontend/src/components/AddLotForm.module.css` | MODIFY (suggestion-row expiry) |
| `frontend/src/components/__tests__/AddLotForm.test.jsx` | MODIFY |
| `frontend/src/styles/forms.module.css` | MODIFY (`lockedInput` / `lockBadge` moved in) |
| `frontend/src/pages/StockFormPage.jsx` | MODIFY (point at the shared classes) |
| `frontend/src/pages/StockFormPage.module.css` | MODIFY (local lock classes removed) |
| `frontend/src/i18n/en.json`, `es.json`, `gl.json` | MODIFY |

---

## Execution evidence

**Date**: 2026-08-08

**Modified files**:

- `frontend/src/components/AddLotForm.jsx` — suggestions from `lotSuggestions`, inheritance on `onSelect`, release on `onChange`, locked expiry input.
- `frontend/src/components/AddLotForm.module.css` — `.suggestion` / `.suggestionExpiry`.
- `frontend/src/components/Combobox.jsx` — two changes the plan assumed unnecessary; see below.
- `frontend/src/styles/forms.module.css` — `lockedInput` / `lockBadge` moved in.
- `frontend/src/pages/StockFormPage.jsx`, `StockFormPage.module.css` — pointed at the shared classes; local copies removed.
- `frontend/src/components/__tests__/AddLotForm.test.jsx` — 8 cases added.
- `frontend/src/pages/__tests__/StockDetailPage.test.jsx` — one option query adapted.
- `frontend/src/i18n/{en,es,gl}.json` — `inventory.expiryInherited`.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Form spec | (inline; 41 tests in `AddLotForm.test.jsx`) | PASS — 0 failures |
| 2 | CSS guard after the move | `evidence/T050/css_guard.txt` | PASS — 238 files, 945 references, 0 violations |
| 3 | Lock classes moved | `evidence/T050/classes_moved.txt` | PASS — defined in `forms.module.css`, absent from `StockFormPage.module.css` |
| 4 | StockFormPage still styled | `evidence/T050/stockform_tests.txt` | PASS — 26 tests, 0 failures |
| 5 | i18n parity | `evidence/T050/i18n_parity.txt` | PASS — en/es/gl at 508 each, identical |
| 6 | Full suite + coverage | `evidence/T050/full_suite.txt` | PASS — 99 files, 1645 tests, no `ERROR: Coverage for` line |
| 7 | Lint + Prettier | `evidence/T050/lint.txt` | PASS |
| 8 | Manual, product with several batches | `evidence/T050/manual_1_suggestions.png`, `manual_2_locked.png` | PASS — picked `EBA-1`, expiry filled to `2027-03-16` (the batch's own date) and locked; typing released it without discarding the date |

### Two changes to `Combobox` the plan said would not be needed

T046's re-base recorded `Combobox.jsx` as **"No change — `allowFreeText` and
`onSelect` already provide what suggestion-picking needs"**. That is true of the
*event*, and false of the *data*, which only became visible with real object
options in hand:

**1. In free-text mode `onChange` was handed the option object.** `selectOption`
called `onChange?.(option)` unconditionally. With the old string options that was
accidentally correct — the option *was* the text. With `{ lot_number, expiry_date }`
options it would have put an object into the batch-number field. The documented
contract for free text is "the input *is* the value", so `onChange` now receives
`getLabel(option)` in that mode and the raw option goes to `onSelect`, which is
what it is for. No current caller changes behaviour: the only `allowFreeText`
consumer passed strings, where `getLabel` is identity.

**2. `getLabel` could not be both the value and the display.** It feeds
filtering, the free-text value, and the option's text. Showing the expiry beside
the number needs display to differ from value, so an optional `renderOption` was
added, defaulting to the label. Without it the picked value would have been
`"LOT-A 16 Mar 2027"`.

Both are small and additive, but they are changes to a shared component, so they
are named here rather than folded silently into the diff.

### A test the full suite caught that the targeted runs did not

`StockDetailPage.test.jsx` queried the suggestion by exact accessible name
(`{ name: 'LOT-A' }`). Once the expiry rides along, the option's name is
`"LOT-A 12 Sept 2027"` and the query stopped matching. It now matches `/LOT-A/`.

Worth recording because the targeted runs during implementation were green: the
break only appeared in the full run. The rendering genuinely changed, so the
query had to follow — the assertion itself is unchanged.

### Design decisions

**The lock hangs off "was picked", never off "has a value".** `expiryInherited`
is set only by `onSelect`, cleared by every keystroke in the batch field, by a
scan, and by `resetForm`. Wiring it to the expiry having a value is the obvious
shortcut and would lock a scanned date, which the decisions table forbids —
a misprint or a one-digit misread has to stay correctable. There is a test whose
only job is that case.

**Unlocking releases the date, it does not discard it.** Typing after picking
leaves the inherited date in the field, editable. Clearing it would punish the
user for correcting a batch number.

**The input is `readOnly`, not `disabled`.** A disabled input drops out of the
tab order and is skipped by screen readers; the value is still worth reading. The
lock badge carries `title={t('inventory.expiryInherited')}` so the reason is
available rather than implied by an icon.

**Ordering inside `selectOption` is load-bearing.** `Combobox` fires `onChange`
before `onSelect`, so the batch number is written and the lock released, and then
`onSelect` writes number plus expiry and sets the lock. Both use the updater form
of `setFields`, so the second sees the first. The end state is correct in either
order, but the sequence is worth knowing before anyone reorders those two lines.
