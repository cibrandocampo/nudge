# Stock frontend refactor

## Context

The stock area of the frontend grew feature by feature — lots, sharing, groups,
depletion estimates, GS1 scanning, serialized packs — and the seams show. It is
not broken code: the pure helpers (`lotsForSelection`, `stockSeverity`, `gs1`,
`stockScanReconcile`) are shared, well documented and unit-tested, and the
mutation hooks follow one uniform pattern. What has not kept up is the
**component layer**: markup and flows got copied instead of extracted.

The trigger was the plan in
[`manual-serial-and-faster-lot-entry.md`](manual-serial-and-faster-lot-entry.md).
Splitting it into tasks produced two tasks implementing the same
field-disclosure rule in two different files — the duplication was about to be
designed in, not inherited. That plan is **paused** until this refactor lands.

Every item below was verified in the code, not assumed:

| # | Finding | Evidence |
|---|---------|----------|
| 1 | `StockDetailPage` is the largest file in the app and holds four unrelated concerns | 799 lines, 13 `useState`, 0 `useEffect`. Next largest page: `SettingsPage` at 660 |
| 2 | The lot-row markup exists twice | `StockCard.jsx:118-142` and `StockDetailPage.jsx:480-503` — same icon, quantity, expiry and pill, two parents |
| 3 | Two parallel grid contracts for that row | `shared.module.css` `.cardLotsBlock` (3 columns) and `StockDetailPage.module.css` `.lotsList` (4 columns), coupled by the undeclared `data-with-pills` attribute protocol |
| 4 | The two lot modals are the same flow twice | `LotSelectionModal` (305 lines, quantity N) and `LotPickerModal` (197 lines, quantity 1); the second **imports the first's CSS module** |
| 5 | The lot-number dropdown is a weaker re-implementation of `Combobox` | `StockDetailPage.jsx:82-92, 635-655` — no keyboard navigation, no `aria-activedescendant`, `mousedown` only. `Combobox` has all three but only allows *choosing* an option, never free text — which is why it was not reused |
| 6 | Four inventory alert blocks repeat one skeleton | `InventoryPage.jsx:147, 172, 200, 228` — card + header + dot + title + badge list, differing only in variant and copy. `AlertBanner` is a one-line banner, a different component |
| 7 | `shared.module.css` is becoming a dumping ground | 1024 lines, 138 selectors, mixing button primitives, card primitives and lot-specific classes |

## Decisions confirmed with user

| Topic | Decision |
|-------|----------|
| Do this before the feature | **Yes.** The feature plan waits for this to land |
| `StockDetailPage` | Extract the add-lot form and the lots list into their own components |
| Lot modals | Unify — one selection flow, one stylesheet, no cross-imports |
| Lot row | One shared `LotRow` component and **one** grid contract |
| `Combobox` | Add a free-text mode and adopt it for the lot-number field |
| Inventory alerts | Extract the repeated alert card |
| `shared.module.css` | **Split it**, despite being the riskiest item with the least visible payoff — flagged and accepted |
| Behaviour invariant | **Improvements allowed alongside the moves**, from the closed list below. Nothing outside that list changes behaviour |
| Test hooks | `data-testid` values stay identical throughout. Unit and e2e specs identify rows by them, and they are the safety net for the whole refactor |

### The closed list of allowed improvements

Free-form "fix what we find" is what makes a large refactor unattributable when
something breaks. Exactly four behaviour changes are authorised:

1. **Keyboard accessibility on the lot-number field** — arrow keys and
   `aria-activedescendant`, inherited by adopting `Combobox` (finding 5).
2. **The serial is visible when a group holds a single identified pack** in the
   consumption modals. Today the pack step is skipped — correctly, there is
   nothing to choose — and the user consumes a box without ever seeing which
   one. This is the item deferred from the feature plan; the modal unification
   is when it costs nothing.
3. **One shared rule for skipping the pack step**, instead of `packs.length > 1`
   written independently in both modals.
4. **`data-with-pills` becomes an explicit prop** of `LotRow`, computed in one
   place, instead of an attribute each caller must remember to set.

Anything else found along the way gets written down, not fixed.

## Design proposal

### R1 — `StockDetailPage` split into three

The page currently owns: the product header card, the sharing sections, the
lots list, the add-lot form (with its scanner, suggestions and blockers), the
consumption modal and the reconciliation modal. Two of those leave:

- **`AddLotForm`** — owns *input state and validation*: quantity, expiry, lot
  number, serial, the scanner, the scan blocker, the suggestion dropdown.
- **`StockLotsList`** — owns the grouped list: group rows, expansion state,
  pack rows, the delete affordance.

The page keeps *data and mutations*: queries, `createLot` / `updateStock` /
`deleteLot`, the reconciliation modal, the consumption modal.

The boundary that makes this work is the submit contract: `AddLotForm` calls
`onSubmit(payload)` and **the returned promise decides what happens next** —
resolve resets the form, reject leaves every value in place for the user to fix.
The form never learns what a mutation, a reconciliation modal or an offline
queue is; the page never learns what a scan blocker is.

Expected outcome: the page drops to roughly 400 lines and 6 `useState`.

### R2 — One lot consumption flow

`LotSelectionModal` already handles the single-unit case internally (`isSingle`,
line 33). `LotPickerModal` is therefore not a second flow but a second *copy* of
one, wrapped around a mutation.

The unified shape:

- **`LotConsumeModal`** — the flow: pick group(s), then packs when the choice is
  real. Takes `needed` and calls `onConfirm(lotSelections)`. This is
  `LotSelectionModal` generalised, not rewritten.
- **`LotPickerModal`** shrinks to what actually distinguishes it: `needed={1}`,
  its own copy, and ownership of the `useConsumeStock` mutation.
- One stylesheet, renamed to match the flow component. The cross-module import
  disappears.
- The skip rule lives in one exported predicate (allowed improvement 3), and a
  group holding exactly one pack shows that pack's serial instead of hiding it
  (allowed improvement 2).

### R3 — `LotRow` and a single grid contract

One component renders a lot row wherever it appears, with a slot for the
trailing control:

- `StockCard` passes no trailing child — read-only list.
- `StockLotsList` passes the delete button, or the group expander.

The grid contract moves to a single place, defined for four columns where the
trailing one is `auto` and collapses when empty — which is exactly what the
3-column card variant is today. `data-with-pills` stops being something each
caller sets by hand: `LotRow` derives it from the lots it is given.

This has a second effect that matters for R6: after it, every lot-specific CSS
class has exactly one consumer.

### R4 — `Combobox` learns free text

`Combobox` commits a value only through `selectOption`; typing updates an
internal `query` that is discarded on close. That is correct for picking a
contact or a stock group, and useless for a lot number, which must accept a
value that does not exist yet.

A `allowFreeText` mode where the input *is* the value: typing calls `onChange`,
picking an option calls `onChange` plus an `onSelect` side-channel — which is
what the feature will later hang expiry inheritance on. The existing consumers
(`SettingsPage`, `HistoryPage`) keep their current behaviour untouched; the flag
is off by default.

Then `AddLotForm` deletes its hand-rolled dropdown, its `useClickOutside` and
its `useEscapeKey`, and gains keyboard navigation for free.

### R5 — `StockAlertCard`

A card with a severity variant, a dotted title and a list of badge children.
The four inventory blocks become four usages of it, each keeping its own
`data-testid`. Roughly 80 lines of repetition collapse to one component plus
four short calls.

### R6 — Splitting `shared.module.css`, last

**This goes last on purpose.** After R1–R5, whole families of classes have a
single consumer, so the split is a smaller and better-informed operation than it
would be today.

Files are split by role — buttons, cards, forms, lots, layout — **without
renaming a single class**. The diff is moved blocks plus import lines, which is
reviewable; a rename wave on top would not be.

The real hazard is that **CSS Modules fail silently**: a class that moved to a
file the component does not import resolves to `undefined`, and React renders an
unstyled element without a single error, in the build or in the tests. So the
split ships with a guard: a test that collects every `styles.X` reference in the
JSX and asserts the class exists in the module actually imported there. It costs
little, it catches the one failure mode of this task, and it keeps guarding
after the refactor.

## Scope

### What is included

- R1 — `AddLotForm` and `StockLotsList` extracted from `StockDetailPage`.
- R2 — one consumption flow, one stylesheet, allowed improvements 2 and 3.
- R3 — `LotRow` shared by `StockCard` and `StockLotsList`, one grid contract,
  allowed improvement 4.
- R4 — free-text `Combobox`, adopted by the lot-number field, allowed
  improvement 1.
- R5 — `StockAlertCard` for the four inventory alerts.
- R6 — `shared.module.css` split by role plus the class-reference guard test.
- Unit tests for every new component, keeping the existing `data-testid` values.

### What is NOT included

- **Any feature work.** No serial input, no `+ campos`, no
  "guardar y añadir otro", no expander rule change. That is the paused plan.
- **Any backend change.** No models, no serializers, no migrations.
- **Class renames** in the CSS split — moves only.
- **Behaviour changes outside the closed list of four.**
- `RoutineFormPage` and `SettingsPage`, the other two long pages. Out of the
  stock area; their own problem, their own plan.

## Affected layers

| Layer | Impact |
|-------|--------|
| Backend (Django/DRF) | None |
| Frontend (React/Vite) | All of it: 5 new components, 4 pages, the shared stylesheet split across every page that imports it |
| Celery/Redis | None |
| Infrastructure (Docker) | None |
| Database (PostgreSQL) | None |

## Implementation order

Each step must be independently mergeable and green on its own.

1. **R1 — extract `AddLotForm` + `StockLotsList`.** Pure move; existing specs
   are the witness.
2. **R3 — `LotRow` + single grid contract.** Comes after R1 so it lands in
   `StockLotsList` rather than in the page.
3. **R4 — free-text `Combobox` + adoption.** Replaces the hand-rolled dropdown
   inside the now-small `AddLotForm`.
4. **R2 — unify the consumption modals**, with allowed improvements 2 and 3.
5. **R5 — `StockAlertCard`.** Independent of everything above; can move earlier
   if convenient.
6. **R6 — split `shared.module.css` + guard test.** Last, when the class
   families have settled.
7. **Re-base the feature plan.** `manual-serial-and-faster-lot-entry.md` names
   files and line numbers that this refactor invalidates — `StockDetailPage.jsx:476`,
   the chip, the hand-rolled dropdown. Its "Critical files" and
   "Implementation order" sections get rewritten against the new components
   before `/dev-2-tasks` runs on it again.

## Critical files

| File | Changes |
|------|---------|
| `frontend/src/pages/StockDetailPage.jsx` | Loses the add-lot form and the lots list; keeps queries, mutations and modals |
| `frontend/src/components/AddLotForm.jsx` *(new)* | Form state, scanner, suggestions, blockers; promise-based submit contract |
| `frontend/src/components/StockLotsList.jsx` *(new)* | Grouped list, expansion state, pack rows, delete affordance |
| `frontend/src/components/LotRow.jsx` *(new)* | One lot row, trailing-control slot, derives `data-with-pills` |
| `frontend/src/components/StockCard.jsx` | Renders `LotRow` instead of its own copy |
| `frontend/src/components/LotSelectionModal.jsx` | Generalised into the single consumption flow |
| `frontend/src/components/LotPickerModal.jsx` | Shrinks to `needed={1}` plus the consume mutation |
| `frontend/src/components/Combobox.jsx` | `allowFreeText` mode and an `onSelect` side-channel; default behaviour unchanged |
| `frontend/src/components/StockAlertCard.jsx` *(new)* | Card + variant + dotted title + badge children |
| `frontend/src/pages/InventoryPage.jsx` | Four alert blocks become four usages |
| `frontend/src/styles/shared.module.css` | Split by role; no class renamed |
| `frontend/src/styles/*.module.css` *(new)* | Buttons, cards, forms, lots, layout |
| `frontend/src/**/__tests__/*` | New component specs; existing specs keep their assertions and testids |
| `docs/plans/manual-serial-and-faster-lot-entry.md` | Re-based after step 6 |

## Risks and considerations

- **CSS Modules fail silently.** A missing class is `undefined`, not an error —
  no build failure, no test failure, just an unstyled element. This is the single
  most dangerous property of R6 and the reason the guard test ships with it.
- **The e2e visual specs are the only real witness for CSS moves**
  (`bottomnav-visual`, `pendingbadge-mobile-visual`, `stockform-buttons-visual`,
  `container-width`). Per MEMORY.md they carry residual flakiness under
  full-suite load, so they are run spec by spec, and a failure is diagnosed
  before it is blamed on flakiness.
- **R2 touches consumption**, the one flow that mutates real stock counts. The
  existing modal specs must keep passing unmodified except where allowed
  improvements 2 and 3 change them — and those two get their own new tests.
- **Coverage gates are not uniform**: 95 for statements/functions/lines,
  **93 for branches**. Moving code between files redistributes coverage; a
  component extracted without its own spec can pass the global gate while its new
  file is barely covered. Each new component ships with its own tests.
- **"Improvements allowed" is bounded by the list of four.** Anything else found
  is recorded, not fixed. Without that boundary a refactor and a change of
  behaviour become indistinguishable in the diff.
- **The feature plan is stale from step 1 onward** and must not be handed to
  `/dev-2-tasks` until step 7 rewrites it.
- **This is refactoring ahead of need for R2 and R5**: the paused feature touches
  neither the consumption modals nor the inventory alerts. Recorded here as the
  known cost of doing the whole area in one pass, which was the explicit choice.

## Open design decisions

None. All decisions above are confirmed.
