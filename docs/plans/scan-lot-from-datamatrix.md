# Scan a GS1 DataMatrix to create a stock lot

## Context

Adding a lot today means typing three fields by hand (`StockDetailPage.jsx:334`):
quantity, expiry date and lot number. Every medicine box sold in the EU already
carries that data, machine-readable, in a **GS1 DataMatrix** — mandatory since
9 Feb 2019 under the Falsified Medicines Directive (FMD/SEVeM). Transcribing a
lot number like `2G3F41A` from a 4 mm print is slow and error-prone, and the
expiry date gets mistyped.

The goal: point the phone camera at the box, and have the add-lot form fill
itself in. The user reviews and confirms.

The code also carries a **serial number** (one per physical pack), which the
current model has no place for. Storing it buys duplicate detection — "this box
is already in your stock" — which is impossible today.

### What the barcode contains

A GS1 DataMatrix is a concatenation of *Application Identifier + value* pairs.
The AIs relevant here:

| AI | Meaning | Format | Fixed length? |
|----|---------|--------|---------------|
| `01` | GTIN (product code) | N2+N14 | Yes — mod-10 check digit |
| `17` | Expiry date `YYMMDD` | N2+N6 | Yes |
| `10` | Batch / lot number | N2+X..20 | No — GS-terminated |
| `21` | Serial number | N2+X..20 | No — GS-terminated |
| `11` / `15` | Production date / best before | N2+N6 | Yes |
| `712` | Spanish national code (CN) | N3+X..20 | No — GS-terminated |
| `710`/`711`/`713`/`714`/`716` | NHRN for DE / FR / BR / PT / IT | N3+X..20 | No |

Three parsing rules are non-negotiable, and are where implementations usually
break:

1. **Separator.** Variable-length AIs are terminated by FNC1, which surfaces in
   the decoded string as **GS (`\x1d`, ASCII 29)** — unless the field is last.
   Fixed-length AIs (`01`, `17`, `11`, `15`) carry no separator and concatenate
   directly. A camera + WASM decoder preserves the GS byte, so this is reliable
   here (keyboard-wedge scanners are the ones that lose it).
2. **Dates.** `YYMMDD` with a century window of roughly −49/+50 years, and the
   legacy case **`DD = 00` meaning "last day of that month"**, leap years
   included (`280200` → 2028-02-29). GS1 declared `00` non-compliant from
   January 2025, but packs printed before that are in circulation for years.
3. **GTIN check digit** (mod-10) — the cheapest way to reject a corrupt read
   before showing anything to the user.

Sources: [GS1 Application Identifiers](https://ref.gs1.org/ai/),
[GS1 General Specifications](https://ref.gs1.org/standards/genspecs/),
[GS1 UK — date format change for regulated healthcare products](https://www.gs1uk.org/insights/news/change-of-date-format-for-regulated-healthcare-products).

## Decisions confirmed with user

| Topic | Decision |
|-------|----------|
| GTIN storage | **Not stored as a field and not used for anything.** No product-code table, no product↔GTIN mapping. The full decoded string is kept in `raw_scan` for traceability, so the option is not burned |
| Serial number storage | **`serial_number` field on `StockLot`** — no new entity. A serialized lot represents one physical pack |
| Serial uniqueness | `UniqueConstraint(stock, serial_number)` limited to non-empty serials |
| Merging serialized lots | **A lot with a serial is never compacted or incremented.** It is matched by its exact serial or created as a new row. Only unserialized lots may absorb quantity |
| Choosing what to consume | **Two steps**: pick the lot (grouped by lot + expiry), then — only when that lot holds serialized packs — pick which pack |
| Decoder asset offline | **Not precached.** Runtime CacheFirst on first use, keeping the install light. When offline *and* not yet cached, the scan button is simply hidden — offline exists for consuming stock, not for adding it |
| Entry point | **Only** the add-lot form in `StockDetailPage`. The product is known from context, which is exactly what removes the need for a GTIN |
| After a successful read | **The form is prefilled and the user confirms.** No auto-create, no undo toast |
| Continuous scanning | **No.** One read, camera closes. The realistic case is one box each of three different products, not thirty of one |
| Expired box | **Blocked with a clear message.** `StockLotSerializer.validate_expiry_date` (`serializers.py:59`) stays untouched; the client mirrors the check before submitting |
| Duplicate boxes in the list | **Grouped in the UI** by `(lot_number, expiry_date)` within this feature |
| Barcode formats | GS1 DataMatrix **and** GS1 Digital Link (URI form). EAN-13 is out — without GTIN resolution it adds nothing |

## Design proposal

### Data model

`StockLot` gains two optional fields. Nothing else in the model changes:

- `serial_number` — `CharField(max_length=20, blank=True)`, AI `21`. Empty for
  every manually created lot, so all existing rows stay valid.
- `raw_scan` — `TextField(blank=True)`, the decoded string as read.

Plus a partial unique constraint so the same physical pack cannot be registered
twice in the same stock:

```python
models.UniqueConstraint(
    fields=["stock", "serial_number"],
    condition=~models.Q(serial_number=""),
    name="unique_serial_per_stock",
)
```

**Deliberately not added**: a `CheckConstraint` forcing `quantity <= 1` on
serialized lots. The serial means "these units came from this pack", which stays
coherent if a stock is ever counted in tablets rather than boxes. The scan flow
simply defaults quantity to 1.

`StockLot.quantity` remains the single source of truth for counting. The serial
is an identity annotation, never a second accounting system.

### The no-merge invariant

**A lot carrying a serial is never compacted, merged, or incremented.** A serial
identifies one physical pack; adding units to it would mean two boxes sharing one
identity. Concretely:

- Any code path that would raise the quantity of an existing lot must skip lots
  with a non-empty `serial_number` and create a new row instead.
- The only legal way to match a serialized lot is by its exact serial.
- Quantity on a serialized lot may still go **down** (consumption) — that is the
  pack being used up, not two packs being conflated.

There are **two** such paths today, and both must learn the rule:

- `StockLotViewSet.create` (`views.py:193-211`) already merges on create: a POST
  whose `(lot_number, expiry_date)` matches an existing lot increments that lot
  instead of inserting a row. Scanning the second box of a lot would be absorbed
  into the first box's row and its serial silently dropped.
- `RoutineEntryViewSet.destroy` (`views.py:429-436`), the undo restore.

The rule is stated as an invariant so future paths inherit it rather than
rediscovering the problem.

### Why a field and not a `StockItem` entity

A separate entity was considered and rejected. It would survive the
`delete_empty_lot` signal (`models.py:229`) and give richer per-box history, but:

- The serial travels inside the `lots` array that React Query **already caches
  and persists to IndexedDB**, so duplicate detection works offline for free. A
  separate table would have to be added to the stock payload anyway.
- Promoting to an entity later is a mechanical data migration (one row per lot
  with a serial). Starting simple is reversible, not debt.

The accepted cost: once a serialized lot is consumed to zero the signal deletes
the row, so duplicate detection covers boxes **currently in stock**, not
already-consumed ones. The serial is preserved in the `consumed_lots` history
snapshot regardless.

### Parsing

A pure module, `frontend/src/utils/gs1.js`, with no React and no I/O:

```
parseGs1(raw) → { lotNumber, expiryDate, serialNumber, gtin, nhrn, unparsed[] } | null
```

- Strips a leading symbology identifier (`]d2`, `]C1`) or FNC1 if the decoder
  emits one.
- Walks the string with a table of fixed-length AIs; everything else reads up to
  the next GS or end of string.
- Detects the **GS1 Digital Link** form (`https://…/01/<gtin>/10/<lot>?17=…`) and
  normalises it to the same output shape.
- Converts `YYMMDD` to an ISO date applying the century window and the `DD = 00`
  → end-of-month rule.
- Validates the GTIN check digit; a bad one invalidates the whole read.
- Returns `null` when nothing usable was found, so the UI can say "unrecognised
  code" instead of silently filling nothing.

This lives on the client because the app is offline-first: scanning must work
with no network. The backend receives already-normalised fields plus `raw_scan`.
No Python parser and no new endpoint in this scope.

### Scanner component

`components/BarcodeScannerModal.jsx`, built on the existing `ModalFrame`
primitive:

- Decoder: **`zxing-wasm`** (ZXing-C++ compiled to WebAssembly), loaded through a
  dynamic `import()` so it never enters the initial bundle. The `.wasm` asset is
  bundled locally (Vite `?url` import + module override) — never a CDN, which the
  offline requirement rules out.
  `BarcodeDetector` is not viable as the primary path: WebKit does not implement
  it, so every iPhone would fall back anyway.
- Camera: `getUserMedia({ video: { facingMode: 'environment' } })`, `<video
  playsinline muted autoplay>` (iOS refuses fullscreen-less playback otherwise),
  decode loop on `requestAnimationFrame` against a cropped centre region.
- Torch toggle when `MediaStreamTrack.getCapabilities().torch` reports support —
  a 4 mm DataMatrix on a glossy carton needs it more often than not.
- Three guarded failure states, each with its own message: **no secure context**
  (plain-HTTP self-host — the camera API does not exist), **permission denied**,
  **no camera found**.

**Availability rule.** The scan button renders only when the feature can actually
work: a secure context with a camera API, *and* either a reachable network or the
decoder already in the cache. A `useScannerAvailable()` hook answers this by
probing the runtime cache for the decoder asset (`caches.match`, guarded — jsdom
has no `caches`) and combining it with the existing `useServerReachable()`.
Hiding the button is deliberate: a scanner that opens and then fails to load is
worse than one that is not offered.
- Stops all tracks on unmount. A leaked camera track is a visible bug (the phone
  keeps showing the recording indicator).

### Flow

1. User opens the add-lot form in `StockDetailPage` and taps the camera button.
2. Modal opens, decodes, closes on first successful read.
3. `parseGs1` runs. Unrecognised → the modal stays open with an inline error.
4. The form is prefilled: quantity `1`, expiry date, lot number, and the serial
   shown as a read-only chip with a clear (✕) affordance.
5. Two client-side guards run before the user can submit:
   - **Expired**: expiry earlier than today → blocking message, mirrors the
     backend rule.
   - **Duplicate serial**: the serial already exists in `stock.lots` → blocking
     message naming the existing lot. Works offline from cache.
6. User confirms. `useCreateStockLot` runs unchanged apart from two extra body
   fields.

### Grouping and two-step selection

Scanning three boxes of the same lot produces three rows. Presentation groups
them by `(lot_number, expiry_date)`; the API shape does not change.

`utils/lotsForSelection.js:13` returns groups — still derived from the cached
stock, still offline-capable. Its docstring already calls the output a "grouped
lot list" (`LotSelectionModal.jsx:12`), so the contract barely shifts:

```
{ key, lot_number, expiry_date, quantity,
  packs:  [{ lot_id, serial_number, quantity }],   // serialized rows
  bulk:   [{ lot_id, quantity }] }                 // unserialized rows
```

A group can hold both: three scanned packs of lot `2G3F41A` plus an older
hand-typed row of the same lot and expiry. They are listed separately because
they are different things — identified boxes versus an anonymous count.

**Selection is two steps:**

1. **Pick the lot.** The list shows one row per group, FEFO-ordered, with the
   total quantity.
2. **Pick the pack** — shown only when the chosen group has serialized packs. A
   list of boxes by serial; the user picks as many as the needed quantity. A
   group with no serials skips this step entirely and behaves exactly as today
   (single choice, or a quantity stepper when more than one unit is needed).

Both modals still emit `[{lot_id, quantity}]` on confirm, so the
`lot_selections` request body and the backend are untouched. For serialized
picks each entry is one `lot_id` with quantity 1; for bulk rows the current
allocation logic applies unchanged.

`LotPickerModal` (the inventory −1 button, always exactly one unit) is the same
flow with the second step reduced to a radio list of serials.

The `StockDetailPage` lot list renders one row per group. A group holding more
than one pack expands to show each box with its serial; delete acts per box.

### Undo-restore correctness

`RoutineEntryViewSet.destroy` (`views.py:401-443`) restores consumed stock by
matching `(lot_number, expiry_date)` and taking `.first()`, recreating the lot if
`delete_empty_lot` wiped it. With serialized lots this breaks in two ways:

- Several packs share the same lot+expiry, so `.first()` picks an arbitrary row
  and increments it — merging two physical boxes into one row of quantity 2.
- A recreated lot loses its serial, silently dropping duplicate protection.

Fix, inside this feature, as a direct application of the no-merge invariant:
`_lot_consumed_dict` (`models.py:157`) carries `serial_number`, and the restore
branches on it — a snapshot with a serial matches **only** that exact serial and
is recreated with it when the row is gone; a snapshot without one keeps today's
`(lot_number, expiry_date)` match but must exclude serialized rows from the
lookup, so it can never land on someone else's box. Entries written before this
change have no key — readers must tolerate its absence.

## Scope

### What is included

- `serial_number` + `raw_scan` on `StockLot`, migration, partial unique
  constraint, serializer fields, admin inline column.
- No-merge guard in `StockLotViewSet.create`: a POST carrying a serial always
  inserts a row and never absorbs into an existing lot.
- Serial carried through `_lot_consumed_dict` into `consumed_lots`, and the
  serial-aware undo restore in `RoutineEntryViewSet.destroy`.
- `utils/gs1.js` parser (AI walker, GS handling, date rules, GTIN check digit,
  Digital Link) with an exhaustive unit-test corpus of real payload shapes.
- `BarcodeScannerModal` with lazy `zxing-wasm`, torch, and the three guarded
  failure states.
- Camera button + prefill + serial chip + expired guard + duplicate-serial guard
  in the `StockDetailPage` add-lot form.
- `useCreateStockLot` sends `serial_number` and `raw_scan`.
- Lot grouping in `lotsForSelection`, the two-step (lot → pack) selection in both
  modals, and the grouped/expandable lot list in `StockDetailPage`.
- Serial shown in `HistoryEntryCard` when present.
- Runtime CacheFirst route for the `.wasm` in `sw.js`, plus a `useScannerAvailable`
  hook that hides the scan button when it cannot work.
- i18n keys in `en.json`, `es.json`, `gl.json`.
- Backend and frontend tests; MSW handlers updated.

### What is NOT included

- Any GTIN storage, product catalogue, or product resolution from the code.
- Scanning from `InventoryPage` or `StockFormPage`.
- Auto-creating a lot without confirmation, undo toast, or continuous scanning.
- EAN-13 / UPC or any non-GS1 symbology.
- A backend GS1 parser or a `/scan/` endpoint.
- Relaxing the past-expiry validation.
- A `StockItem` entity or per-unit lifecycle tracking.
- E2E coverage driving a real camera.

## Affected layers

| Layer | Impact |
|-------|--------|
| Backend (Django/DRF) | Two fields + unique constraint on `StockLot`; serializer; consumed-lot snapshot; undo-restore fix; admin; tests |
| Frontend (React/Vite) | New parser util, new scanner modal, `StockDetailPage` form changes, lot grouping across two modals and one page, mutation body, i18n, CSS, tests |
| Celery/Redis | None |
| Infrastructure (Docker) | Runtime cache route in `sw.js`; `nginx.conf` should gzip `application/wasm`. **No change to the precache glob** |
| Database (PostgreSQL) | One additive migration (two nullable/blank columns + one partial unique index). No data migration |

## Implementation order

1. **Model + migration** — `serial_number`, `raw_scan`, partial unique
   constraint. `makemigrations` + `migrate` via the dev container.
2. **Serializer + admin** — expose both fields; friendly 400 on duplicate serial
   rather than a raw `IntegrityError`; add the serial to `StockLotInline`.
3. **Consumption + undo** — `_lot_consumed_dict` carries `serial_number`;
   `RoutineEntryViewSet.destroy` matches and recreates by serial, and never
   increments a serialized row (no-merge invariant).
4. **Backend tests** — constraint, serializer validation, snapshot content, and
   the undo path with two same-lot serialized packs (the regression this fixes).
5. **`utils/gs1.js` + tests** — parser first, standalone, with the payload
   corpus. Highest-risk piece, testable with zero UI.
6. **Lot grouping + two-step selection** — `lotsForSelection` returns groups with
   `packs` / `bulk`; both modals gain the pack step; grouped list in
   `StockDetailPage`. Ships independently of the camera.
7. **`BarcodeScannerModal`** + CSS + lazy `zxing-wasm` wiring, the `sw.js`
   runtime cache route, `useScannerAvailable`, and nginx gzip.
8. **`StockDetailPage` integration** — camera button, prefill, serial chip,
   expired and duplicate guards.
9. **`useCreateStockLot`** body fields + MSW handlers.
10. **i18n** (en/es/gl) and frontend tests.

## Critical files

| File | Changes |
|------|---------|
| `backend/apps/routines/models.py` | `StockLot.serial_number` + `raw_scan` + partial unique constraint; `_lot_consumed_dict` carries the serial |
| `backend/apps/routines/migrations/00XX_*.py` | New: two columns + partial unique index |
| `backend/apps/routines/serializers.py` | `StockLotSerializer` fields + duplicate-serial validation |
| `backend/apps/routines/views.py` | `StockLotViewSet.create` — never merge into a serialized lot; `RoutineEntryViewSet.destroy` — serial-aware lot restore |
| `backend/apps/routines/admin.py` | Serial column in `StockLotInline` |
| `backend/apps/routines/tests.py` | Constraint, serializer, snapshot, undo-with-two-serialized-packs |
| `frontend/src/utils/gs1.js` | New: AI parser, date rules, check digit, Digital Link |
| `frontend/src/components/BarcodeScannerModal.jsx` + `.module.css` | New: camera + lazy WASM decoder + guarded failure states |
| `frontend/src/utils/lotsForSelection.js` | Group by `(lot_number, expiry_date)`; split each group into `packs` (serialized) and `bulk` |
| `frontend/src/components/LotSelectionModal.jsx` | Two-step selection: lot group → pack; still emits `[{lot_id, quantity}]` |
| `frontend/src/components/LotPickerModal.jsx` | Same two steps for the single-unit picker (step 2 = radio list of serials) |
| `frontend/src/pages/StockDetailPage.jsx` + `.module.css` | Camera button, prefill, serial chip, expired + duplicate guards, grouped/expandable lot list |
| `frontend/src/hooks/mutations/useCreateStockLot.js` | Send `serial_number` + `raw_scan`; include them in the optimistic temp lot |
| `frontend/src/components/HistoryEntryCard.jsx` | Render the serial when the snapshot has one |
| `frontend/src/i18n/{en,es,gl}.json` | `inventory.lotSerial`, `scan.*` (title, hint, permission/secure-context/no-camera errors, unrecognised code, duplicate serial, expired box) |
| `frontend/src/sw.js` | CacheFirst route for the decoder `.wasm` in a named cache, with a small `maxEntries` so old build hashes are evicted |
| `frontend/src/hooks/useScannerAvailable.js` | New: secure context + camera API + (reachable \|\| decoder cached) |
| `frontend/nginx.conf` | Add `application/wasm` to `gzip_types` |
| `frontend/src/test/mocks/handlers.js` | Lot payloads gain `serial_number` |
| `frontend/package.json` | `zxing-wasm` dependency |

## Risks and considerations

- **Scanning offline before the decoder has ever been fetched.** The decoder is
  not plain JavaScript: it is a separate `.wasm` binary fetched over the network
  the first time the scanner opens, and the precache glob
  (`vite.config.js:65`, `**/*.{js,css,html,ico,png,svg}`) does not match it — by
  design here, to keep the install light. Consequence: until the first online
  scan, the feature does not exist offline. Accepted — offline is for consuming
  stock, not adding it. What must **not** happen is a button that opens and then
  fails, so `useScannerAvailable` gates it. Worth an explicit test: offline +
  empty cache → no button.
- **Cache invalidation across releases.** The `.wasm` ships with a hashed
  filename, so a new app version means a new URL and a cold fetch. The route
  needs a small `maxEntries` (workbox-expiration is already a dependency) or old
  binaries accumulate in the cache forever.
- **Secure context.** `getUserMedia` requires HTTPS or localhost. Production
  (`nudge.naseira.es`) is HTTPS, but the README self-host path is plain HTTP on
  a LAN, where the camera API simply does not exist. The button must be hidden
  or disabled with an explanatory message, and the limitation documented in
  `docs/configuration.md`.
- **iOS.** No `BarcodeDetector` in WebKit, so the WASM path is the only one.
  `playsinline` and a user-gesture-initiated `play()` are mandatory or the video
  never starts.
- **Merge-on-create is the sharpest edge.** `StockLotViewSet.create` absorbing a
  new lot into an existing one is correct and desirable for hand-typed lots, and
  destructive for scanned ones: the second box of a lot would vanish into the
  first row and its serial would never be stored. It fails silently — the total
  quantity is right, so nothing looks wrong. The guard belongs in the same task
  as the field, and needs a test posting two serials of the same lot and
  asserting two rows.
- **The undo-restore bug is pre-existing but this feature makes it reachable.**
  Multiple lots sharing lot+expiry are rare when typed by hand and routine once
  scanning exists. Step 3 is not optional, and its test is the one that matters.
- **Duplicate serial across the offline queue.** The unique constraint only
  fires server-side, so a lot queued offline can fail at sync. The client-side
  check against cached lots covers the realistic case; the queue's existing error
  surface handles the rest.
- **Grouping and the pack step touch consumption paths.** `lotsForSelection`
  feeds routine logging (`DashboardPage.jsx:81`, `RoutineDetailPage.jsx:86`) and
  the inventory −1 button. A bug there means consuming from the wrong lot — or
  the wrong box — which FEFO makes hard to notice. Needs tests asserting the
  emitted `lot_selections` (which `lot_id`s, which serials), not just the totals.
  Mixed groups (scanned packs plus an older hand-typed row of the same lot and
  expiry) are the case most likely to be missed.
- **Bundle weight.** The decoder adds roughly a megabyte of WASM. Acceptable
  behind a dynamic import, but it must not be pulled into the entry chunk —
  worth asserting on the build output.
- **Coverage gate.** `vitest run --coverage` enforces a 95% global threshold and
  the tree currently sits near 93.45% on branches, so the command exits non-zero
  independently of this work. Judge by the per-file table for changed files; the
  parser should be at or near 100%.
- **`--c-accent` and `--c-radius-md` do not exist** as tokens. Use
  `--c-primary`, `--c-surface`, `--c-border` and the real radius variables.
- **E2E.** A real camera cannot be driven reliably in Playwright. Cover the
  parser and the prefill/guard logic in unit tests with the decoder module
  mocked; leave the camera itself to manual verification on a phone.

## Open design decisions

None. Ready for task breakdown.
