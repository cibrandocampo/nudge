> **Superseded (2026-11-11)** by [consume-stock-rules-and-swipe.md](consume-stock-rules-and-swipe.md) — tasks T124–T131. Kept for history; do not plan from this file.

# Consumption lot rules — DRAFT (not planned yet)

> **Status:** captured on 2026-11-10, to be planned with `/dev-1-plan`
> **after the regulatory series** (T109–T120) and **before** swipe-to-consume
> (`swipe-to-consume-stock.md`), which builds on these rules. Decisions below
> are confirmed by the user.

## Problem

Two rules about *which units* a consumption takes are wrong today.

### 1. The app asks which box, and the user cannot know

`scan-lot-from-datamatrix.md` stored each serialized pack (GS1 AI 21) as its
own `StockLot` and gave the lot picker a second step, "pick the pack"
(`needsPackChoice(group) = group.packs.length > 1` in
`frontend/src/utils/lotsForSelection.js`, used by `LotConsumeModal`). It
assumed a box is chosen and that unit consumed.

Real packs break that assumption. A FIASP box has **one serial and 5
cartridges**. A loose cartridge shows lot and expiry, never its box's serial.
With two boxes of the same lot, every −1 and every routine confirmation asks a
question the user cannot answer by looking at the unit in their hand.

### 2. Expired lots are consumed first

`Stock.consume_lots` (`backend/apps/routines/models.py`) runs FEFO with only a
`quantity > 0` filter, so the earliest-expiring lot is taken **even if it has
expired**. The UI meanwhile shows `quantity_available`, which excludes expired
units. A routine linked to a stock with an expired lot logs a consumption of an
expired unit today; the seed's Hidroferol has one.

## Decisions confirmed with the user

| Topic | Decision |
|-------|----------|
| What is asked | **The lot, never the box.** The lot is printed on the unit, so that question makes sense when several lots remain; the box serial is not |
| Which box inside the lot | Chosen automatically: **the opened box first** (fewest units left), ties broken by the oldest (`created_at`). Nobody opens a new box before finishing the open one |
| Product page | **Unchanged.** It keeps listing each box with its serial, for traceability and to delete a specific box |
| Expired lots | **Nothing may ever consume an expired lot**: not the picker, not routine FEFO, not the API, not the future swipe. A stock whose only units are expired cannot be consumed |
| Plan | A plan of its own, done after the regulatory series |

## Points the plan must settle

- **One ordering, both paths.** Today the backend FEFO breaks ties on
  `created_at` and the frontend has its own grouping. The rule must be the
  same everywhere:
  1. lots with `expiry_date` ≤ today are excluded;
  2. `expiry_date` ascending, nulls last;
  3. within the same lot and expiry, fewest units left first;
  4. then `created_at`.

  Otherwise a routine logged without a selection and a −1 from the picker
  would open different boxes of the same lot.
- **Lot step.** After this change the pack step disappears; the lot step stays
  only when more than one *non-expired* lot group remains. Check what the
  routine confirmation, `LotPickerModal` and `LotConsumeModal`'s skip rules
  become, and remove what becomes dead code (`needsPackChoice`, pack step UI,
  `soloPack`).
- **API errors.**
  - `InsufficientStock` when only expired units remain: are its numbers
    `available` or `quantity_available`?
  - An explicit `lot_selections` entry naming an expired lot needs a coded 4xx,
    and the UI must say why (like `lot_unavailable` in PR #100).
- **Expired units in numbers.** Effects on the routine's
  `stock_quantity_available`, depletion estimates and the "blocked by stock"
  state of a routine card.
- **Undo.** The routine-entry undo restores `consumed_lots` by lot; check it
  still lands on the right box.
- **Tests and data.** Existing unit/E2E tests that walk the pack step or rely on
  expired units being consumed; the seed (Hidroferol has an expired lot);
  `e2e/screenshots.js`.
