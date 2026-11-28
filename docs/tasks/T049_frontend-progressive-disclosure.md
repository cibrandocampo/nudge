# T049 — Quantity and expiry always; lot and serial behind `+ campos`

## Context

Plan: [docs/plans/manual-serial-and-faster-lot-entry.md](../plans/manual-serial-and-faster-lot-entry.md)
— implementation order, step 4, and five rows of the confirmed decisions table.

Registering a box is four fields today, of which two are usually empty. The
decision is that **quantity and expiry are always visible**, **lot number and
serial start hidden** unless they already carry a value, and a single
**`+ campos`** button reveals every remaining hidden field at once. There is no
hide button: once revealed, fields stay revealed until the form closes.

The trap this task exists to avoid is written into the plan: *"visible if it has
a value"* describes the state at well-defined moments, **not a continuous
binding**. A continuously derived rule makes a field vanish mid-typing the
moment the user empties it.

**Dependencies**: T048 — there must be a serial *field* to hide. Before T048 the
serial is a chip that only exists after a scan.

## Objective

The add-lot form opens on two fields, reveals the other two on demand or when a
scan fills them, and never re-hides a field the user can see.

## Step 1 — Extract the rule, do not inline it

The visibility state machine goes in its own module next to `AddLotForm` — a
hook (`useFieldDisclosure`) or a pure reducer, whichever reads better — because
T053 gives `StockFormPage`'s batch rows the same behaviour. **Share the rule,
not the markup**: the two layouts stay separate, as the plan concluded.

State shape: `{ lot: boolean, serial: boolean }`, recomputed **only** on these
events:

| Event | Result |
|-------|--------|
| Form opened | Both hidden — the form starts clean, so nothing has a value |
| Scan decoded | A field becomes visible if the code filled it. Never visible → hidden |
| `+ campos` pressed | **Every field hidden at that moment becomes visible** — which may be one or two — and the button disappears, because there is nothing left to add |
| Form closed | Reset to both hidden |

The reveal button acts on *whatever is currently folded*, not on "both": after a
scan has already revealed the lot number, pressing it reveals the serial alone.
The count is read at press time, never assumed.

Once visible, a field only folds again when the form closes.

## Step 2 — Wire it into `AddLotForm`

- Quantity and expiry render unconditionally.
- Lot number renders when `lot` is true; serial when `serial` is true.
- A `+ campos` button renders while any field is still hidden, and disappears
  once both are revealed.
- `handleDecoded` reveals only the fields the payload actually filled: a code
  with no AI 21 leaves the serial folded.
- A validation error needs no special handling. A duplicate serial always
  implies the serial field has a value, so it is visible by the general rule —
  add a test that pins this rather than leaving it to inference.

## Step 3 — Accessibility

The reveal button is a `<button type="button">`, not a div. Hidden fields are
**not rendered** rather than `display: none`, so nothing unreachable sits in the
tab order or the accessibility tree.

## Step 4 — i18n

One new key in all three locales — they are flat objects with dotted keys:

| Key | en | es | gl |
|-----|----|----|----|
| `inventory.moreFields` | More fields | + campos | + campos |

Confirm the three files still have identical key sets and the same total.

## Step 5 — Tests

In `AddLotForm.test.jsx`:

1. a freshly opened form shows quantity and expiry, and **not** lot number or serial;
2. `+ campos` reveals both, and the button disappears;
3. a scan carrying a lot number reveals the lot field and leaves the serial folded;
4. a scan carrying both reveals both;
4b. with the lot already revealed by a scan, `+ campos` reveals **only** the
    serial and then disappears — the one-field case, which is what the button
    does most often in practice;
5. a revealed field stays revealed when the user empties it — the anti-trap test,
   and the one that fails if visibility is ever bound to the value;
6. closing and reopening the form starts folded again;
7. a duplicate-serial blocker leaves the serial field visible.

## DoD — Definition of Done

1. The disclosure rule lives in its own module, not inline in `AddLotForm` (`grep -rn "useFieldDisclosure\|fieldDisclosure" frontend/src` shows a module and its consumer).
2. A newly opened form renders exactly two fields (test 1).
3. Emptying a revealed field does not hide it (test 5).
4. A scan reveals only what it filled (tests 3 and 4).
5. Hidden fields are absent from the DOM, not merely invisible (asserted with `queryBy…` returning null).
6. The three i18n files have identical key sets, `inventory.moreFields` present in each.
7. Full suite passes with the coverage gates (95 statements/functions/lines, **93 branches**).
8. ESLint and Prettier clean.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Form spec | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npx vitest run src/components/__tests__/AddLotForm.test.jsx 2>&1` | `form_tests.txt` | 0 failures, the seven cases present |
| 2 | Rule is extracted | `grep -rn "useFieldDisclosure\|fieldDisclosure" frontend/src 2>&1` | `rule_extracted.txt` | A module plus its consumer, no inline state machine |
| 3 | i18n parity | Compare key sets across `en/es/gl` | `i18n_parity.txt` | Identical, `inventory.moreFields` in all three |
| 4 | Full suite + coverage | `docker compose --env-file .env -f dev/docker-compose.yml exec -T frontend npx vitest run --coverage 2>&1` | `full_suite.txt` | 0 failures, no `ERROR: Coverage for` line |
| 5 | Lint + format | `npx eslint src` and `npx prettier --check src` | `lint.txt` | No errors |
| 6 | Manual on a narrow viewport | Phone or 390px browser against the dev stack | `manual.md` | Two fields on open; `+ campos` reveals both and vanishes; a scan reveals only what it filled |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/components/useFieldDisclosure.js` *(new; name may differ if a reducer reads better)* | CREATE |
| `frontend/src/components/__tests__/useFieldDisclosure.test.js` *(new)* | CREATE |
| `frontend/src/components/AddLotForm.jsx` | MODIFY |
| `frontend/src/components/AddLotForm.module.css` | MODIFY (`+ campos` button) |
| `frontend/src/components/__tests__/AddLotForm.test.jsx` | MODIFY |
| `frontend/src/i18n/en.json`, `es.json`, `gl.json` | MODIFY |

---

## Execution evidence

**Date**: 2026-08-08

**Modified files**:

- `frontend/src/hooks/useFieldDisclosure.js` — CREATED. The rule, on its own.
- `frontend/src/hooks/__tests__/useFieldDisclosure.test.js` — CREATED. 6 cases against the rule in isolation.
- `frontend/src/components/AddLotForm.jsx` — folds the batch number and serial, reveals what a scan filled, renders the control.
- `frontend/src/components/AddLotForm.module.css` — `.moreFieldsBtn`.
- `frontend/src/components/__tests__/AddLotForm.test.jsx` — 8 cases added; 10 existing ones now open the fields first.
- `frontend/src/pages/__tests__/StockDetailPage.test.jsx` — 3 existing cases adapted.
- `frontend/src/i18n/{en,es,gl}.json` — `inventory.moreFields`.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Hook + form specs | `evidence/T049/form_tests.txt` | PASS — 39 tests across the two files, 0 failures |
| 2 | The rule is extracted, not inlined | `evidence/T049/rule_extracted.txt` | PASS — a module in `hooks/` and one consumer; no state machine left in the component |
| 3 | i18n parity | `evidence/T049/i18n_parity.txt` | PASS — en/es/gl at 507 each, identical, exactly one key added |
| 4 | Full suite + coverage | `evidence/T049/full_suite.txt` | PASS — 99 files, 1637 tests, no `ERROR: Coverage for` line |
| 5 | CSS guard | (inline) | PASS — 238 files, 941 references, 0 violations |
| 6 | Lint + Prettier | `evidence/T049/lint.txt` | PASS — ESLint exit 0; "All matched files use Prettier code style!" |
| 7 | Narrow viewport, against the running app | `evidence/T049/manual_1_folded.png`, `manual_2_revealed.png` | PASS — 390×844, two fields on open, both revealed on demand, control gone afterwards |

### The eight cases, and the one that matters most

Case 6 — *"keeps a revealed field on screen when the user empties it"* — is the
whole reason the rule is event-driven rather than derived. Binding visibility to
"has a value" would make the field vanish mid-deletion, which is the worst
possible behaviour for a text input. That test fails the moment anyone
reintroduces the binding.

Case 5 — *"reveals only what is still folded, one field rather than two"* — pins
the clarification made while planning: the control acts on whatever is folded at
the moment it is pressed, which in practice is most often a single field (a scan
has already opened the batch number).

### Design decisions

**The hook lives in `src/hooks/`, not `src/components/`** as the task's file
table suggested. That directory already holds the project's behaviour hooks —
`useClickOutside`, `useEscapeKey` — while `useToast` sits in `components/` only
because it is bound to `ToastProvider`. This rule is bound to nothing and T053
imports it from a page, so `hooks/` is where it belongs.

**Folded fields are absent from the DOM, not `display: none`.** Nothing
unreachable sits in the tab order or the accessibility tree, and the tests assert
with `queryBy…` returning null rather than checking a style.

**`disclosure.reset()` is called by `close()`, not by `resetForm()`.** The two
pieces of state deliberately diverge: T051's save-and-continue clears the values
and *keeps* the flags, so the reset has to hang off closing the form rather than
off clearing it. Putting it in `resetForm` would have been the natural-looking
choice and would have broken T051 before it was written.

**`+ More fields`, with the plus as an icon.** The decision table names the
control `+ campos`, but the `+` in this codebase is an `<Icon name="plus">`, as
the add-lot toggle right above it already does. So the key holds the words only —
`More fields` / `Más campos` / `Máis campos` — and the icon supplies the plus.

**Ten existing tests now open the fields before typing into them.** That is the
correct fix rather than a concession: the user's flow genuinely changed, so a
test that types into the batch number has to reveal it first, exactly as a person
does. Two others were rewritten to assert the field is *absent* where they used
to assert it was empty — an unreadable code and a lot-only payload both leave the
serial folded now.
