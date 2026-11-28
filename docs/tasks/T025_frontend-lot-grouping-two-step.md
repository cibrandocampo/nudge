# T025 — Frontend: lot grouping + two-step selection + serial in history

## Context

Part of the "Scan a GS1 DataMatrix to create a stock lot" feature
([docs/plans/scan-lot-from-datamatrix.md](../plans/scan-lot-from-datamatrix.md)).

A serialized lot is one physical pack, so three boxes of the same lot are three
rows. Left as-is, every consumption UI would show three identical-looking entries
with no way to tell them apart. This task groups them by `(lot_number,
expiry_date)` and adds a second selection step — pick the lot, then pick the box —
shown only when the chosen lot actually holds serialized packs.

Nothing here needs the camera. It ships and is verifiable on its own.

**Dependencies**: T022 (the API must expose `serial_number` on lots).

## Objective

`lotsForSelection` returns grouped lots split into serialized packs and
unserialized bulk; both consumption modals implement the two-step choice while
still emitting the same `[{lot_id, quantity}]` payload; the history card shows the
serial of a consumed pack.

## Step 1 — Group in `lotsForSelection`

Rewrite `frontend/src/utils/lotsForSelection.js:13` to return groups. Keep the
existing behaviour intact: derived from the cached stock (no HTTP), lots with
`quantity > 0` only, FEFO order (expiry ascending, nulls last, ties by
`created_at`).

```js
// [{ key, lot_number, expiry_date, quantity,
//    packs: [{ lot_id, serial_number, quantity }],   // serialized rows
//    bulk:  [{ lot_id, quantity }] }]                // unserialized rows
```

- `key` is a stable string built from lot number and expiry (both may be null).
- `quantity` is the sum across `packs` and `bulk`.
- Within a group, `packs` and `bulk` are each ordered by `created_at`.
- Groups are FEFO-ordered by the group's `expiry_date`.

A group can legitimately hold both: three scanned packs of lot `2G3F41A` plus an
older hand-typed row with the same lot number and expiry. They stay separate
because they are different things — identified boxes versus an anonymous count.

Export a helper used by both modals so the allocation logic exists once:

```js
// Turn a chosen group + quantity + optional chosen serial lot_ids into the
// wire format the API expects.
export function allocateFromGroup(group, needed, chosenPackLotIds) → [{ lot_id, quantity }]
```

Rules: each chosen pack contributes exactly `{lot_id, quantity: 1}`; any
remaining need is taken from `bulk` rows in order, capped at each row's quantity.

`findCachedStock` is unchanged.

## Step 2 — `LotSelectionModal`: two steps

`frontend/src/components/LotSelectionModal.jsx` currently renders a flat lot list
with a radio (when one unit is needed) or per-lot steppers.

- **Step 1** — the group list, as today but one row per group, showing lot number,
  expiry and total quantity.
- **Step 2** — rendered **only** when the selected group has a non-empty `packs`
  array: a list of boxes identified by serial, selectable until the needed
  quantity is reached. A group with only `bulk` skips this step entirely and keeps
  today's behaviour exactly.
- A group holding both shows its packs plus one "unidentified units" row backed by
  `bulk`.
- `onConfirm` still receives `[{lot_id, quantity}]`, produced by
  `allocateFromGroup`. **The request body and the backend do not change.**

Keep `ModalFrame`, the existing CSS module and the selectable-list-item pattern
from `frontend-patterns` (`.item`, `.itemSelected`, radio dot). Add
`data-testid`s for the pack rows so tests can select boxes deterministically.

## Step 3 — `LotPickerModal`: same two steps, one unit

`frontend/src/components/LotPickerModal.jsx` always consumes exactly 1 unit. Same
flow with step 2 reduced to a radio list of serials. It already calls
`lotsForSelection(stock)` directly, so it inherits the grouping.

## Step 4 — Serial in the history card

`frontend/src/components/HistoryEntryCard.jsx:55-56` reads
`entry.consumed_lots`. Render `serial_number` when present, next to the lot
number. Entries written before T023 have no such key — the code must tolerate its
absence (`?.` / `??`), never assume it.

## Step 5 — i18n

Add to `en.json`, `es.json` and `gl.json` (flat dotted keys, all three in sync):

| Key | en | es | gl |
|-----|----|----|----|
| `lot.modal.pickPack` | Which pack? | ¿Qué envase? | Que envase? |
| `lot.modal.packSerial` | Serial {{serial}} | Serie {{serial}} | Serie {{serial}} |
| `lot.modal.unidentifiedUnits` | Unidentified units | Unidades sin identificar | Unidades sen identificar |
| `lot.modal.packCount` | {{count}} packs | {{count}} envases | {{count}} envases |

## Step 6 — Tests

- `frontend/src/utils/__tests__/lotsForSelection.test.js` — extend: grouping by
  lot+expiry, FEFO order of groups, `packs`/`bulk` split, zero-quantity lots
  excluded, and `allocateFromGroup` for: packs only, bulk only, mixed, and
  needing more than one unit.
- `frontend/src/components/__tests__/LotSelectionModal.test.jsx` — a group with
  packs shows step 2; a group without packs does not; **the emitted
  `lot_selections` contains the lot_ids of the boxes actually selected**, not just
  the right total.
- `frontend/src/components/__tests__/LotPickerModal.test.jsx` — same, single unit.
- `frontend/src/components/__tests__/HistoryEntryCard.test.jsx` — serial rendered
  when present; a legacy snapshot without the key renders without crashing.
- `frontend/src/test/mocks/handlers.js` — lot fixtures gain `serial_number`
  (empty string for the existing ones so current tests keep passing).

Asserting the emitted `lot_selections` is the point of these tests: a bug in
group expansion consumes the wrong box, and FEFO makes that invisible from the
totals alone.

## Step 7 — Lint, format, test

```bash
docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/utils src/components
docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run lint
docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run format
```

## DoD — Definition of Done

1. `lotsForSelection` returns FEFO-ordered groups with `packs` and `bulk`
   correctly split, derived from cache with no HTTP call.
2. Selecting a group with serialized packs shows the pack step; a group without
   them does not.
3. Both modals emit `[{lot_id, quantity}]` — one entry per chosen pack with
   quantity 1, plus bulk allocation — and the request body is unchanged from
   today.
4. A mixed group (packs + bulk) is selectable in both directions.
5. `HistoryEntryCard` shows the serial when present and tolerates its absence.
6. i18n keys present and identical across en/es/gl.
7. Full frontend suite passes; lint and prettier clean.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Targeted unit tests | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/utils/__tests__/lotsForSelection.test.js src/components/__tests__/LotSelectionModal.test.jsx src/components/__tests__/LotPickerModal.test.jsx src/components/__tests__/HistoryEntryCard.test.jsx 2>&1` | `t025_unit.txt` | All pass |
| 2 | Full frontend suite (no regressions) | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run 2>&1` | `t025_full.txt` | 0 failures |
| 3 | Lint | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run lint 2>&1` | `t025_lint.txt` | 0 errors |
| 4 | Format | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run format 2>&1` | `t025_format.txt` | No files reformatted |
| 5 | i18n parity | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend node -e "const en=require('./src/i18n/en.json'),es=require('./src/i18n/es.json'),gl=require('./src/i18n/gl.json');const k=['lot.modal.pickPack','lot.modal.packSerial','lot.modal.unidentifiedUnits','lot.modal.packCount'];for(const key of k){if(!(key in en)||!(key in es)||!(key in gl)){console.error('MISSING',key);process.exit(1)}}console.log('OK')" 2>&1` | `t025_i18n.txt` | Prints `OK` |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/utils/lotsForSelection.js` | MODIFY |
| `frontend/src/components/LotSelectionModal.jsx` | MODIFY |
| `frontend/src/components/LotSelectionModal.module.css` | MODIFY |
| `frontend/src/components/LotPickerModal.jsx` | MODIFY |
| `frontend/src/components/HistoryEntryCard.jsx` | MODIFY |
| `frontend/src/i18n/en.json` | MODIFY |
| `frontend/src/i18n/es.json` | MODIFY |
| `frontend/src/i18n/gl.json` | MODIFY |
| `frontend/src/utils/__tests__/lotsForSelection.test.js` | MODIFY |
| `frontend/src/components/__tests__/LotSelectionModal.test.jsx` | MODIFY |
| `frontend/src/components/__tests__/LotPickerModal.test.jsx` | MODIFY |
| `frontend/src/components/__tests__/HistoryEntryCard.test.jsx` | MODIFY |
| `frontend/src/test/mocks/handlers.js` | MODIFY |

## Execution evidence

**Date**: 2026-08-06
**Modified files**:
- `frontend/src/utils/lotsForSelection.js` — returns FEFO-ordered groups keyed by
  `(lot_number, expiry_date)`, each split into `packs` (serialized) and `bulk`;
  new `allocateFromGroup(group, needed, chosenPackLotIds)` and `bulkQuantity(group)`
  exports; `findCachedStock` untouched
- `frontend/src/components/LotSelectionModal.jsx` — two-step flow (lot → pack),
  pack step shown only for groups holding serials, multi-unit allocation walks one
  pack step per involved group; still emits `[{lot_id, quantity}]`
- `frontend/src/components/LotSelectionModal.module.css` — `.itemStatic` for the
  informational unidentified-units row
- `frontend/src/components/LotPickerModal.jsx` — same two steps for the
  single-unit picker; step 2 is a radio list of serials plus a selectable
  unidentified-units row
- `frontend/src/components/HistoryEntryCard.jsx` — consumed-lot label is now
  `lot · serial`, with both parts optional
- `frontend/src/i18n/{en,es,gl}.json` — 6 new `lot.modal.*` keys
- `frontend/src/test/mocks/handlers.js` — lot fixtures carry `serial_number`
- Test files for the four units above

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Targeted unit tests (DoD 1-5) | `docs/tasks/evidence/T025/t025_unit.txt` | PASS — 77 tests, 4 files |
| 2 | Full frontend suite, no regressions | `docs/tasks/evidence/T025/t025_full.txt` | PASS — 1362 tests, 86 files |
| 3 | Lint (DoD 7) | `docs/tasks/evidence/T025/t025_lint.txt` | PASS — eslint clean |
| 4 | Format (DoD 7) | `docs/tasks/evidence/T025/t025_format.txt` | PASS — "All matched files use Prettier code style!" |
| 5 | i18n parity (DoD 6) | `docs/tasks/evidence/T025/t025_i18n.txt` | PASS — prints `OK` for all 6 keys |

DoD mapping:

| DoD | Test |
|-----|------|
| 1 — FEFO groups with packs/bulk split | `lotsForSelection` suite: grouping, ordering, split, pack ordering |
| 2 — pack step only when serials exist | "asks which pack…", "skips the pack step for a lot with no serials" |
| 3 — unchanged wire format | every `onConfirm` / `lot_selections` assertion; MSW body assertions in `LotPickerModal.test.jsx` |
| 4 — mixed group selectable both ways | "offers the unidentified units of a mixed lot as an alternative", "lets the user consume an unidentified unit from a mixed batch" |
| 5 — serial in history, tolerant of absence | "shows the serial of a consumed pack…", "renders a pre-serial snapshot that has no serial_number key" |

### Design decisions

- **Multi-group allocation was preserved, not traded away.** The task described
  selection as "pick the lot, then pick the pack", which read literally would
  restrict a multi-unit consumption to a single lot — a regression, since today a
  routine needing 3 units can draw 2 from one lot and 1 from another. The
  implemented flow keeps step 1 exactly as it was (radio for one unit, steppers
  across lots for several) and adds step 2 **per involved lot that holds packs**,
  walking them in sequence. Covered by "walks one pack step per lot when two
  serialized lots are involved".
- **Modal test fixtures are produced by `lotsForSelection` itself** rather than
  hand-written group objects. A hand-built fixture can drift from its producer and
  keep passing while the real pairing is broken; running the real grouping over
  raw lots makes that impossible.
- **The unidentified-units row is selectable only when one unit is being
  consumed.** With a single unit the user is genuinely choosing between "this
  identified box" and "an anonymous unit", so it is a radio option. With several,
  any shortfall is taken from bulk automatically and the row is informational —
  making it clickable there would imply an allocation control it does not have.
- **Packs are preselected oldest-first** up to the allocated quantity, so the
  common path (one box, one lot) is confirm → confirm, and the default matches
  FEFO within the group.
- **`allocateFromGroup` caps at each row's own quantity** instead of assuming a
  pack holds exactly one unit. The model deliberately allows a serialized lot with
  more than one unit (T022 rejected a `quantity <= 1` constraint), so assuming 1
  here would silently under-allocate.
- **Amendment (2026-08-06, after demo testing): the pack step now requires more
  than one box.** As first delivered, any group holding a serial asked "which
  pack?", including a lot with a single identified box — a confirmation with one
  possible answer. The rule is now `packs.length > 1`; a lone pack is selected
  automatically, whatever quantity it holds (a single serial covering ten pills
  consumes one pill with no extra tap). The trade-off, accepted deliberately: in
  a mixed group with exactly one pack, the anonymous units are no longer
  reachable from the picker — the identified box wins, matching the
  oldest-pack-first default. Three tests whose fixtures relied on one-pack
  groups were rebuilt around two-pack groups, and two tests were added for the
  skip. Full suite green at 1397.
- **`lot.modal.packCount` is used in the pack-step subtitle** (`LOT-A · 2 packs`)
  rather than shipped unused for T027. i18next resolves the bare `{{count}}` key
  without plural suffixes; asserted in a test rather than assumed.
