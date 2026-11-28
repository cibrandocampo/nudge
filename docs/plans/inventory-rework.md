# Inventory rework: one filtered list, multiple categories, swipe to consume

## Context

The inventory is the screen users open to answer two questions: *is anything
in trouble?* and *let me take one*. On a phone (2026-11-22 review, real data,
412 and 320 px) it does neither well:

- **The status colour contradicts the row.** The dot reads only
  `stock_severity`, so a product can show a green dot beside a red «supply
  problem» or «1 expired». For medication, a false green is the worst defect.
- **Controls outweigh data.** Every row has a filled consume button and a
  chevron, about a third of its width.
- **Asymmetries.** Pinned box and category cards have different radii; product
  names do not line up with their category title; row and header chevrons do
  not line up; the depletion date has no column of its own.
- **Featured products repeat.** A pinned product renders in «Featured» and again
  in its category: 12 products become 15 rows.
- **One category per product** forces a choice that real products do not have.
- **The product page buries its lots**, about 1270 px down, below the leaflet.

The consume gesture and its Undo were already planned
(`consume-stock-rules-and-swipe.md`, phase 2, T128–T131). This plan keeps them
and moves them forward, ahead of UX roadmap phases 3 and 4.

## Decisions confirmed with user

| Topic | Decision |
|-------|----------|
| Priority | This block goes **before** UX roadmap phases 3 and 4 |
| List model | **One flat list with one active filter.** No category sections, no folding |
| Default view | Opens on **Featured**. With nothing featured, opens on **All** |
| Attention | A filter that is **always visible**, coloured, with its count, beside Featured. Its products are not mixed into Featured |
| Search | The text box **searches the whole inventory**, ignoring the active filter |
| Categories | A product can be in **several**. They stay **personal**: on a shared product each person assigns their own |
| Featured | A filter like the others, with **no 4-item limit**. A product is marked **only from its product page**: no star on the row |
| All | **Alphabetical**, each product **once**, no category labels on the row |
| Counts | Each chip counts what it shows; they need not add up to All |
| No category | A filter that appears only when some product has none |
| Deleting a category | Never deletes products; they just lose it |
| Row | No visible consume button or chevron on touch; the whole row opens the detail |
| Status dot | **One signal**: the worst of stock, expiry and supply |
| Gesture | Swipe right moves the row up to **1/3**, over a Nudge blue layer with «−1». Release: it springs back, the quantity ticks down, **Undo** toast |
| Accidental consumption | **No flick**: the row must reach the stop |
| Product page order | Header, lots, recent consumption, then medicine information folded |

Carried over from `consume-stock-rules-and-swipe.md`: the picker opens only with
a real lot choice; only the author can undo a consumption; a consumption queued
offline shows no Undo; expired lots are never consumed.

## Design proposal

### 1. Undo and one consume flow (T128, T129, unchanged)

`DELETE /api/stock-consumptions/{id}/`, `consumption_id` in the consume response,
and one frontend flow: blocked, picker, or direct with Undo. It goes first
because the gesture is not safe without it.

### 2. Multiple personal categories

**Model.** `UserStockGroup` becomes the single source of truth: one row per
`(user, stock, group)`, `group` required, deleted with the group
(`CASCADE`). Owners and recipients are stored the same way, which removes the
owner/recipient split and the `my_group ?? group` fallback.

**Data migration** (reversible, idempotent):

1. Each `Stock.group` becomes a row for the stock's owner.
2. Each existing override with a group stays; overrides with `group = null` go.
3. A recipient with no override gets **nothing**: the owner's category is not
   theirs, and today it already renders as uncategorised for them.

**API.**

- Stock responses add `my_groups: [id, …]`, per viewer, prefetched (no N+1;
  `QueryBudgetTests` updated and constancy proven by adding rows).
- `PUT /api/stock/{id}/my-groups/ {"groups": [id, …]}` replaces the viewer's set.
  Only the viewer's own groups are valid. Any user with access may call it.
- Stock create accepts `my_groups`.
- `POST /api/stock/{id}/pin/` loses its cap; `STOCK_MAX_PINNED_ITEMS` goes.

**Compatibility for one release.** An installed PWA can run an old bundle and
hold queued writes. So `group`, `group_name`, `my_group`, `my_group_name` and
`PATCH my-group` keep working, derived from and writing to the new rows (legacy
write = replace the set with that one group). The `Stock.group` column and those
fields are removed in a **follow-up release**, outside this series.

**Frontend.** The product form's single select becomes a multi-select of toggle
chips. The product page shows all the viewer's categories. `stockGroup.js` is
replaced by a `my_groups` reader.

### 3. New list, row and status

**Filters**, one active, in this order: Featured, Attention, All, categories in
the user's order, No category. A chip with nothing to show is hidden, except
All and Attention (at 0 it stays, in a neutral tone). If the active chip disappears (last featured product removed), the view
falls back to All.

**Search** ignores the active filter while there is text; clearing it returns to
that filter. Chips stay visible and keep the active state.

**List.** One card, alphabetical in every filter. Removed: section cards, sticky
group headers, the folding state and its `inventoryPrefs` storage (stale key
cleared). Scroll restoration stays, and the active filter is restored when
coming back from a product within the session. A fresh open starts on Featured.

**Row.**

```
● Hidroferol drops                 55 ud.
  1,2 al mes · caduca pronto   hasta 9 feb 2031
```

- Line 1: dot, name, shared icon, quantity. Line 2: rate and reasons on the
  left, depletion date in a right column. Stable height where line 2 exists.
- Name, row edge and card share one left and right inset.
- The whole row is the link to the detail, keyboard included. The E2E contract
  `row-open-detail` is kept on that link.
- At 320 px with Extra large text the row must stay readable with no overlap.

**One status.** A single function derives the row's severity from the same
inputs as `stockRowReasons`, so **the dot and the reasons cannot disagree**.
`needsAttention` and the Attention count use it too. This deliberately overturns
T165's «expiry is not part of the stock-level signal» for the list and the
product header. Lot rows keep their per-lot tint.

### 4. Swipe to consume (T130, T131, revised)

`useSwipeAction` gains two options, leaving routines unchanged: a **maximum
travel** (1/3 of the width, with rubber-band resistance past it) and **flick
off**. The action arms at the stop, with a short vibration where supported.

On release the row springs back and the quantity animates. With several lots it
springs back and opens the picker. With nothing consumable it resists in red and
sends nothing.

Accessibility: the layer keeps a real «Consume 1 unit» button for keyboard and
screen readers, visible at rest with a mouse. The product page keeps
«Consume 1». A first-use hint teaches the gesture.

### 5. Product page

Order: header, lots (with add lot), recent consumption, medicine information
folded. **Active supply problems and safety alerts stay visible in the header
while the section is folded**: folding must never hide a warning. Section titles
and card edges follow one style.

## Scope

### What is included

- T128–T131 (T130 and T131 revised by this plan).
- Multi-category model, migration, API and form.
- New inventory list, filters, row and unified status.
- Product page reorder.
- Unit, backend, a11y and E2E updates, including `e2e/screenshots.js`.

### What is NOT included

- Removing `Stock.group` and the legacy API fields (next release).
- Filtering by several categories at once.
- Manual ordering of Featured.
- Desktop two-column layout (roadmap phase 6).
- Changes to routine cards or their gesture.

## Affected layers

| Layer | Impact |
|-------|--------|
| Backend (Django/DRF) | `UserStockGroup`, serializers, stock views, pin endpoint, consumption undo, seed |
| Frontend (React/Vite) | Inventory page, row, search bar, product form and page, swipe hook, mutations, offline queue, i18n |
| Celery/Redis | None |
| Infrastructure (Docker) | None |
| Database (PostgreSQL) | Schema and data migration on `UserStockGroup` |

## Implementation order

1. T128: backend undo.
2. T129: one consume flow with Undo.
3. Backend: multi-category model, migration, API, no pin cap, seed.
4. Frontend: multi-category form and product page.
5. Frontend: unified status (dot, reasons, Attention).
6. Frontend: new list, filters, search and row.
7. T130 revised: capped swipe on the new row.
8. Product page reorder.
9. T131 revised: E2E, a11y, 320 px sweep of these screens, screenshots, phone QA.

## Critical files

| File | Changes |
|------|---------|
| `backend/apps/routines/models.py` | `UserStockGroup`, undo helper |
| `backend/apps/routines/migrations/` | Schema and data migration |
| `backend/apps/routines/serializers.py`, `views.py` | `my_groups`, `my-groups`, legacy mapping, pin cap, undo |
| `frontend/src/pages/InventoryPage.jsx` | Flat list, default filter, search rule |
| `frontend/src/components/StockRow.jsx` | New row and gesture |
| `frontend/src/components/InventorySearchBar.jsx`, `utils/stockSearch.js` | New chips and predicates |
| `frontend/src/utils/stockAlerts.js`, `stockSeverity.js` | One status |
| `frontend/src/hooks/useSwipeAction.js` | Maximum travel, flick off |
| `frontend/src/pages/StockFormPage.jsx`, `StockDetailPage.jsx` | Multi-category, new order |
| `frontend/src/utils/stockGroup.js`, `inventoryPrefs.js` | Replaced / reduced |
| `e2e/tests/inventory-*.spec.js`, `stock-groups`, `stock-share-grouped-bug`, `a11y/scenes.js`, `helpers/` | New list contracts |

## Risks and considerations

- **Hidden urgency.** The default view hides non-featured products; the Attention
  chip is what protects them, so it must never scroll out of the first screen.
- **Android back gesture.** A right swipe from the screen edge is the system's
  «back». Must be tested on the real phone; rows may need an inert edge zone.
- **Migration on real data.** Test it on a copy of the seed, forwards and
  backwards, with shared products and null overrides.
- **Offline.** Category changes and consumptions queued by an older bundle must
  still replay; hence the one-release compatibility.
- **E2E blast radius.** Many specs rely on sections, the −1 button and
  `SEED.maxPinnedItems`. Each step updates its own specs.
- **Phase 2 closure.** T158 (320 px sweep) would be partly redone here. Its
  inventory and product screens are covered by step 9; T157/T158 close the rest.

## Open design decisions

None.
