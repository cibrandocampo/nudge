> **Superseded (2026-11-11)** by [consume-stock-rules-and-swipe.md](consume-stock-rules-and-swipe.md) — tasks T124–T131. Kept for history; do not plan from this file.

# Swipe to consume stock — DRAFT (not planned yet)

> **Status:** idea captured on 2026-11-10, **after** the regulatory series
> (T109–T120) **and after** `consumption-lot-rules.md`, which fixes which units
> a consumption takes (no box question, never expired lots). Not a plan yet: run `/dev-1-plan` on it when the regulatory
> series is done. The decisions below are already confirmed by the user; the
> rest still needs the full planning pass.

## Idea

In the inventory list, swiping a stock row to the right **consumes one unit**,
with the same gesture and visual language as swipe-to-complete routines
(`docs/plans/swipe-to-complete-routines.md`, T099–T103). The routine pieces
reused as they are:

- the generic `useSwipeAction` hook (`frontend/src/hooks/useSwipeAction.js`):
  axis lock, threshold, flick, click suppression, reduced motion;
- the blocked state for "no stock" (red hatched layer, resistance);
- the resting offset with a real button on mouse devices;
- keyboard and screen-reader access.

Differences from routines:

- the row does **not** leave the list. It springs back and the quantity
  flashes (`stockQtyFlash` already exists);
- the layer shows the consume icon (box + arrow) and "−1", not a check.

## Decisions confirmed with the user

| Topic | Decision |
|-------|----------|
| The row's −1 button | **Replaced by the gesture**, like the routine card's done button. The layer's button keeps the accessible name "Consume 1 unit" that E2E uses. The product page keeps its own consume button |
| Nothing to choose | **Consume directly** on release, with an Undo toast — no picker. The picker opens only when there is a real lot choice (same rule as routines' `requires_lot_selection` and `LotConsumeModal`'s skip rule) |
| Expired lots | **Nothing may ever consume an expired lot** — not the gesture, not the picker, not FEFO from a routine, not the API. A stock whose only units are expired is "out of stock" for consumption purposes |
| When | After the regulatory series |

## Findings that the plan must address

1. **No undo exists for a stock consumption.** `StockConsumptionViewSet`
   (`backend/apps/routines/views.py`) only lists and edits notes. Undo is the
   routine gesture's safety net, so this needs a
   `DELETE /api/stock-consumptions/{id}/` that restores the lots. The routine
   entry undo (`RoutineEntryViewSet.destroy`) already does exactly that from
   `consumed_lots`, re-creating lots that `delete_empty_lot` removed.
   `StockConsumption` stores the same `consumed_lots`, so extract that restore
   logic on its second use. Offline: the consume is queued and the toast
   carries no Undo, as with routines.
2. **FEFO consumes expired lots first today** — now owned by
   `consumption-lot-rules.md`, planned before this one. `Stock.consume_lots`
   (`backend/apps/routines/models.py`) orders by `expiry_date` with only a
   `quantity > 0` filter, so the earliest-expiring lot is taken even if it
   expired. Meanwhile the UI shows `quantity_available`, which excludes
   expired units. Consequence today: a routine linked to a stock with an
   expired lot logs a consumption of an expired unit. Under the confirmed rule
   this is a **defect in existing behaviour**, not only a constraint of the
   new gesture. Decide in planning whether it is fixed first, on its own
   (`/fix`), or inside this plan. Points to settle:
   - `InsufficientStock` when only expired units remain;
   - what an explicit selection of an expired lot answers (a coded 4xx);
   - the impact on `quantity_available` vs `quantity` in routines and in the
     depletion estimate;
   - existing tests and seed data with expired lots (Hidroferol has one).

## Overlap with the regulatory series

Low. The regulatory series touches `StockDetailPage`, `StockFormPage`,
`stockScanReconcile` and `stockAlerts`, but not `StockRow` or
`InventoryPage`'s row interaction. Plan this after T120 to avoid rebasing the
same files.
