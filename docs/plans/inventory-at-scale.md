# Inventory at scale

## Context

The inventory screen is comfortable with 5 products and becomes hard to
navigate at ~20. The cause is not the number of products but the vertical
budget each one spends, combined with the total absence of any way to jump,
search or filter.

Measured on the current code, at a 390 × 660 px mobile viewport:

- A `StockCard` is **105 px** (one lot) to **160 px** (three lots) — the
  height is variable and unpredictable because it renders one row per lot
  group (`StockCard.jsx:118`).
- 20 products ≈ **2 600 px** ≈ **3,8 screens** of scrolling.
- The alerts block on top adds 240 px with 3 products and 600–900 px with
  20, because it lists every affected product and the expiry alerts emit one
  badge **per lot** (`InventoryPage.jsx:165`, `:200`).

Six concrete problems, ordered by cost:

1. **The alerts block grows with the problem and duplicates the list.** Every
   product it names also appears below, already marked with a coloured dot
   and border. The user pays a full screen of scroll to read what the list
   already says.
2. **The card is a detail view rendered N times.** Name, quantity, expired
   count, shared badge, consume button, chevron, one row per lot, consumption
   rate and depletion date — roughly 7 data points per product, ~140 on
   screen at 20 products.
3. **No way to find anything except by reading.** No search, no filter, no
   sort. Server order is alphabetical (`views.py:76`) but invisible: no
   sticky headers, no index.
4. **Groups exist but never pay off.** Collapse state is component state
   (`InventoryPage.jsx:53`, `useState({})`), so opening a product and coming
   back expands everything again. Collapsing is never worth doing, so the
   feature that would already solve half the problem is dead.
5. **Returning from a detail lands at the top of the list.** The back link is
   a push, not a back (`StockDetailPage.jsx:228`). With 4 screens of scroll,
   inspecting the 15th product means walking the list again.
6. **Ungrouped products look like they belong to the last group.** They
   render after every section with no header of their own
   (`InventoryPage.jsx:232`). Since the group is per-user
   (`my_group ?? group`), shared products land there routinely.

The guiding principle for the redesign: **the list is a finder, the detail
page is the inspector.** Today the list tries to be both.

## Decisions confirmed with user

| Topic | Decision |
|-------|----------|
| Search fields | Name, group and `lot_number`. **Not** `gtin` — 14 digits that would only ever match by pasting |
| Search implementation | Client-side over the React Query cache. Case- and accent-insensitive (`normalize('NFD')`) |
| Filter chips | Single-select, with counts: `Todo` · `⚠ Atención` · one per group · `Sin grupo` |
| Behaviour under an active filter | Groups flatten into one list; the Destacados section and the alert banner hide |
| Alerts | **One** banner, collapsed by default, state **not** persisted. Replaces the four `StockAlertCard` blocks |
| Alert grouping | **By product, not by lot.** Each row links to `/inventory/:id` |
| Alert row content | A product with two problems is one row with two labels (`sin stock · 1 lote caducado`) |
| Alert ordering | Severity first (danger before warning), then alphabetical |
| Row density | **Single density — the compact row.** The detailed card is removed; per-lot breakdown lives only in the detail page |
| Compact row, line 1 | Severity dot · name · shared badge (if any) · quantity · −1 button. Whole row navigates to the detail |
| Compact row, line 2 | Conditional on `totalRate > 0`, mirroring `StockCard.jsx:124`: `≈ 1,2/mes · ⚠ 1 caducada · hasta 27 oct` |
| Line 2 warning | One only, priority `reached > soon`, derived from `expiry_severity` (the dot already carries `stock_severity`) |
| Destacados | Pin control in the product detail page. Maximum 4. Hidden entirely when nothing is pinned |
| Destacados source | **Pinned only.** No automatic "most used" section — see *Design proposal* for why the data does not exist |
| Destacados ordering | Alphabetical (stable at 4 items), with `display_order` on the model so reordering later needs no migration |
| Destacados duplication | Pinned products **also** appear in their groups below, to preserve the "Diabetes (5)" count |
| Pin storage | **Per user** — new `UserStockPin` model following the existing `UserStockGroup` pattern |
| Groups | Persist collapse state, sticky headers, real header for "Sin grupo", aggregated severity dot on the header |
| Out of scope | Scan-to-consume (many products have no barcode), virtualisation, pagination, sort control |

## Design proposal

### Why there is no automatic "Destacados"

The user's rule was: use a computed "most used" signal if one already exists,
otherwise ship pinned-only. It does not exist.

`StockSerializer` exposes 28 fields and none is a usage counter. The only
consumption-adjacent field, `daily_consumption_own` / `daily_consumption_shared`,
cannot stand in for it:

- It is derived primarily from routine configuration:
  `daily_rate = (24.0 / routine.interval_hours) * routine.stock_usage`
  (`serializers.py:353`). That is the rate the schedule **declares**, not
  observed behaviour — a routine configured and never completed contributes
  its full rate.
- The real-usage component only contributes behind a trigger:
  `last_month_units >= 1 and prev_month_units >= 1` (`serializers.py:373`).
  A product used ten times last month and none the month before contributes
  zero.
- It measures units/day, not interactions/day.

Ranking by it would rank the user's *configuration*, not their usage. A real
frequency signal would additionally have to union two tables, because
`StockConsumption` is explicitly *"consumption outside routines"*
(`models.py:290`) while routine-driven consumption lives in `RoutineEntry`.
That is backend work of its own, so per the decision rule: pinned only.

### Page composition

Top to bottom, `InventoryPage` becomes:

```
Title + actions (groups, new)          unchanged
Search bar                             sticky
Filter chips                           sticky, horizontally scrollable
Alert banner                           one line, collapsed, hidden when filtering
Destacados                             ≤ 4 rows, hidden when empty or filtering
Group sections                          sticky headers, persisted collapse
"Sin grupo" section                     real header with count
```

With a search term or a chip other than `Todo` active, everything between the
chips and the list hides and the group sections flatten into a single result
list. Filtering and grouping at the same time is noise.

### The alert banner

Collapsed it is one row: `⚠ 7 productos requieren atención ›`. Expanded it
shows one row per affected product, each linking to that product's detail
page.

Grouping by product rather than by lot is what makes the linking coherent —
today "Hidroferol gotas" can emit three badges, and three rows navigating to
the same page would be wrong. A new `utils/stockAlerts.js` collapses the four
current buckets into one list keyed by product:

```
{ stock, labels: ['sin stock', '1 lote caducado'], severity: 'danger' }
```

`severity` drives ordering and the dot; `labels` is built from
`stock_severity`, `expiry_severity` and the lot partition that
`lotsByExpirySeverity` already computes today.

Collapse state is deliberately **not** persisted: it is a peek, not a mode.
Remembering it open would reproduce the problem being fixed.

### The compact row

Replaces `StockCard` entirely. Line 2 is conditional on the same guard the
current card already uses for its consumption row (`totalRate > 0`), so
products with no routine and no recent consumption stay at one line. Real
average lands near 55 px rather than a flat 64.

Layout of line 2 keeps the current card's split — rate left, depletion date
right-aligned — because right-aligned dates form a scannable column down the
list, which is exactly what "which one runs out first" needs. The `≈` glyph
from `depletion_is_estimated` is preserved so the date does not read as fact.

The shared badge must survive: it distinguishes owner from recipient
(`StockCard.jsx:68-82`) and several e2e specs assert on it. It becomes a
small muted `users` icon after the name.

### Search and filtering

A new `utils/stockSearch.js` owns normalisation and matching so the page
holds no matching logic:

```
normalise(s)            → lowercase, NFD, strip diacritics
matchesStock(stock, q)  → name | effective group name | any lot_number
```

Everything runs against the already-cached list. `useStockList` fetches the
whole collection with no pagination (`useStock.js:15`), and the cache is
persisted, so search works offline with no round trip and no backend change.

Chip counts derive from the same source: `Atención` counts products where
`stock_severity` is `critical`/`low` or `expiry_severity` is
`reached`/`soon` — the same predicate the alert banner uses.

### `UserStockPin`

Follows `UserStockGroup` exactly, including the unshare cleanup rule.

```
UserStockPin
  user          (FK → User, CASCADE)
  stock         (FK → Stock, CASCADE)
  display_order (PositiveIntegerField, default 0)

  UNIQUE (user, stock)
```

- `StockSerializer` gains a read-only `is_pinned`, resolved from a targeted
  `Prefetch` filtered to `request.user` — same shape as the existing
  `group_overrides` prefetch (`views.py:70-74`), so no N+1.
- Pin and unpin are a dedicated action on the stock endpoint rather than a
  `PATCH` on `Stock`, because `IsOwner` gates stock updates
  (`views.py:80`) and a recipient must be able to pin a shared product.
- When a user is removed from `shared_with`, their pin is deleted, mirroring
  the `UserStockGroup` cleanup.
- The cap of 4 is enforced in the UI (the pin control disables at 4 with an
  explanatory message). The model does not enforce it — a hard constraint
  would make the limit a migration to change.

### Scroll restoration

The originally proposed `navigate(-1)` is **not** a safe fix. There are three
entry points to the stock detail:

- the inventory list (`StockCard.jsx:32`),
- the routine detail (`RoutineDetailPage.jsx:190`),
- and `StockFormPage.jsx:175` / `:230` after saving.

From the form, a back would return to the edit form the user just submitted.
From the routine detail, back is correct but the "Volver al inventario" label
would be wrong.

Instead: keep `<Link to="/inventory">` and restore the list's scroll position.
`InventoryPage` saves `window.scrollY` on unmount and restores it on mount.
This is correct for every entry point and for the new alert-banner links too.

## Scope

### What is included

- One collapsible alert banner grouped by product, replacing four alert cards.
- Compact single-density stock row with a conditional second line.
- Client-side search bar and single-select filter chips with counts.
- Destacados section driven by a per-user pin, capped at 4.
- Group usability: persisted collapse, sticky headers, real "Sin grupo"
  header, aggregated severity dot.
- Scroll restoration on the inventory list.
- New i18n keys in all three locales.
- Updated unit and e2e specs for every changed test contract.

### What is NOT included

- Scan-to-consume. Many products have neither a barcode nor a DataMatrix; the
  scanner stays where it already earns its place (adding GS1 lots).
- List virtualisation or server-side pagination. Both would break the offline
  model, and the problem is density, not node count.
- A sort control. Worth revisiting once the depletion date is on every row —
  "sort by when it runs out" becomes genuinely useful — but not in this scope.
- Any automatic "most used" ranking, and the backend aggregation it would
  require.
- Changes to the stock detail page beyond the pin control.

## Affected layers

| Layer | Impact |
|-------|--------|
| Backend (Django/DRF) | New `UserStockPin` model, `is_pinned` on `StockSerializer`, pin/unpin action, prefetch, unshare cleanup |
| Frontend (React/Vite) | Bulk of the work: `InventoryPage` recomposition, `StockCard` → `StockRow`, alert banner, search + chips, Destacados, group behaviour, scroll restoration |
| Celery/Redis | None |
| Infrastructure (Docker) | None |
| Database (PostgreSQL) | One migration: `UserStockPin` table with a unique constraint |

## Implementation order

Each phase is independently shippable and delivers value on its own. Phases
1–3 and 5 are frontend-only; the only backend work is self-contained in
phase 4.

1. **Alert banner.** Best benefit-to-effort ratio and almost entirely
   subtractive: recovers 200–900 px and removes the duplication. Independent
   of every other phase.
2. **Compact row.** Replaces `StockCard`, removes the per-lot list from the
   list view, adds the conditional second line. This is the phase that makes
   20 products fit in ~1,8 screens.
3. **Search and filter chips.** Solves "find" outright. Depends on phase 2
   only for where the chips sit visually.
4. **Destacados.** Backend first — model, migration, serializer field,
   endpoint, unshare cleanup — then the pin control in the detail page and
   the section in the list.
5. **Group usability and scroll restoration.** Persisted collapse, sticky
   headers, "Sin grupo" header, aggregated dot, scroll restoration.

## Critical files

| File | Changes |
|------|---------|
| `frontend/src/pages/InventoryPage.jsx` | Recomposed: search, chips, banner, Destacados, sections, scroll restoration |
| `frontend/src/pages/InventoryPage.module.css` | Sticky layers, section skins |
| `frontend/src/components/StockCard.jsx` | Replaced by `StockRow.jsx`; file removed |
| `frontend/src/components/StockCard.module.css` | Replaced by `StockRow.module.css`; file removed |
| `frontend/src/components/StockAlertCard.jsx` | Replaced by `InventoryAlertBanner.jsx`; file removed |
| `frontend/src/components/InventorySearchBar.jsx` | **New** — search input + filter chips |
| `frontend/src/utils/stockSearch.js` | **New** — accent-insensitive normalisation and matching |
| `frontend/src/utils/stockAlerts.js` | **New** — collapse alerts by product, build labels, order by severity |
| `frontend/src/pages/StockDetailPage.jsx` | Pin control; back link unchanged |
| `frontend/src/hooks/mutations/useToggleStockPin.js` | **New** — pin/unpin mutation |
| `frontend/src/i18n/{en,es,gl}.json` | New keys in all three, parity is a DoD |
| `backend/apps/routines/models.py` | `UserStockPin` |
| `backend/apps/routines/serializers.py` | `is_pinned` field |
| `backend/apps/routines/views.py` | Prefetch, pin/unpin action, unshare cleanup |
| `backend/apps/routines/migrations/` | **New** migration |
| `e2e/tests/helpers/locators.js`, `helpers/stocks.js` | Locator contract updates |
| `e2e/tests/{inventory,sharing,share-couples-stock,stock-share-grouped-bug}.spec.js` | Assertions against the new structure |

## Risks and considerations

- **This breaks existing test contracts by design, but the exposure is
  uneven** — verified by grepping the specs rather than assumed:

  | Testid | e2e | Unit |
  |--------|-----|------|
  | `product-card` | `inventory`, `sharing`, `share-couples-stock`, `stock-share-grouped-bug` + `helpers/locators.js` + `helpers/stocks.js` | yes |
  | `shared-badge` | `sharing`, `stock-share-grouped-bug` | yes |
  | `group-box` | `stock-share-grouped-bug` | yes |
  | `alert-box`, `critical-stock-alert`, `expiry-reached-alert`, `low-stock-alert`, `expiring-soon-alert` | **none** | yes |
  | `card-lot-row`, `consumption-row`, `depletion-date` | **none** | yes |

  So the alert-banner work is unit-test-only and carries no e2e risk. The
  e2e blast radius is concentrated entirely in the task that retires
  `StockCard`, because `product-card` is the row locator both helpers build
  on. That task is the one that must run the full suite, and it is the same
  shape as the T049 regression, where a change to a form's structure broke
  `helpers/stocks.js` silently.
- **Run the e2e suite, not just the unit suite**, after any phase that
  changes the list's structure. `helpers/stocks.js` drives the list directly.
- **Coverage gates are not uniform.** `vitest.config.js` sets statements /
  functions / lines to 95 but **branches to 93**. The new code is branch-heavy
  (severity priority, conditional second line, chip predicates, search
  matching), so the branch gate is the one at risk. Codecov additionally
  comments on **patch** coverage, a separate gate — measure changed-line
  coverage locally before pushing.
- **CSS Modules cross-file cascade.** `StockRow.module.css` will carry
  severity tints that also exist in `cards.module.css`. Two single-class
  selectors on one element are decided by bundle order, not source order —
  the T039 bug. Double the selector (`.rowDanger.rowDanger`) so specificity
  decides. The `cssModuleReferences.test.js` guard catches missing classes but
  **not** this.
- **Two sticky layers can fight.** The search bar / chips and the group
  headers are both sticky; their offsets and stacking order need to be
  defined explicitly, or group headers will slide under the search bar.
- **Offline behaviour of the pin mutation.** Decide explicitly whether it
  enqueues like other mutations or is gated on `useServerReachable`. A
  queueable mutation enqueues rather than throwing, so a `catch (OfflineError)`
  around it would be dead code.
- **The compact row must stay a comfortable tap target.** 44 px minimum for
  line 1, and the −1 button needs enough separation from the row's own
  navigation that a thumb does not trigger the wrong one.
- **Deleting `StockCard` is a one-way door within this scope.** The single
  density decision means the rich card has no remaining caller. It stays in
  git history if the decision is ever revisited.

## Open design decisions

None. All decisions above were confirmed with the user before writing this
document.
