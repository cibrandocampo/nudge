# Manual serial entry and faster lot entry

## Context

The GS1 scan feature (`docs/plans/scan-lot-from-datamatrix.md`, PR #74) gave a
stock lot a `serial_number` — the identity of one physical pack, read from the
DataMatrix printed on the box. Three gaps surfaced once it was in real use:

**1. The serial can only enter through the camera.** `AddLotForm` keeps it in a
state slot of its own (`scanned.serialNumber`, `AddLotForm.jsx:67`) and renders
it as a read-only chip with an X (`AddLotForm.jsx:245`). If the code is
scratched, the print is too small, the phone has no camera, or the decoder
simply fails, there is no way to register the pack's serial — even though the
backend has accepted a hand-written serial since day one. The manual path is
the fallback for a feature whose happy path is optical, and it does not exist.

**2. A serial can become impossible to read back.** The lots list only offers
the expander when a group holds more than one row (`isSplit`,
`StockLotsList.jsx:68`). A group of exactly one serialized pack therefore hides
its serial, and the row's trailing button is the delete button, so there is no
way in. `StockCard` documents that "the individual serials live in the detail" —
which, for the last remaining box, is not true. The user's case is literal:
*"if I need to look up the serial of a product it would be impossible if it is
the last one"*.

**3. Registering several packs is one form round-trip per box.** Coming back
from the hospital with six boxes of sensors means opening the add-lot form six
times, and retyping the same lot number and expiry each time. The form's only
exits today are Cancel and Save, and Save closes it.

## Decisions confirmed with user

| Topic | Decision |
|-------|----------|
| Serial as a form field | **The serial becomes a normal form field.** The scanner only prefills it, exactly as it prefills lot number and expiry. The read-only chip and its clear button disappear |
| Duplicate-serial check | Derived from the field's **current value**, whichever way it got there. Today the check only runs on a successful scan (`StockDetailPage.jsx:155`) |
| Which fields are always visible | **Quantity and expiry date.** Always, in every situation |
| Which fields start hidden | **Lot number and serial**, unless they already carry a value |
| Reveal control | A **`+ campos`** button that reveals *every* remaining hidden field at once. Once revealed, fields stay revealed — there is no hide button |
| After a scan | Only the fields the code actually filled are revealed. A code with no AI 21 leaves the serial field folded |
| On a validation error | No special behaviour. Fields with data are visible by the general rule, and a duplicate serial always implies the serial field has a value |
| Lots list expander | **Shown when the group has more than one row *or* any row carries a serial.** Behaviour with no serials is unchanged |
| Delete for a single serialized lot | Moves inside the expanded pack row, exactly as it already works for multi-row groups |
| Third form action | **"Guardar y añadir otro"** — saves the lot and keeps the form open |
| What carries over to the next lot | **Nothing but the field visibility.** All values start empty, as if the form had just been opened; the fields used for the previous lot stay revealed |
| Lot suggestions | Expired lots are **not suggested**. Lots with no expiry date still are |
| Picking a suggested lot | The lot's expiry date is **inherited and the field is locked**. A previously typed date is overwritten — one lot has one expiry, and picking from the list is an explicit act |
| Unlocking the expiry | Clearing or editing the lot number **unlocks** it. A hand-typed lot number that matches nothing never locks anything |
| Suggested lot with no expiry | The field **stays editable**. There is no date to inherit, so there is nothing to lock |
| Scanned expiry | **Never locked.** The date comes from the box itself; a misprint or a one-digit misread must remain correctable |
| Serial in the product-creation form | **Included.** `StockFormPage`'s initial batches get the same serial field and the same `+ campos` disclosure |

## Design proposal

### One source of truth for the serial

`fields` in `AddLotForm` (`AddLotForm.jsx:61`) grows a `serialNumber` key, and
`scanned` (`AddLotForm.jsx:67`) shrinks to what genuinely belongs to a scan:
`rawScan` and `parsed` (the GTIN and the values `reconcileStockFromLot` compares
against the product). `handleDecoded` writes the serial into `fields` like any
other prefill, and `resetForm` clears it with the rest.

Three things fall out of that unification rather than being built:

- `clearScannedSerial` (`AddLotForm.jsx:128`) disappears — clearing is emptying
  an input.
- The duplicate-serial blocker becomes a value derived from
  `fields.serialNumber` against `stock.lots`, so a hand-typed duplicate is
  caught before submitting instead of coming back as a 400. The check exists
  already but only fires on a successful scan (`AddLotForm.jsx:120`); it moves
  from the scan handler to the value. The optimistic update in
  `useCreateStockLot` already appends the pending lot with its serial to
  `stock.lots`, so two boxes registered back-to-back are covered too.
- The submit payload (`AddLotForm.jsx:149`) stops reading `scanned.serialNumber`
  and sends the field.

All of this is now inside one component. `StockDetailPage` receives the finished
payload through `onSubmit` and never sees a serial slot, so none of it reaches
the page.

### Field visibility is event-driven, not derived

"Visible if it has a value" describes the state at well-defined moments, **not
a continuous binding**. A continuously derived rule would make a field vanish
mid-typing the moment the user empties it — the worst possible behaviour for a
text input.

So visibility lives in state (`{ lot: boolean, serial: boolean }`) and is
recomputed only on these events:

| Event | Result |
|-------|--------|
| Form opened | Both false — the form starts clean, so nothing has a value |
| Scan decoded | A field becomes visible if the code filled it. Never turns visible→hidden |
| `+ campos` pressed | Both true, and the button disappears — nothing left to add |
| "Guardar y añadir otro" | Inherited verbatim from the lot just saved; values cleared |

Once true, a flag only goes back to false when the form closes.

### Lot suggestions carry the expiry

The suggestion list is built from `stock.lots` today as a bare set of lot
numbers (`AddLotForm.jsx:72`) and handed to `Combobox` as `options`. It becomes
a list of `{ lot_number, expiry_date }`, built by a new pure helper so the rules
are testable in isolation:

- lots whose `expiry_date` is before today are **excluded** — the backend
  rejects a past date (`StockLotSerializer.validate_expiry_date`), so
  suggesting one would offer a value that cannot be saved;
- lots with no `expiry_date` are **kept**, with `expiry_date: null`;
- the expiry is shown next to the number in the dropdown, so the autofill is
  visibly sourced rather than magic;
- a lot number that somehow holds two different expiry dates resolves to the
  **earliest** one. Pharmaceutically this cannot happen, but the data model
  allows it (lots group by lot number *and* expiry), so an old typo must not
  break the dropdown. A deterministic tiebreak, not a feature.

Picking a suggestion is no longer something this feature has to detect. T040
gave `Combobox` an `onSelect` side-channel (`Combobox.jsx:35`) that fires *only*
when an option is chosen from the list, alongside the `onChange` that free
typing already drives. Expiry inheritance hangs there: `onSelect` writes the
lot number, writes the expiry and records that the expiry is inherited, while
`onChange` — every keystroke — clears the inherited flag. The distinction the
plan needed between "picked" and "typed" is a prop, not a heuristic.

The expiry input then renders locked, reusing the existing `lockedInput` +
`lockBadge` pattern from `StockFormPage.jsx:233`. Those two classes are still
local to `StockFormPage.module.css:98`; T045 left them there because they had a
single consumer. With `AddLotForm` becoming the second, they move to
`styles/forms.module.css`, which is where form primitives live since the split.
Typing in the lot number field clears the inherited flag and the input is
editable again, keeping whatever date it holds.

If the picked lot has no expiry date, nothing is inherited and nothing is
locked.

### Saving without leaving

This is the step the refactor shrank the most. T038 gave `AddLotForm` a
promise-based submit contract: `onSubmit` resolves and the form clears and
collapses, rejects and everything stays put. "Guardar y añadir otro" is that
same resolve path without the collapse — `resetForm()` without `setOpen(false)`,
plus focus back to the quantity field.

Nothing threads through `StockDetailPage`: the page already holds the
reconciliation promise open until the user answers `StockValuesConfirmModal` and
settles it either way, so a save that triggers the product-values question
returns to the right place with no extra flag. `keepOpen` never leaves
`AddLotForm`.

Feedback that the save happened is the lots list itself: the form sits directly
under it, so the new row appears right above the fields — including offline,
where the optimistic append shows the pending lot.

The footer becomes three buttons: Cancel, "Guardar y añadir otro" (secondary),
and Save (primary). The offline and `scanBlocker` guards apply to both save
paths identically.

### Always-openable groups

`isSplit` (`StockLotsList.jsx:68`) is replaced by a predicate that means
*"there is something inside worth seeing"*:

```
rows.length > 1  ||  rows.some(row => row.serial_number)
```

Nothing else changes: with no serials and one row the group renders exactly as
it does today, trailing delete button included. With a serial, the chevron is
always there and delete lives in the expanded pack row, which is already how
multi-row groups behave. The pack counter keeps rendering the row count, `1`
included.

### The product-creation form

`StockFormPage`'s initial batches (`StockFormPage.jsx:327`) get the same
treatment: a serial field per batch row, hidden behind the same `+ campos`
control, with quantity and expiry always visible. There are no lot suggestions
here — a stock being created has no lots to suggest from.

**Can the batch rows reuse `AddLotForm` now that it is extracted?** No, and the
plan's original judgement stands: share the rule, not the markup. The two are
different shapes doing different jobs. `AddLotForm` is one vertical form for one
lot, owning a scanner, suggestions and a submit contract that fires a mutation
per lot. A batch row is one compact horizontal `<li>` among N, holding no
mutation at all — the rows are descriptors collected in `batches` state and
submitted with the stock in a single `Promise.allSettled`. Making `AddLotForm`
serve both would mean adding a mutation-less mode, a multi-instance mode and a
second layout to a component whose value is that it owns exactly one flow.

What the extraction does buy is somewhere for the *rule* to live: the visibility
state machine and its event table become a small hook or helper next to
`AddLotForm`, imported by both, instead of the same `useState` logic written
twice inside two pages. That is the duplication worth removing.

One check the detail page does not need: the batch rows are submitted in
parallel (`Promise.allSettled`, `StockFormPage.jsx:168`), so two rows sharing a
serial would race into the unique constraint and surface as a partial failure.
Duplicate serials **across batch rows** are rejected client-side in `validate()`
before submitting.

## Scope

### What is included

- Serial as a first-class field of `AddLotForm`, prefilled by the scanner.
- Duplicate-serial detection on the field value, from any origin.
- Progressive disclosure of lot number + serial behind `+ campos`, with the
  event-driven visibility rules above, as a rule shared by `AddLotForm` and
  `StockFormPage`'s batch rows.
- Lot suggestions carrying their expiry date, expired lots filtered out, and
  expiry inheritance with locking, hung on `Combobox`'s `onSelect`.
- "Guardar y añadir otro" in the add-lot form.
- The lots-list expander whenever a group carries a serial.
- The same serial field and disclosure in `StockFormPage`'s initial batches,
  plus cross-row duplicate-serial validation.
- `lockedInput` / `lockBadge` moved from `StockFormPage.module.css` to
  `styles/forms.module.css`.
- i18n keys in en / es / gl.
- Unit tests for the new helper, both components, and coverage for the new
  branches.

### What is NOT included

- **Copy-to-clipboard on a serial.** Discussed, not adopted here.
- **Any backend change.** `serial_number` is already writable, already
  duplicate-validated with a legible 400, and `StockLotViewSet.create` already
  honours the no-merge invariant for serialized lots.
- Editing an existing lot's serial (the lots list offers delete, not edit —
  unchanged).
- Any change to `StockCard`'s inventory-list rendering.
- Any change to the scanner itself, `gs1.js`, or the reconciliation flow.

### Already delivered elsewhere

- **Showing the serial in the consumption modals** was listed here as out of
  scope. **T042 delivered it**: a group holding exactly one identified pack
  names it on the group row, in both entry points, without adding a step.
- **A keyboard-accessible suggestion dropdown** was work this plan implied.
  **T040 delivered it**: `Combobox` in free-text mode replaced the hand-rolled
  list, and brought the `onSelect` channel this feature now depends on.

## Affected layers

| Layer | Impact |
|-------|--------|
| Backend (Django/DRF) | **None.** `serial_number` is writable, unique per stock for non-empty values, and validated |
| Frontend (React/Vite) | All of it: two components (`AddLotForm`, `StockLotsList`), one page (`StockFormPage`), their CSS modules, `styles/forms.module.css`, one new util, i18n, tests |
| Celery/Redis | None |
| Infrastructure (Docker) | None |
| Database (PostgreSQL) | None — no model change, no migration |

## Implementation order

No backend step exists, so the order is bottom-up within the frontend:

1. **Lot-suggestion helper.** New pure module: build `{ lot_number, expiry_date }`
   suggestions from a stock's lots, dropping expired ones and resolving a
   duplicated lot number to its earliest expiry. Unit-tested standalone.
2. **`lockedInput` / `lockBadge` to `styles/forms.module.css`**, with
   `StockFormPage` switched over. Pure move, no behaviour change — and the T044
   guard (`src/test/cssModuleReferences.test.js`) is the check that no reference
   was left behind.
3. **Serial unification in `AddLotForm`**: `fields.serialNumber`, scanner
   prefills it, blocker derived from the value, chip and `clearScannedSerial`
   removed. `StockDetailPage` is untouched — the payload contract already
   carries `serialNumber`.
4. **Progressive disclosure**, as a shared rule: the visibility state machine
   and its event table extracted next to `AddLotForm`, then consumed there —
   the `+ campos` button and the event rules.
5. **Suggestions with expiry inheritance and locking**, wiring step 1 into
   `Combobox`'s `onSelect` / `onChange` pair.
6. **"Guardar y añadir otro"**: entirely inside `AddLotForm` — `resetForm()`
   without collapsing, plus the third footer button. No page change.
7. **Expander rule** in `StockLotsList`.
8. **`StockFormPage` batches**: serial field, the shared disclosure rule from
   step 4, cross-row duplicate validation, serial passed to `useCreateStockLot`.
9. **i18n** for en / es / gl — all three files, flat dotted keys.
10. **Tests**: update the specs that assert on the removed chip (now split
    across `AddLotForm.test.jsx` and `StockDetailPage.test.jsx`), add coverage
    for every new branch, verify the frontend coverage gates still pass.

## Critical files

| File | Changes |
|------|---------|
| `frontend/src/components/AddLotForm.jsx` | Serial as a form field (`fields`, line 61; `scanned`, line 67); duplicate blocker off the value (today scan-only, line 120); chip + `clearScannedSerial` removed (lines 245, 128); visibility state + `+ campos`; expiry inheritance via `Combobox`'s `onSelect`; save-and-add-another |
| `frontend/src/components/AddLotForm.module.css` | Serial input styling, `+ campos` button, locked expiry; removal of the chip styles (`serialChip`, `serialLabel`, `serialValue`, `serialClear`) |
| `frontend/src/components/StockLotsList.jsx` | Expander predicate (`isSplit`, line 68) |
| `frontend/src/components/Combobox.jsx` | **No change** — `allowFreeText` and `onSelect` (line 35) already provide what suggestion-picking needs |
| `frontend/src/pages/StockDetailPage.jsx` | **No change expected** — it holds no form state since T038; the `onSubmit` payload already carries `serialNumber` |
| `frontend/src/pages/StockFormPage.jsx` | Serial per batch row (`batches.map`, line 327), disclosure, cross-row duplicate check (`Promise.allSettled`, line 168), serial in the `createStockLot` call |
| `frontend/src/pages/StockFormPage.module.css` | Batch serial field; local lock classes removed (`lockedInput`, line 98; `lockBadge`, line 104) in favour of the shared ones |
| `frontend/src/styles/forms.module.css` | `lockedInput` / `lockBadge` moved in from `StockFormPage.module.css` |
| `frontend/src/utils/lotSuggestions.js` *(new)* | Build suggestions with expiry, filter expired, earliest-expiry tiebreak |
| `frontend/src/i18n/en.json`, `frontend/src/i18n/es.json`, `frontend/src/i18n/gl.json` | `+ campos`, "Guardar y añadir otro", serial placeholder/help, inherited-expiry hint, duplicate-serial-in-batches error |
| `frontend/src/components/__tests__/AddLotForm.test.jsx` | `serial-chip` / `serial-clear` assertions (lines 244, 273, 302) rewritten against the input; new cases for disclosure, suggestions, save-and-add-another |
| `frontend/src/pages/__tests__/StockDetailPage.test.jsx` | The remaining `serial-chip` assertions (lines 880, 907, 1179, 1277) rewritten against the input; single-serial expander case |
| `frontend/src/pages/__tests__/StockFormPage.test.jsx` | Batch serial field, disclosure, duplicate-serial validation |
| `frontend/src/utils/__tests__/lotSuggestions.test.js` *(new)* | Helper rules |
| `frontend/src/hooks/mutations/useCreateStockLot.js` | **No change** — already accepts and sends `serialNumber` |

## Risks and considerations

- **Visibility as a derived value is the trap in this feature.** Binding
  "visible" to "has a value" makes a field disappear while the user is deleting
  its content. The design is explicit that visibility is recomputed on events
  only, and that a revealed field is never re-hidden while the form is open.
- **`serial_number` is `max_length=20`.** The input must cap at 20 or the
  backend answers 400. That is the GS1 AI 21 limit, so it is a real bound, not
  an arbitrary one.
- **Deleting a single serialized lot costs one extra tap** (expand, then
  delete). Accepted as the price of consistency with multi-pack groups, and it
  puts a confirmation-free destructive action one step further away.
- **`data-testid="group-expander"` will now appear on rows that never had it.**
  Two existing specs assert its *absence* (`StockDetailPage.test.jsx:781, 790`);
  both use serial-free fixtures, so they should still hold — worth confirming
  rather than assuming.
- **E2E specs touch the lots list** (`e2e/tests/inventory.spec.js`,
  `stock-expiry.spec.js`, `helpers/stocks.js`). The grid is a 4-column subgrid
  where the trailing button owns column 4 either way, so the layout should
  absorb the change, but the visual specs are the check.
- **Moving `lockedInput` / `lockBadge` between stylesheets is the one change
  nothing used to catch.** It is caught now: `src/test/cssModuleReferences.test.js`
  (T044) fails naming the file, binding, class and stylesheet. Watch the second
  failure mode too — if a moved class ends up composed on the same element as
  one it used to share a file with, the winner becomes bundle order, which is
  how T045 found the lot tint had been dead since T039.
- **Coverage gates are not uniform**: statements/functions/lines at 95,
  **branches at 93** (`vitest.config.js`). This feature adds a lot of small
  branches, and `StockFormPage` is still among the weakest files for branch
  coverage, so the new code has to be tested densely enough to not drag the
  global branch number down. `AddLotForm` starts from a better place than the
  page did — it arrived in T038 with its own spec.
- **A duplicated lot number with two expiry dates** is a data anomaly, not a
  supported state. The earliest-expiry tiebreak keeps the UI deterministic and
  is documented as such, so nobody later reads it as intentional support.
- **Offline**: both save paths keep the existing `reachable` guard, and
  "Guardar y añadir otro" inherits it — the add-lot form already refuses to
  submit offline.

## Open design decisions

None. All decisions above are confirmed.

## Re-based, 2026-08-08 (T046)

This plan was written against the pre-refactor code. The
[stock frontend refactor](stock-frontend-refactor.md) (T037–T045) then moved
most of what it names, so everything structural was rewritten against the tree
as it now stands. If a passage reads as though it were written twice, this is
why.

What changed in the document:

- **The add-lot form is `components/AddLotForm.jsx`**, not `StockDetailPage`
  (T038). Serial state, the chip, `clearScannedSerial`, the duplicate check and
  the suggestion list all moved with it, and `StockDetailPage` now expects no
  change at all.
- **The expander rule is `components/StockLotsList.jsx:68`** (T037), not
  `StockDetailPage.jsx:476`.
- **Suggestion picking is `Combobox`'s `onSelect`** (T040), not a hand-rolled
  dropdown. Expiry inheritance hangs off it, which removes the need to
  distinguish "picked" from "typed" by hand.
- **`lockedInput` / `lockBadge` go to `styles/forms.module.css`** (T045), not
  `shared.module.css`, which no longer exists.
- **The consumption-modal item left "not included"** — T042 delivered it.
- **"Guardar y añadir otro" shrank to one component.** T038's promise-based
  submit contract means `keepOpen` never reaches the page.

What did **not** change: the "Decisions confirmed with user" table, which is
byte-identical to the version agreed with the user. Its parenthetical file
references (e.g. `StockDetailPage.jsx:155`) were deliberately left alone rather
than silently edited; the current locations are in *Critical files* above.
