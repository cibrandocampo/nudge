# Consuming stock: the right units, and a swipe to do it

Supersedes the two drafts `consumption-lot-rules.md` and
`swipe-to-consume-stock.md` (captured 2026-11-10), whose confirmed decisions
are carried over below.

## Context

Consuming stock — a routine confirmation, the −1 of an inventory row, the
"Consume 1 unit" button of a product page — has two defects in *which units*
it takes, and one gap in *how* it is done.

**1. The app asks which box, and the user cannot know.**
`scan-lot-from-datamatrix.md` stored each serialized pack (GS1 AI 21) as its
own `StockLot` and added a second step to the lot picker, "pick the pack"
(`needsPackChoice(group) = group.packs.length > 1` in
`frontend/src/utils/lotsForSelection.js`, used by `LotConsumeModal`). Real
packs break the assumption behind it: a FIASP box has **one serial and 5
cartridges**, and a loose cartridge shows its lot and expiry, never its box's
serial. With two boxes of the same lot, every consumption asks a question the
user cannot answer from the unit in their hand.

**2. Expired units are consumed first.** `Stock.consume_lots`
(`backend/apps/routines/models.py`) runs FEFO with only a `quantity > 0`
filter, ordered by `expiry_date`, so the earliest lot is taken **even when it
has expired** — and an explicit selection of an expired lot is accepted. The
UI meanwhile counts `quantity_available`, which excludes expired units, and
blocks a routine whose stock is *only* expired (T165). The case it misses is a
**mixed** stock: one expired lot plus valid ones. The UI says "5 available",
the routine is confirmed, and the backend logs the expired unit. The picker
(`lotsForSelection`) also lists expired lots.

**3. Consuming one unit takes a dialog every time.** The inventory −1 always
opens `LotPickerModal`, "so a tap on a card is never a silent mutation" —
there is no undo for a stock consumption. Routines solved the same problem
with a swipe plus an Undo toast (`swipe-to-complete-routines.md`, T099–T103).

## Decisions confirmed with user

| Topic | Decision |
|-------|----------|
| Plan shape | **One plan, two phases.** Phase 1: consumption rules. Phase 2: swipe to consume. Phase 1 can ship alone |
| What is asked | **The lot, never the box.** The lot is printed on the unit; the box serial is not |
| Which box inside a lot | Automatic: **the opened box first** (fewest units left), then the oldest (`created_at`) |
| Product page lot list | **Unchanged**: still one row per box with its serial, for traceability and to delete a specific box |
| Expired lots | **Nothing may ever consume an expired lot**: not the picker, not routine FEFO, not the API, not the swipe. A stock whose only units are expired cannot be consumed |
| When the picker opens | **Only when there is a real choice**: more than one lot group that can still be consumed. Otherwise the consumption happens directly |
| Inventory row | Swiping a row right **consumes one unit**, with the routine card's gesture and visual language. The row's −1 button is **replaced by the gesture**; the layer's button keeps the accessible name "Consume 1 unit" (E2E contract). The row does not leave the list: it springs back and the quantity flashes |
| Nothing to choose | **Consume directly** on release, with an **Undo** toast |
| Product page button | Keeps its own "Consume 1 unit" button, with **the same rule as the swipe**: direct + Undo when there is nothing to choose, picker otherwise |
| Who can undo a stock consumption | **Only whoever made it** (`consumed_by`) |
| Offline | A consumption queued offline shows **no Undo** (as routines) |

## Design proposal

### Phase 1 — Which units a consumption takes

#### One consumption order, everywhere

Today the backend FEFO breaks ties on `created_at` and the frontend groups
with its own comparator. A routine logged without a selection and a −1 from
the picker could open different boxes of the same lot. One rule, implemented
twice (server and offline client) and tested against the same cases:

1. **Excluded**: lots with `quantity == 0`, and lots with `expiry_date <=
   today` (the same "expired" as `quantity_available` and the expiry alerts).
2. `expiry_date` ascending, no expiry last.
3. `lot_number` ascending (only separates different lots that share an expiry).
4. **`quantity` ascending** — the opened box (fewer units left) before a full one.
5. `created_at` ascending.

Backend: one queryset method on `Stock` (e.g. `consumable_lots()`) used by the
FEFO branch of `consume_lots` and by everything that needs "what can be
consumed". Frontend: `lotsForSelection(stock, today)` drops expired lots and
orders groups by 2–3 and the rows inside a group by 4–5; `today` is the same
UTC-midnight instant every list on screen already uses.

The server is authoritative: if the client's `today` and the server's disagree
about a lot expiring exactly today, the server refuses with `lot_expired` (below)
and the UI says so.

#### The box step disappears

`LotConsumeModal` keeps a single step — choose the lot (or how many units from
each lot, when a routine needs several) — and allocates **within** a lot in
consumption order. Removed: `needsPackChoice`, `soloPack`, the pack step UI
(`pack-row`, `pack-confirm`), the `chosenPackLotIds` argument of
`allocateFromGroup`, and their i18n keys. A group no longer splits into
`packs`/`bulk` for consumption purposes; `groupLots` keeps serving the product
page's lot list unchanged.

#### When to ask

One predicate, `needsLotChoice(groups)` → more than one consumable group:

- **Routines.** The backend's `requires_lot_selection` is redefined to the same
  rule (today it is "any lot with a number"), so the card knows without the
  picker. Confirming a routine with a single consumable group logs directly and
  the server runs FEFO in consumption order. Several groups → the picker, as
  today.
- **Inventory / product page.** The same predicate decides between consuming
  directly and opening the picker (phase 2).

#### Refusals

- **FEFO cannot cover the quantity** with non-expired units →
  `InsufficientStock`, whose `available` is now the consumable count (it already
  equals `quantity_available` in what the user sees). A stock with only expired
  units answers it with `available: 0`.
- **An explicit selection names an expired lot** → new `LotExpired` domain error
  → **422 `{"code": "lot_expired", "lot_ids": [...]}`**, mapped in
  `apps/core/exception_handler.py` like `lot_unavailable` (PR #100). The
  frontend maps the code to a message in `utils/errors.js`, and the offline
  queue's replay (`offline/sync.js`) shows it on the failed entry, as it does
  for `insufficient_stock` and `lot_unavailable`.

#### What does not change

- Routine-entry undo restores `consumed_lots` by snapshot (serial → that box;
  no serial → the unserialized row of that lot and expiry). Unaffected.
- `quantity_available`, depletion estimates and the routine card's blocked state
  already exclude expired units; they now agree with what the backend does.
- Expired units stay in the stock until the user deletes them, as today.

### Phase 2 — Swipe to consume

#### Undo for a stock consumption (backend)

- `DELETE /api/stock-consumptions/{id}/`: only the consumption's `consumed_by`
  (`403` otherwise; `404` when the stock is not visible). Atomic: restores the
  units from `consumed_lots` and deletes the row; bumps the stock's
  `updated_at` like a consume does.
- The restore logic of `RoutineEntryViewSet.destroy` (match by serial, else the
  unserialized row of that lot and expiry, re-create a lot that
  `delete_empty_lot` removed) moves to one shared function on its second use.
- `POST /api/stock/{id}/consume/` keeps returning the stock and **adds
  `consumption_id`** to the body (additive), so the client can offer Undo.

#### One consume flow (frontend)

A single hook/flow used by the inventory row and the product page button:

1. Nothing consumable (`quantity_available == 0`) → refused (blocked gesture /
   disabled button), no request.
2. `needsLotChoice` → open `LotPickerModal` (one step, phase 1).
3. Otherwise → consume 1 unit directly (no `lot_selections`: server FEFO).
4. Online success → toast "Consumed 1 · {name}" with **Undo**
   (`useUndoConsumeStock`, queueable `DELETE`). Queued offline → toast without
   Undo. A refusal → the coded message.

The picker path ends in the same toast with Undo.

#### The gesture (inventory row)

`StockRow` adopts `useSwipeAction` (`frontend/src/hooks/useSwipeAction.js`):
axis lock, threshold, flick, click suppression, reduced motion — and the
routine card's pieces: the blocked state (red hatched layer, resistance) when
nothing is consumable, the resting offset with a real button on mouse devices,
keyboard and screen-reader access. Differences from routines:

- the row **stays**: it springs back and the quantity flashes
  (`stockQtyFlash` exists);
- the layer shows the consume icon (box + arrow) and "−1", not a check;
- the row's −1 button goes; the layer's button is named "Consume 1 unit".

Owners and guests can consume (the endpoint is not owner-only), so both can
swipe. A pinned product renders twice; both rows swipe.

## Scope

### What is included

- Phase 1: consumption order (server + client), expired lots excluded
  everywhere, `LotExpired` / `lot_expired`, `InsufficientStock` on consumable
  units, `requires_lot_selection` = real choice, routine confirmation without
  picker when there is no choice, picker reduced to the lot step, dead pack-step
  code removed, i18n, unit + E2E tests, seed adjustments.
- Phase 2: `DELETE /api/stock-consumptions/{id}/` + shared restore,
  `consumption_id` in the consume response, the shared consume flow with Undo,
  the product page button on it, the swipe on `StockRow`, i18n, unit + E2E
  tests, screenshots.

### What is NOT included

- Discarding expired units as a recorded "waste" consumption. Expired lots are
  still removed by deleting them, as today.
- Any change to the product page's lot list (one row per box, serials).
- Swipe anywhere else (product page, history).
- Consuming more than one unit per gesture.
- Undo of a consumption made by someone else.

## Affected layers

| Layer | Impact |
|-------|--------|
| Backend (Django/DRF) | `Stock.consume_lots` + `consumable_lots()`, `LotExpired`, exception handler, `requires_lot_selection` (stock and routine serializers), `StockConsumptionViewSet.destroy`, shared restore helper, `consumption_id` in the consume response |
| Frontend (React/Vite) | `lotsForSelection`, `LotConsumeModal`, `LotPickerModal`, `DashboardPage` / `RoutineDetailPage` confirmation, `utils/errors.js`, `offline/sync.js`, new consume flow + undo hook, `StockRow` swipe, `InventoryPage`, `StockDetailPage`, i18n ×3 |
| Celery/Redis | None |
| Infrastructure (Docker) | None |
| Database (PostgreSQL) | None (no model change) |
| E2E | Specs that walk the pack step or consume, `helpers/stocks.js`, stock-row contracts, `e2e/screenshots.js` |

## Implementation order

Phase 1
1. Backend: consumption order and expired exclusion in `consume_lots`;
   `LotExpired` + handler; `InsufficientStock` numbers; `requires_lot_selection`
   redefined; tests (one per rule, a mixed stock that must skip its expired lot).
2. Frontend: `lotsForSelection(stock, today)`, `needsLotChoice`, single-step
   `LotConsumeModal`, routine confirmation without picker, `lot_expired`
   message and replay; dead code and i18n removed; tests.
3. E2E for phase 1 and the full suite ×3; seed adjusted to show a mixed stock
   and several boxes of one lot.

Phase 2
4. Backend: shared restore, `DELETE /api/stock-consumptions/{id}/`,
   `consumption_id`; tests.
5. Frontend: consume flow + `useUndoConsumeStock` + toast; product page button
   on it; tests.
6. Frontend: swipe on `StockRow`, `InventoryPage` wiring; tests.
7. E2E for phase 2, full suite ×3, screenshots.

## Critical files

| File | Changes |
|------|---------|
| `backend/apps/routines/models.py` | `consumable_lots()`; `consume_lots` FEFO in consumption order, expired refused in both branches |
| `backend/apps/routines/exceptions.py` | `LotExpired` |
| `backend/apps/core/exception_handler.py` | `lot_expired` → 422 |
| `backend/apps/routines/serializers.py` | `requires_lot_selection` (stock and routine) = more than one consumable group |
| `backend/apps/routines/views.py` | `StockConsumptionViewSet` gains `destroy`; `RoutineEntryViewSet.destroy` uses the shared restore; `consume` returns `consumption_id` |
| `frontend/src/utils/lotsForSelection.js` | `today` argument, expired excluded, consumption order, `needsLotChoice`; `needsPackChoice` and pack allocation removed |
| `frontend/src/components/LotConsumeModal.jsx` | Lot step only |
| `frontend/src/components/LotPickerModal.jsx` | Used only when there is a choice |
| `frontend/src/pages/DashboardPage.jsx`, `RoutineDetailPage.jsx` | Picker only with a real choice |
| `frontend/src/utils/errors.js`, `frontend/src/offline/sync.js` | `lot_expired` |
| `frontend/src/hooks/mutations/useUndoConsumeStock.js` | New |
| `frontend/src/components/StockRow.jsx` (+ CSS) | Swipe layer, blocked state, resting offset; −1 button removed |
| `frontend/src/pages/InventoryPage.jsx`, `StockDetailPage.jsx` | Shared consume flow + Undo toast |
| `frontend/src/i18n/{en,es,gl}.json` | Pack-step keys removed; `lot_expired`, consumed toast, layer labels added |
| `backend/apps/core/management/commands/seed.py` | A mixed stock (expired + valid lots); several boxes of one lot |
| `e2e/tests/*`, `e2e/screenshots.js` | Pack step gone, swipe, Undo |

## Risks and considerations

- **E2E contracts on the stock row** (MEMORY: the four invisible contracts —
  "Open details", "Consume 1 unit", testids, pinned rows rendered twice). The
  gesture must keep "Consume 1 unit" as an accessible button, and touch
  screenshot contexts reach row buttons by `focus()` + Enter, as for routine
  cards.
- **Vertical scroll and horizontal chips.** The inventory scrolls vertically and
  its filter chips scroll horizontally; the axis lock of `useSwipeAction` must
  keep both working. Check on a real phone.
- **Server/client "today".** A lot expiring today may be offered by the client
  and refused by the server; covered by `lot_expired` and its message.
- **Removing the box step changes many tests** (`LotConsumeModal`,
  `LotPickerModal`, `lotsForSelection`, `StockDetailPage`, specs). Coverage
  gates (frontend branches 93) must hold after the removals.
- **`requires_lot_selection` changes meaning.** Every reader (routine cards,
  routine detail) is in the frontend of this repo; no external client.
- **Undo window and offline.** An Undo pressed after the connection drops is
  queued (queueable DELETE), like the routine undo; a consumption still queued
  has no server id, hence no Undo.
- **Seed changes move E2E counts** (the inventory banner, "Attention"); run the
  full suite ×3 after each phase.

## Open design decisions

None.
