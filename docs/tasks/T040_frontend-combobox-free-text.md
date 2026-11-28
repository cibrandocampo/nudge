# T040 — `Combobox` with a free-text mode, adopted by the lot-number field

## Context

Plan: [docs/plans/stock-frontend-refactor.md](../plans/stock-frontend-refactor.md) — block R4, allowed improvement 1.

`Combobox.jsx` has arrow-key navigation, `aria-activedescendant`, `role="combobox"`,
click-outside and Escape handling, and is used by `SettingsPage` and
`HistoryPage`. The lot-number field re-implements a weaker version of the same
thing (after T038 it lives in `AddLotForm`; it was `StockDetailPage.jsx:82-92`
and `621-657`): a bare `<ul role="listbox">` driven by `mousedown`, with no
keyboard navigation and no `aria-activedescendant`.

The duplication has a real cause, not laziness: `Combobox` commits a value only
through `selectOption` (line 59), and typing updates an internal `query`
discarded on close. A lot number must accept a value that does not exist yet.

This matters more after the paused feature lands, where picking a suggestion
also fills and locks the expiry date — a control that decides another field and
cannot be driven from a keyboard is a worse gap than it is today.

**Dependencies**: T038 — the dropdown must already live in `AddLotForm`.

## Objective

`Combobox` gains an opt-in free-text mode, and the lot-number field uses it,
deleting its hand-rolled dropdown and gaining keyboard navigation.

## Step 1 — Add the mode, default off

In `Combobox.jsx`, add `allowFreeText = false` and `onSelect`:

- **Off (default)**: today's behaviour exactly. `SettingsPage` and `HistoryPage`
  must not change in any way.
- **On**: the input *is* the value. `onChange` fires on every keystroke with the
  raw string; `inputValue` is the value itself, not the `query`/label dance at
  line 57; closing the list does not discard what was typed.
- `onSelect(option)` fires **only** when an option is chosen from the list, in
  addition to `onChange`. This is the side-channel the feature will hang expiry
  inheritance on; here it is wired but has no consumer beyond filling the input.

Filtering in free-text mode uses the current value as the query.

## Step 2 — Enter must not submit the form

In free-text mode the combobox sits inside a `<form>`. `handleKeyDown` (line 65)
already calls `preventDefault()` on Enter, but only when the list is open with
results. Make the intent explicit and correct for both cases:

- list open with a highlighted option → `preventDefault()`, pick it, close;
- list closed, or open with no results → Enter falls through to the form.

Get this wrong and typing a brand-new lot number submits the form instead of
accepting the text, which is exactly the case free text exists for.

## Step 3 — Adopt it in `AddLotForm`

Replace the hand-rolled dropdown with `<Combobox allowFreeText ... />`. Delete
the now-unused `lotSuggestOpen` state, `lotSuggestRef`, and the `useClickOutside`
and `useEscapeKey` imports (`Combobox` owns all three).

Keep the suggestion source as it is today — the deduplicated list of non-empty
`lot_number` values from `stock.lots`. Filtering expired lots and carrying the
expiry date belong to the paused feature, not here.

Preserve any `data-testid` the specs use to reach the input, adding it to the
`Combobox` input via the existing `id` prop or a new pass-through if needed.

## Step 4 — Tests

Extend `frontend/src/components/__tests__/Combobox.test.jsx`:

1. free text: typing calls `onChange` with the raw string and the value survives
   blur;
2. free text: choosing an option calls both `onChange` and `onSelect`;
3. free text: Enter with a highlighted option picks it and does **not** submit
   the surrounding form (render it inside a `<form onSubmit>` and assert the
   handler did not fire);
4. free text: Enter with the list closed **does** reach the form;
5. default mode is unchanged — the existing tests stay untouched and green.

In `AddLotForm.test.jsx`, add keyboard selection of a suggestion (ArrowDown +
Enter fills the lot input).

## DoD — Definition of Done

1. `SettingsPage.test.jsx` and `HistoryPage.test.jsx` pass with no edits — the default mode is untouched.
2. `grep -n "useClickOutside\|useEscapeKey\|lotSuggest" frontend/src/components/AddLotForm.jsx` returns nothing.
3. The lot input exposes `role="combobox"` and `aria-activedescendant` while navigating (asserted in a test).
4. The four free-text cases above exist as distinct tests, including both Enter cases.
5. Full suite passes; ESLint and Prettier clean.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Combobox specs | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/Combobox.test.jsx 2>&1` | `combobox_tests.txt` | All pass, existing tests unedited |
| 2 | Existing consumers unaffected | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/pages/__tests__/SettingsPage.test.jsx src/pages/__tests__/HistoryPage.test.jsx 2>&1` | `consumers.txt` | 0 failures, no file edited |
| 3 | Form specs incl. keyboard | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/components/__tests__/AddLotForm.test.jsx 2>&1` | `form_tests.txt` | Keyboard-selection test present and green |
| 4 | Hand-rolled dropdown gone | `grep -n "useClickOutside\|useEscapeKey\|lotSuggest" frontend/src/components/AddLotForm.jsx 2>&1` | `dropdown_removed.txt` | No matches |
| 5 | Full suite | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run 2>&1` | `full_suite.txt` | 0 failures |
| 6 | Lint | `docker compose -f dev/docker-compose.yml exec frontend npx eslint src 2>&1` | `lint.txt` | No errors |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/Combobox.jsx` | MODIFY |
| `frontend/src/components/Combobox.module.css` | MODIFY |
| `frontend/src/components/__tests__/Combobox.test.jsx` | MODIFY |
| `frontend/src/components/AddLotForm.jsx` | MODIFY |
| `frontend/src/components/AddLotForm.module.css` | MODIFY |
| `frontend/src/components/__tests__/AddLotForm.test.jsx` | MODIFY |

---

## Execution evidence

**Date**: 2026-08-08

**Modified files**:
- `frontend/src/components/Combobox.jsx` — `allowFreeText` mode (the input is
  the value), `onSelect` side-channel, `inputClassName` pass-through and a
  docblock naming the two modes. Default behaviour untouched.
- `frontend/src/components/__tests__/Combobox.test.jsx` — 7 tests added, none
  changed.
- `frontend/src/components/AddLotForm.jsx` — the hand-rolled dropdown replaced
  by `<Combobox allowFreeText>`; `lotSuggestOpen`, `lotSuggestRef`, the local
  filtering and the `useClickOutside` / `useEscapeKey` / `useRef` imports gone.
- `frontend/src/components/AddLotForm.module.css` — the four dropdown classes
  removed (32 lines): this task deleted their only consumer.
- `frontend/src/components/__tests__/AddLotForm.test.jsx` — 2 tests added
  (keyboard selection with `aria-activedescendant`; a batch the product has
  never seen).

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Combobox specs | `docs/tasks/evidence/T040/combobox_tests.txt` | PASS — 21 passed (14 existing + 7 new) |
| 2 | Existing consumers unaffected | `docs/tasks/evidence/T040/consumers.txt`, `spec_diff.txt` | PASS — 105 passed; `SettingsPage`/`HistoryPage` and their specs have an empty diff |
| 3 | Existing Combobox assertions untouched | `docs/tasks/evidence/T040/spec_diff.txt` | PASS — 103 insertions, 0 deletions |
| 4 | Form specs incl. keyboard | `docs/tasks/evidence/T040/form_tests.txt` | PASS — 17 passed |
| 5 | Hand-rolled dropdown gone | `docs/tasks/evidence/T040/dropdown_removed.txt` | PASS — no matches, and no class left dangling |
| 6 | Full suite | `docs/tasks/evidence/T040/full_suite.txt` | PASS — 1580 passed, 95 files |
| 7 | E2E (the helper drives this input) | `docs/tasks/evidence/T040/e2e_lots.txt` | PASS — 11 passed in 15.6s |
| 8 | Visual + keyboard in the app | `docs/tasks/evidence/T040/visual.md`, `lot_dropdown.png` | PASS |
| 9 | ESLint + Prettier | `docs/tasks/evidence/T040/lint.txt` | PASS — exit 0, Prettier clean |

### Design decisions

**Two modes, named in the docblock.** "Pick one of these" (default) and "free
text with suggestions" are different components wearing the same name, and the
difference is exactly what the old duplication was about: a contact must be one
of the options, a batch number must not have to be. Writing that down in the
component is what stops the next person re-implementing the second one.

**`effectiveQuery`, so free text has no second source of truth.** In the default
mode the draft lives in `query`; in free-text mode the value *is* the draft, and
filtering, the highlight reset and the input all read the same thing. A separate
`query` there would have been a value that can disagree with itself.

**Enter is the list's only while the list has something to pick.** With an open
list and a highlighted option it selects; otherwise it falls through to the
form. Both directions are tested inside a real `<form>` (one asserting the
submit handler did *not* fire, one asserting it did), because the failure mode
here — typing a brand-new batch number and having Enter swallowed — is precisely
what free text exists to allow.

**`onSelect` is wired but has no consumer yet.** The paused feature hangs expiry
inheritance on it: picking a batch fills and locks the expiry, which is a
reaction to *the choice*, not to the resulting text. Adding it now costs one
line and keeps that feature from having to reopen this component.

**The dropdown's CSS went with it.** Unlike the dead `.submitBtn` found in T038
and left for T045, these four classes became dead *in this task* — leaving my
own litter for a later one is not deferral, it is mess.

### Finding: the card clips the popover (pre-existing, not fixed)

`.lotsCard` is `overflow: hidden`, so a suggestion list long enough to pass the
card's bottom edge is cut — with three batches, only two are reachable until the
user types. The replaced dropdown sat in the same place with the same
positioning and was clipped identically, so this is not a regression.

Left alone: it is outside the refactor plan's closed list of allowed
improvements. Recorded in `visual.md` because it should be fixed before the
paused feature lands — that feature adds an expiry date to every suggestion row
(taller list) and makes picking one fill and lock the expiry field
(load-bearing dropdown).
