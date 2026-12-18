# Serial choice when consuming single-unit packs

## Context

A lot that carries a GS1 serial (AI 21) is one physical pack, stored as its own `StockLot`
(`docs/plans/scan-lot-from-datamatrix.md`). That plan gave the consumption picker two steps: **pick the
lot, then pick the pack by serial**. `docs/plans/consume-stock-rules-and-swipe.md` (PR #111) removed the
second step because a FIASP box holds **one serial and 5 cartridges**: a loose cartridge shows its lot
and expiry, never its box's serial, so the question could not be answered. Since then the picker asks
the lot, never the box (`lotsForSelection` groups by `(lot_number, expiry_date)`,
`frontend/src/utils/lotsForSelection.js`), and the backend's `Stock.has_lot_choice()`
(`backend/apps/routines/models.py:228`) counts the same groups.

That is right for multi-unit packs and wrong for single-unit ones. A glucose sensor **is** its box: the
serial is printed on the unit the user holds, and a device problem is reported to the manufacturer by
lot **and serial**. With six sensors of the same lot the app asks nothing, takes the oldest row in
consumption order, and the history (`StockConsumption.consumed_lots`, which snapshots `serial_number`)
may record a serial that is not the sensor that was used. The history becomes useless for exactly the
case it exists for.

## Decisions confirmed with the user

| Topic | Decision | Why |
|-------|----------|-----|
| Which products ask for the serial | Those with **`default_lot_quantity == 1`** ("units per pack" = 1) and kind `units`. Multi-unit products keep the lot-only picker; their serials are ignored for selection. | The product says whether a pack is one unit. A 30-tablet box with one tablet left must not start asking serials. |
| Empty `default_lot_quantity` | **Does not qualify.** The rule is strict: the owner sets 1 on the product. | Predictable. Existing sensor products are reviewed once after the release. |
| Bottles (`kind = container`) | **Excluded.** Opening a bottle keeps choosing the lot only. | The user's choice; bottles always store `default_lot_quantity = 1`, so the kind must be checked explicitly. |
| Picker shape | **Back to the pre-#111 two steps: lot first, then serial.** The first serial in consumption order is preselected; the user can change it. | The user's choice: the flow already existed and was known. |
| Only one possible choice | **Consume directly**, no dialog, as with a single lot today. | Nothing to ask. |
| Server enforcement | **None.** `consume_lots` keeps its consumption-order fallback when no selection arrives; `requires_lot_selection` reflects the serial choice. | There are no old clients; every client asks before sending. |
| Paths covered | Every consumption of units: the product page's −1 / swipe (`useConsumeOne` → `LotPickerModal`) and a routine log (`routineLotDecision` → `LotConsumeModal`). | One rule everywhere the history is written. |

Decided during planning (stated, not asked):

- **Unserialized rows in a qualifying product.** A hand-entered row without a serial (e.g. "2 sensors,
  lot X") is still an anonymous count. In the serial step it appears as **one extra option, "No serial"**,
  after the serials. A group with no serialized rows skips the serial step entirely.
- **A routine dose of more than one unit** picks as many serials as units needed (multi-select, the
  first N in consumption order preselected), as the pre-#111 flow did.
- **One group, several serials**: the lot step is skipped and the picker opens on the serial step.

## Design

### The rule, once on each side

A product **asks for the serial** when `kind == units` and `default_lot_quantity == 1`. For such a
product the unit of choice is the pack: the distinct choices are the consumable `(lot_number,
expiry_date, serial_number)` triples. For any other product they are the `(lot_number, expiry_date)`
pairs, as today.

```
there is a choice  ⇔  distinct consumable choices > 1
```

- **Backend**: `Stock.has_lot_choice()` adds `serial_number` to the grouping key when the stock asks for
  the serial; both its prefetched and its query branch. `requires_lot_selection` on stocks and routines
  follows for free (`serializers.py:555`, `:1074`; the routine one already returns false for bottles).
  `consume_lots` and the consumption order are untouched.
- **Frontend**: `lotsForSelection(stock, today)` keeps one entry per `(lot_number, expiry_date)` group
  and, when the stock asks for the serial, splits each group's rows into `packs` (serialized rows, in
  consumption order, with `serial_number`) and `bulk` (the rest). `needsLotChoice` becomes "more than one
  group, or one group whose `packs` plus its bulk option are more than one choice". `allocateFromGroup`
  takes the chosen packs first, then bulk rows. For products that do not ask, `packs` is empty and
  everything behaves as today.

### The picker

`LotConsumeModal` gains back a second step. `LotPickerModal` (always one unit) reuses it, with the serial
step as a radio list.

```
lot step (only if > 1 group)          serial step (only if the chosen group has > 1 choice)
┌──────────────────────────┐          ┌─────────────────────────────┐
│ ● LOT A · exp 03/2027 (3)│  ──────▶ │ LOT A · 3 packs             │
│ ○ LOT B · exp 06/2027 (2)│          │ ● SN 1234567890  (preselected)
└──────────────────────────┘          │ ○ SN 1234567891             │
                                       │ ○ No serial (1)             │
                                       └─────────────────────────────┘
```

Both steps keep today's look (radio list, Back returns to the lot step, Android back and Escape as the
modal already handles them). Confirm emits the same `[{lot_id, quantity}]`, so the API, the offline queue
and the optimistic update (`useConsumeStock`, which already applies explicit selections) do not change.
A group with exactly one pack shows its serial on the lot row, as before #111.

### What does not change

- No model, migration or API field. `default_lot_quantity` and `kind` are already in the stock payload
  (`serializers.py:323`, `:327`) and in the cached stock the picker reads offline.
- Undo already restores a serialized lot by its exact serial (`models.py:526`).
- The history already shows `SN …` per consumed lot (`HistoryEntryCard.jsx`).
- The product page's lot list (`groupLots`) is untouched.
- Uncached stock offline: `requires_lot_selection` true → the routine reports "unavailable", as it does
  today for a lot choice.

## Scope

### Included

- `has_lot_choice` with the serial rule, and its tests.
- `lotsForSelection` / `needsLotChoice` / `allocateFromGroup` with packs and bulk, and their tests.
- The two-step `LotConsumeModal`, used by `LotPickerModal` and the routine flow; i18n (`en`, `es`, `gl`, like the
  other `lot.modal.*` keys).
- Seed: a single-unit serialized product to see and test the flow.
- E2E: consume a serialized sensor from the product page and from a routine; history shows the chosen
  serial. Existing lot-picker specs stay green.
- Docs: `MEMORY.md` ("the picker asks the lot, never the box" now has the exception), `ARCHITECTURE`
  consumption section (`docs/ARCHITECTURE.md`), the README's stock bullet, the `frontend-patterns` /
  `backend-patterns` lines that state the old rule.

### Not included

- Requiring a serial when adding a lot (the add-lot form keeps the serial folded under "+ fields").
- Server-side rejection of a consumption without a selection.
- Bottles.
- Inferring "single unit" from the lots when `default_lot_quantity` is empty.

## Affected areas

| Area | Impact |
|------|--------|
| backend/ (Django/DRF) | `Stock.has_lot_choice()`; tests in `apps/routines/tests.py`; seed |
| Celery / Redis | None |
| frontend/ (React, offline queue, Service Worker) | `utils/lotsForSelection.js`, `components/LotConsumeModal.jsx` (+ CSS module), `components/LotPickerModal.jsx`, i18n; unit tests. Offline queue and SW untouched |
| database (migrations) | None |
| e2e/ (specs, a11y scenes, screenshots) | New spec for the serial step; a11y scene for the serial step |
| site/ | None |
| Docker / CI | None |

## Implementation order

1. Backend: `has_lot_choice` with the serial rule + tests; seed product.
2. Frontend utils: `lotsForSelection` packs/bulk, `needsLotChoice`, `allocateFromGroup` + tests.
3. Picker: serial step in `LotConsumeModal`, `LotPickerModal` through it, i18n + tests.
4. E2E and a11y scene; docs and `MEMORY.md`.

## Testing strategy

- **Backend unit**: `has_lot_choice` for a single-unit product with two serials of one lot (true), one
  serial (false), one serial plus an unserialized row (true), a multi-unit product with two serials of
  one lot (false), empty `default_lot_quantity` (false), a bottle (false), expired serialized rows not
  counted; both prefetched and query branches; `requires_lot_selection` on stock and routine payloads.
- **Frontend unit**: the utils above (same matrix, plus allocation order packs → bulk and the preselected
  first pack); the modal: lot step → serial step, serial step only with one group, Back, preselection,
  multi-select for a dose > 1, "No serial" option, confirm payload.
- **E2E**: product page −1 on the seeded sensor product picks a non-default serial; the history entry
  shows that serial. A routine linked to it does the same. `consumption-rules.spec.js` and
  `swipe-to-consume.spec.js` stay green.
- **Real phone** (`docs/tasks/PHONE_QA_PENDING.md`): the two-step picker at 320 px with Extra large
  text, Android back from the serial step.
- **Manual (user)**: set "units per pack" = 1 on the real sensor product and consume one.

## Refuting

- **Assumptions checked**: grouping by `(lot_number, expiry_date)` in `collectGroups` and
  `lotsForSelection` (`lotsForSelection.js`); `has_lot_choice` both branches (`models.py:228-248`);
  routine `requires_lot_selection` already false for bottles (`serializers.py:1074-1077`); bottles
  force `default_lot_quantity = 1` (`serializers.py:415-416`), hence the explicit `kind` check;
  `consumed_lots` snapshots `serial_number` (`models.py:342-351`); the today list prefetches
  `stock__lots` with `select_related("stock")` (`views.py:914-924`), so the new rule stays query-free;
  the pre-#111 two-step modal and its `packs`/`bulk` shape exist in git (`f33a2cb^`) to be adapted, not
  reinvented.
- **Alternatives rejected**: (a) one flat list of serials instead of two steps: simpler, but the user
  asked for the earlier lot → serial flow; (b) putting the serial in the group key on the frontend
  (one row per serial in the lot step): fewer changes, but loses the lot step the user wants and
  duplicates lot and expiry on every row; (c) rejecting a selection-less consumption on the server: no
  old clients, and it would add an error path to the offline queue for nothing.
- **Risks reviewed**: shared stock: the rule reads the stock, the same for owner and recipients;
  offline: everything is derived from the cached stock as today; existing data: no migration, products
  only start asking once their units-per-pack is 1.
- **What it changed**: added the explicit `kind == units` condition (bottles store 1); added the "No
  serial" option instead of hiding unserialized units of a qualifying product.

## Risks

- **Existing sensor products have an empty "units per pack"** and will not ask until it is set to 1.
  The release notes say so.
- **Seed and specs**: the seeded "Glucose monitor sensors" are relied on by `consumption-rules.spec.js`
  ("asks nothing"); the new single-unit product is a separate seed stock, "CGM sensors". Found while
  dividing the tasks: the seeded Metformin had `default_lot_quantity = 1` and serialized MET-A boxes,
  so it would have started asking the serial and broken "the picker asks the lot, never the box". Its
  units per pack become 30, which is also what a tablet box holds.
- **Modal complexity**: the two-step modal was removed once; the tests must cover every branch (one
  group, several groups, packs + bulk, dose > 1) so it does not regress again.

## Implemented

**2026-12-18**, `feat/serial-choice-for-single-unit-packs`, T258–T261. Deviations from the design above
and decisions taken while building:

- **The serial step works on a snapshot.** Both product-page callers pass the live cached stock, and
  the optimistic update of a confirmed consume removed the pack while the modal was still open, which
  crashed it (found by QA). The serial steps freeze the lots, units and choices when they open and
  never read `groups` again.
- **Seed:** Metformin's units per pack became 30 (see Risks) and the new product is "CGM sensors"
  (CGM-A: three serialized sensors plus one without a serial; CGM-B: one sensor), with no routine;
  the E2E routine case creates its own through the API.
- **Out of scope, fixed on the way:** `stock-guided-creation-other.spec.js` asked the live Open Food
  Facts, which now knows its "unknown" barcode; it stubs the lookup (#225). Found and filed: #239
  (the lot step's rows select with Enter but not Space).
- Phone check: `docs/tasks/PHONE_QA_PENDING.md`, section T260.
