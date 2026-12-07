# Product page redesign, and every use of a product recorded as a consumption

> **Status: implemented** (2026-12-07, branch `feat/stock-page-redesign`, T244–T249). Deviations
> from the design below: a recipient also gets «More», with Edit only (their categories; decided
> during T246); the product's History is locked offline like the bottom bar's; the 409
> `routine_consumption` got its three translations for stale clients.

## Context

Two problems reported on 2026-12-07 after v2.11.1 went to production.

1. **Routine uses are missing from a product's history (bug).** Completing a routine linked to a
   stock takes units off its lots, but the use is stored only on the routine entry
   (`RoutineEntry.consumed_lots`, `backend/apps/routines/views.py` `RoutineViewSet.log`, ~L646–700).
   The product page's «Recent consumption» and the History page filtered by product read only
   `StockConsumption` (`StockConsumptionViewSet`, views.py ~L718), which only «Consume» on the product
   writes. In production the Brita filter has 4 routine entries and 0 consumptions: its history is
   empty although it has been used 3 times. It has always been so.
2. **The product page is hard to use.** It stacks the header card, regulatory alerts, open bottles,
   lots, add batch, recent consumption, the people block and a folded «Medicine information» section,
   with no clear grouping. The user designed the new layout.

## Decisions confirmed with the user

| Topic | Decision | Why |
|-------|----------|-----|
| What a consumption is | **Every use of a product is a `StockConsumption`**, whatever started it. A routine entry that uses its product points to its consumption; the units it took live on the consumption only. | «A consumption is a consumption»: one place to read a product's uses, instead of searching consumptions and routines. (A first version read both tables; rejected by the user, see Refuting.) |
| Bottle products | A dose from a routine on a bottle product creates a consumption of **0 units** linked to its entry. | Every use of the product shows in its history, also when nothing leaves the lots. |
| Undo | A consumption that comes from a routine is undone **from the routine** only: undoing the entry gives the units back and deletes its consumption. The consumption itself has no Undo. | A routine must never stay «done» without its consumption. |
| Shared products | Whoever sees the product sees all its consumptions, those of a routine they cannot see included, with the routine's name and who did it. Read-only. | Otherwise the stock drops with no explanation. Consumptions are already visible by product. |
| The History button | Opens the History page on the product's consumptions (`/history?type=consumptions&stock=<id>`, the link the page has today): direct ones and routine ones, by date. | With every use a consumption, «Consumptions» of a product *is* its history. |
| History «All» | Routine entries plus the consumptions that do not come from a routine: a routine's consumption shows inside its entry's card, never as a second card. | No use listed twice. |
| Top bar | «Back to inventory» + **History** button + **⋮** with **Edit** and **Delete**. | The user's layout. |
| Edit and Delete | In ⋮. **Edit for everyone, Delete for the owner only.** | The user (2026-12-07, during T246): a recipient files a shared product in their own categories through the edit form (the rest of the form is locked for them; `StockFormPage` saves only `my-groups` for a recipient). An earlier draft said «owner only» on the wrong belief that a recipient's save fails. |
| First block (the card) | Name, total, category as now; then the people (owner / shared with); then the regulatory folds; then «Consume 1». | The user's layout. |
| Medicine identity | **Always visible, never folded**, above the folds: official name, pack, status icons (supply, marketed, authorisation, driving), and under them one small line with the source and date, «View on CIMA» and «Refresh» (owner). The fetch states (pending, not found, error) show in its place. | The user (2026-12-07): the identity is what the user checks first; a fold holding only the source line was not worth one. |
| Regulatory folds | Up to three, each only when it applies: **Supply problems**, **Safety notices**, **Leaflet**. They unfold inside the card, under the identity. | The user's layout; the leaflet is a fold of its own. |
| A fold with a warning | **Starts open**: Supply problems when one is active; Safety notices whenever there are any (the fold only exists then). The rest start folded. | Folding must not hide a warning (the rule T206 kept with the alerts under the header). |
| Second block | Lots and «Add batch»; on a bottle product, its open bottles come first in this block. | «Open bottles go where the lots are.» |
| Nothing else | «Recent consumption» and the regulatory alerts under the header go. | The History button covers the first; the folds the second. |

## Design

### Data model

```
RoutineEntry 1 ─── 0..1 StockConsumption ───> Stock
 (who, when,          (stock, quantity,
  notes)               consumed_lots, consumed_by, client_created_at,
                       routine_entry → RoutineEntry, CASCADE)
```

- `StockConsumption.routine_entry`: one-to-one to `RoutineEntry`, nullable, `on_delete=CASCADE`,
  reverse name `consumption` (`entry.consumption`). Null = a direct consumption. The link lives on the
  consumption so deleting an entry takes its consumption with it.
- `StockConsumption.quantity`: 0 allowed only with a routine entry (a bottle dose). A database check
  constraint: `quantity >= 1 OR routine_entry IS NOT NULL`. The direct «Consume» API keeps refusing 0.
- `RoutineEntry.consumed_lots` is **removed** after its data moves (below). The entry API keeps a
  read-only `consumed_lots` field, now read from `entry.consumption`, so the frontend and the
  persisted offline caches keep their shape.
- `StockConsumption`'s docstring («outside routines») is updated.

### Migrations (production data)

1. Schema: add `routine_entry` (nullable), relax `quantity`'s validator, add the check constraint.
2. Data, forward: for every entry whose routine has a stock — entries with `consumed_lots`, and every
   entry of a bottle product's routine — create its consumption: the routine's stock, `quantity` = the
   sum of the snapshot (0 for a bottle dose), the snapshot itself, `consumed_by` = `completed_by`,
   `client_created_at` and `created_at` = the entry's. Entries that took nothing from a unit product
   get none. Entries whose routine has no stock any more keep no consumption (production has 0 of them
   on 2026-12-07; the migration logs how many it met). Backward: copy each linked consumption's
   snapshot back to its entry and delete those consumptions.
3. Schema: drop `RoutineEntry.consumed_lots`.

Production on 2026-12-07: 139 entries, 92 with consumed lots, 0 of them without a stock, 0 bottle
doses, 4 unit entries that took nothing; 152 direct consumptions.

### Writes

- `RoutineViewSet.log` (views.py ~L646): inside its transaction, a unit product's log consumes the
  lots as today and creates the consumption with the snapshot; a bottle product's log creates a
  0-unit consumption. `consumed_by` = the user, `client_created_at` = the entry's.
- `RoutineEntryViewSet.destroy` (~L825): restores `entry.consumption.consumed_lots` (when there is
  one) and deletes the entry; the consumption goes by CASCADE.
- `StockConsumptionViewSet.perform_destroy` (~L748): a consumption with a routine entry answers
  **409** («undo it from its routine»); `update` of its notes is refused the same way (its notes are
  the entry's).
- The seed writes routine entries through the same shape (consumption linked to the entry).

### Reads

- `StockConsumptionSerializer` adds `routine_entry` (id or null) and `routine_name` (or null).
- `/api/stock-consumptions/` gains `direct=true` (only `routine_entry IS NULL`) for History «All».
  Without it, it lists every consumption, as «Consumptions» and a product's history need.
- Depletion estimate (`StockSerializer` ~L520–590): the direct branch counts only consumptions
  without a routine entry — the routine branch already adds each routine's scheduled rate. Both the
  view's prefetch (`recent_consumptions`, views.py ~L83) and the serializer's fallback (~L561) filter
  `routine_entry__isnull=True`. The bottle estimate reads level readings and is unaffected.
- `Stock.has_history` (models.py ~L130) already looks at both consumptions and entries: unchanged.

### History page (frontend)

`frontend/src/pages/HistoryPage.jsx`:

- «Consumptions» (with or without a product) lists every consumption; one from a routine shows the
  routine's name as its origin and is read-only (no note edit, no Undo).
- «All» asks the consumptions with `direct=true`; routine entries show their consumed lots as today
  (read from the entry API's `consumed_lots`).
- `?stock=<id>` keeps landing on «Consumptions» with the product chosen (today's behaviour).

### Product page (frontend)

```
← Back to inventory                [History] [⋮ Edit · Delete]
┌──────────────────────────────────────────────┐
│ Name · total · category                      │
│ Owner / shared with                          │
│ Official name · pack · status icons          │
│ CIMA · date · View on CIMA · Refresh         │
│ ▸ Supply problems      (only if any)         │
│ ▸ Safety notices       (only if any; open)   │
│ ▸ Leaflet              (with CIMA data)      │
│ [ Consume 1 ]          (unit products)       │
└──────────────────────────────────────────────┘
OPEN BOTTLES (bottle products)
LOTS                                    [Edit]
┌──────────────────────────────────────────────┐
│ lot rows                                     │
└──────────────────────────────────────────────┘
ADD BATCH   [Automatic] [Manual]
```

- **Top bar**: History navigates to `/history?type=consumptions&stock=<id>`. ⋮ (`OverflowMenu`)
  carries Edit (everyone: a recipient edits their own categories there) and Delete (owner only).
- **People**: today's two blocks (recipient: owner + other recipients; owner: shared with) move into
  the card, same content and conditions, compacted to fit it.
- **Folds**: one shared pattern, the full-width title button «Medicine information» uses today
  (`h2 > button[aria-expanded]` with a chevron), moved to `styles/layout.module.css`. Each fold's
  content stays mounted while folded.
  - *Medicine identity* (not a fold, always visible, above the folds): official name, pack, chips
    (supply summary, marketed, authorisation, driving), one line with the source note, the agency link
    and «Refresh»; the fetch states (pending, not found, error) in its place. A suspended, revoked or
    unmarketed medicine is visible in its chips, so nothing has to start open for it.
  - *Supply problems*: the active problem and the past ones; only when there is at least one.
  - *Safety notices*: the list; only when there is at least one.
  - *Leaflet*: `LeafletAccordion` with its states, without its own title (the fold's is enough);
    shown when the medicine's data is OK, as the leaflet is today.
  `RegulatoryInfoSection` is split along these lines; `RegulatoryAlerts` is deleted. Fold state is per
  product.
- **Second block**: open bottles (bottle products), lots with their Edit toggle, Add batch. The
  `useStockConsumptions` call and the recent-consumption list go.
- The name and container offers, the lot picker and the conflict handling are unchanged.

### Offline

- A routine logged offline replays the same `log` request: the server creates entry and consumption
  together. After a log or an entry Undo — synced from the queue or done online — `['stock-consumptions']`
  is invalidated too: today `queryKeysForResource` (`frontend/src/offline/sync.js` ~L139) lists it only
  for `stock` and `consumption`, not for `routine` or `entry`; the online mutation hooks of log and
  entry Undo get the same key.
- The entry's `consumed_lots` keeps its shape, so entries persisted in the offline cache before the
  release still render.

## Scope

### Included

- Model, migrations and writes so every use is a consumption; reads, estimate and seed updated.
- History page: origin and read-only consumptions from routines; «All» without duplicates.
- Product page layout as above; Edit (everyone) and Delete (owner) in ⋮; regulatory folds; removal of recent
  consumption and of `RegulatoryAlerts` (closes #200).
- Unit, E2E and a11y updates; screenshots of the affected scenes; docs (`docs/upgrade.md` for the
  migration).

### Not included

- Pagination of the consumptions list on the History page (#216).
- `?routine=abc` answering 500 (#217).
- The inventory list, dashboard and routine pages.

## Affected areas

| Area | Impact |
|------|--------|
| backend/ (Django/DRF) | `StockConsumption.routine_entry`, `quantity` rule; `RoutineEntry.consumed_lots` removed; `log`, entry `destroy`, consumption `destroy`/`update`; serializers (`routine_entry`, `routine_name`, entry `consumed_lots` read-only); `direct` filter; estimate; admin read-only fields; seed. |
| Celery / Redis | None. |
| database (migrations) | Three migrations (schema, data with reverse, drop). Applied on start in production. |
| frontend/ | History page (origin, read-only, `direct=true` on «All»); invalidations after log/Undo; product page layout; regulatory folds; shared fold styles; i18n (en, es, gl). |
| e2e/ | Specs addressing the old page; new history scenarios; a11y scenes; screenshots `stock-detail`, `bottles`, `scan-lot`, `history` if it changes. |
| site/ | Only if a landing image shows the product page. |
| Docker / CI | None. |

## Implementation order

1. Backend model and migrations (schema, data with reverse, drop), with migration tests.
2. Backend writes and reads: `log`, entry Undo, consumption Undo/notes refused, serializers, `direct`
   filter, estimate, admin, seed.
3. History page and offline invalidations.
4. Shared fold pattern and the regulatory folds; remove `RegulatoryAlerts`.
5. Product page layout.
6. E2E, a11y scenes, screenshots, docs (`docs/upgrade.md`, README if it describes history).

## Testing strategy

- **Backend**: migration forward (unit entry → consumption with its snapshot and quantity; bottle
  entry → 0-unit consumption; entry that took nothing → none; entry without stock → none) and
  backward (snapshot back on the entry, consumptions removed); `log` creates the linked consumption
  (units and bottle); entry Undo restores the lots and removes the consumption; consumption Undo and
  note edit of a routine's consumption → 409; check constraint refuses a 0-unit direct consumption;
  direct «Consume» still refuses 0; `direct=true`; the estimate is unchanged for a product with a
  routine and routine consumptions (no double count); a recipient of the product lists the owner's
  routine consumption.
- **Frontend unit**: History «Consumptions» shows a routine's consumption with its origin and no
  actions; «All» requests `direct=true`; invalidation after a routine log. Product page: ⋮ only for
  the owner; History link; folds' presence and default state; no recent consumption; bottles block.
- **E2E**: complete a routine linked to a product, open the product's History, see the consumption
  with the routine as origin (the production bug); undo the routine, the consumption is gone;
  recipient of a shared product sees the owner's routine consumption, read-only; product page
  structure and ⋮; warning folds open on the seeded linked medicines.
- **a11y**: product page scenes at 412 px light and dark, folds open and closed.
- **Real phone** (`docs/tasks/PHONE_QA_PENDING.md`): the card with every fold open at Extra large
  text; ⋮ and History reachable with one thumb.
- **User**: after the release, the Brita history in production shows its 3 changes.

## Refuting

Checked against the code (file and line as of `main` 87ff9b2):

- Routine logs never write `StockConsumption`: `RoutineViewSet.log` creates only a `RoutineEntry` and
  stores `consumed_lots` (views.py ~L689–696); `StockConsumption` is created only in
  `StockViewSet.consume` (~L291, ~L336). Confirmed with production data.
- **First design rejected by the user**: read both tables (a `?stock` filter on routine entries with
  product visibility on the list only). It worked (implemented and QA-approved, not committed) but
  kept two places for one fact and needed a visibility exception guarded against writes. The user
  chose «a consumption is a consumption».
- Double count: the estimate adds each routine's scheduled rate (serializers.py ~L548–554) and the
  direct consumptions of the window (~L558–575); routine consumptions must be excluded from the
  second branch, in the prefetch (views.py ~L83) and the fallback (~L561).
- Every reader of `consumed_lots` found (`grep -rn consumed_lots backend frontend/src`): models
  (`consume_lots`, `restore_consumed_lots`), views (log ~L694, entry destroy ~L843, consumption
  destroy ~L766), serializers (~L807/L820 consumption, ~L1051/L1059 entry), admin (~L32), seed
  (~L101). The frontend reads the entry's `consumed_lots` in `HistoryEntryCard` (~L93–185): kept as a
  read-only API field.
- `OpenContainer.consumption` already links an opened bottle to the `StockConsumption` that opened
  it (models.py ~L616): a consumption row with a link to what caused it is an existing pattern.
- `quantity` has `MinValueValidator(1)` (models.py ~L564): relaxing it needs the check constraint so
  0 stays impossible for direct consumptions.
- Production counts (2026-12-07, read-only): 92 entries to migrate, 0 without a stock, 0 bottle
  doses.
- The unmerged branch `fix/stock-detail-section-spacing` is superseded; its shared fold styles and
  the lots-header fix are reused.

## Risks

- **Production migration**: 92 rows created on start. Reversible (backward migration tested);
  `docs/upgrade.md` says so. A backup before upgrading is advised as for any release with migrations.
- **Old clients**: an installed PWA on the previous version reads the entry's `consumed_lots` (kept)
  and the consumption list (new fields ignored); a cached client may briefly show a routine's
  consumption twice in «All» until it updates. Accepted.
- **Card height** with several folds open: accepted by the user's choice; checked at 320 px / Extra
  large.
- **E2E churn**: many specs address the old page; done in the same PR to keep `main` green.
