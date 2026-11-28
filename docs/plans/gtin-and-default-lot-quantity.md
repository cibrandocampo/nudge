# GTIN and default lot quantity on Stock, learned from the scan

## Context

`scan-lot-from-datamatrix.md` deliberately decided **not** to store the GTIN:
*"Not stored as a field and not used for anything… The full decoded string is
kept in `raw_scan` for traceability, so the option is not burned."* This plan
takes that option.

The trigger is a question with a definitive answer: **can the barcode tell us how
many units a box contains?** It cannot. Verified against three real packs
photographed from the user's own medicine cabinet and decoded with the app's own
`zxing-wasm` + `parseGs1`:

| Pack | Real units | AIs present in the symbol |
|------|-----------|---------------------------|
| `05021791007240` | **1** | `01` `17` `10` `21` `91` |
| `08470007285144` | **5** | `01` `21` `17` `10` |
| `05705244020856` | **10** | `01` `17` `10` |

Three different pack sizes, and **no field varies with them**. The only thing
that differs is the GTIN. That is not an omission by these manufacturers: GS1's
count AIs do not apply to a consumer pack — `30` is for variable-measure trade
items and `37` for logistic units (pallets, cases). Pack size is *encoded in the
identity of the product*: `08470007285144` **is** "that 5-unit presentation".

So the number of units per box is master data attached to the GTIN, obtainable
only from a product database (CIMA/AEMPS, GS1 GDSN) — and the three packs above
are from the UK, Spain and Denmark, so no single national source would even
cover them. What the app *can* do is learn it from the user, once, and reuse it
forever. That is what this feature does.

Two obstacles are in the way today:

1. **The GTIN is thrown away.** `StockDetailPage.jsx:153` only sends `raw_scan`
   when the code carries a serial: `rawScan: scanned.serialNumber ? scanned.rawScan : ''`.
   One of the three packs above (`05705244020856`, the 10-unit one) has **no**
   AI `21`, so scanning it would fill the form correctly and then discard the
   payload. That product could never learn its pack size.
2. **Even when kept, the GTIN is not queryable.** It lives embedded in a
   `TextField`, so it cannot be indexed or looked up.

## Decisions confirmed with user

| Topic | Decision |
|-------|----------|
| `raw_scan` retention | **Always saved on any scan**, not only when the code carries a serial. Either always or never — and the payload holds the GTIN, the NHRN and anything a future parser version learns to read, none of which is stored elsewhere |
| Where the GTIN lives | **On `Stock`, not `StockLot`.** It identifies the *product*; every lot of a stock shares it. Putting it on the lot would repeat one value per row |
| Where the quantity lives | **On `Stock`** too, as `default_lot_quantity` |
| What that field means | **"The quantity to prefill when adding a lot"**, not "units the manufacturer put in the box". A user preference, not a fact about the product — so the quantity the user types is legitimate evidence of it, and the field never claims more than it knows |
| Manual entry | Both fields **optional**, editable when creating and editing a product. The quantity stays optional at creation |
| When reconciliation runs | **On every lot save**, scanned or typed by hand. The default quantity is a preference about adding lots, so any lot save is evidence about it. The GTIN half only applies when there was a scan — hand entry carries no product code |
| Learning: value empty | **Assigned automatically, no prompt.** Filling a blank is never a conflict |
| Learning: value matches | Nothing happens |
| Learning: value differs | **Confirmation modal** showing current vs new, with two outcomes: update the Stock, or leave it (partial lot, one-off) |
| Granularity | **Field by field.** GTIN and default quantity each follow their own rule. A stock may have the GTIN set and the quantity blank; the first is checked, the second is filled |
| Prefill | Pack size **prefills** the quantity input, always editable, never imposed |
| Prefill scope | Add-lot form in `StockDetailPage` **and** the initial batch rows in `StockFormPage` |
| Shared stocks | **Owner only.** Originally decided as "anyone with access", then reversed during T029: `StockViewSet.get_permissions` already restricts every stock write to `IsOwner`, a boundary that predates this feature — a guest reads and consumes but never edits. Widening it was rejected. A guest still **reads** both fields, so the quantity prefill works for them; the reconciliation flow is offered to the owner only, gated on the `is_owner` field the serializer already exposes |
| Backfill | **None.** The feature is not deployed yet and no production row carries a `raw_scan`, so there is nothing to migrate and no Python GS1 parser is needed |
| Multiple presentations | Accepted and explicit: the 5-pack and the 10-pack of the same medicine are different GTINs, so alternating them raises the modal every time. Correct, if repetitive |

## Design proposal

### Data model

`Stock` gains two optional fields. No new entity, no join table:

- `gtin` — `CharField(max_length=14, blank=True)`, AI `01`. Blank for every
  hand-created stock, so existing rows stay valid.
- `default_lot_quantity` — `PositiveIntegerField(null=True, blank=True)`. Null means
  "not known yet", which is distinct from a meaningless `0`.

Both are **plain user data, not a catalogue**: no uniqueness constraint across
stocks, no foreign key, no resolution against an external service. Two stocks
may legitimately carry the same GTIN (a shared item tracked separately by two
households), and one stock's GTIN may change over time as presentations change.

`default_lot_quantity` is a **default for the quantity input**, never an accounting
input. `StockLot.quantity` remains the single source of truth, exactly as the
serial did not become a second accounting system in the previous feature.

### The reconciliation rule

On every add-lot submit, each field is compared independently:

```
new value vs stored value
  stored is blank/null  → assign it silently
  values equal          → nothing
  values differ         → confirmation modal
```

The two fields differ in where the "new" value comes from, and in when they
apply:

- `gtin` is read from the symbol (`parseGs1(raw).gtin`), so it only takes part
  when the lot came from a scan. A hand-typed lot carries no product code and
  leaves the stored GTIN alone.
- `default_lot_quantity` is **the quantity in the form at submit time**,
  whichever way it got there, and is taken at face value as what the user wants
  prefilled next time. It therefore reconciles on **every** lot save, scan or
  not.

That is why the modal is shown at **submit time**, not at scan time: the
quantity is not known until then. It lists each discrepant field with its
current and new value, and offers:

- **Update the product** — write the new values onto `Stock`, then create the lot.
- **Keep as is** — create the lot untouched, leave `Stock` alone.

Either way the lot is created. The modal never blocks the user's actual goal.

### Why not a GTIN → quantity lookup table

Considered and rejected for this scope. A separate `ProductInfo` table keyed by
GTIN would let one stock hold several presentations without prompting, and would
share knowledge across users. But:

- It is a catalogue, with all that implies: who owns a row, what happens when two
  users disagree, whether a bad value propagates to strangers.
- The prompt-on-mismatch behaviour the user asked for is explicitly *wanted* as a
  visible event, not something to engineer away.
- Promoting later is mechanical: one row per distinct `(gtin, default_lot_quantity)`
  already present on `Stock`.

### Flow

1. User opens the add-lot form. If `stock.default_lot_quantity` is set, the
   quantity input starts prefilled with it; otherwise it starts empty as today.
2. Optionally the user scans: `parseGs1` fills expiry, lot number and the serial
   chip — unchanged — and a scan additionally overrides the quantity with `1`
   only when there is no stored default.
3. User submits, having freely edited any field.
4. The client reconciles, field by field:
   - `default_lot_quantity` — always, against the quantity in the form;
   - `gtin` — only if this lot came from a scan;
   - blanks are assigned silently, equal values do nothing, differences raise
     the modal.
5. The lot is created either way. When values are to be written, a single
   `PATCH /stock/<id>/` carries them.
6. `useCreateStockLot` sends `raw_scan` **unconditionally** whenever a scan
   produced the lot.

This applies to the add-lot form in `StockDetailPage`. The initial batch rows in
`StockFormPage` are the one exception — see below.

### Product creation is exempt from the prompt

`StockFormPage` creates the stock and its first lots in one submit, and the user
has just typed both values by hand on that same screen. Prompting there would
ask them to confirm a discrepancy between two numbers they entered seconds
apart, in a form that has not been saved yet.

So at product creation: the default quantity is **assigned when left blank**
(taking the first batch row's quantity) and otherwise **left exactly as typed**,
with no modal. Reconciliation with prompting belongs to the add-lot flow, where
the stored value is genuinely pre-existing.

## Scope

### What is included

- `Stock.gtin` and `Stock.default_lot_quantity`, additive migration, serializer fields
  (writable), admin columns.
- `raw_scan` sent on every scan: drop the serial condition in
  `StockDetailPage.jsx:153`. Update the field's `help_text`, which currently says
  "kept for traceability" and is now also the source of product identity.
- Both fields editable in `StockFormPage` (create and edit), optional.
- Quantity prefill from `default_lot_quantity` in the `StockDetailPage` add-lot form
  and in the `StockFormPage` initial batch rows.
- Field-by-field reconciliation on every add-lot submit, scanned or hand-typed:
  silent assignment when blank, confirmation modal when different. The GTIN half
  runs only for scanned lots.
- New confirmation modal showing current vs new per discrepant field.
- `useUpdateStock` reused for the write; no new endpoint.
- i18n in `en.json`, `es.json`, `gl.json`.
- Backend and frontend tests; MSW handlers updated.

### What is NOT included

- Any product catalogue, GTIN registry, or shared knowledge across stocks/users.
- Resolution against CIMA/AEMPS, GS1 GDSN or any external product database.
- Backfilling GTINs from existing `raw_scan` values, or a Python GS1 parser.
- Warning that a scanned GTIN already belongs to a *different* stock
  ("this product is already in your inventory as X").
- Support for several presentations of one product without prompting.
- Parsing AI `90`–`99` (manufacturer internal data), which still lands in
  `unparsed`.
- Deriving the default quantity from any source other than what the user types.
- Any change to consumption, FEFO, lot grouping or the undo path.

## Affected layers

| Layer | Impact |
|-------|--------|
| Backend (Django/DRF) | Two optional fields on `Stock`; serializer fields + `read_only_fields` untouched for them; admin; tests |
| Frontend (React/Vite) | `StockFormPage` two inputs + batch prefill, `StockDetailPage` prefill + reconciliation + modal, new modal component, `useCreateStockLot` body, i18n, tests |
| Celery/Redis | None |
| Infrastructure (Docker) | None |
| Database (PostgreSQL) | One additive migration: two nullable/blank columns. No data migration, no index |

## Implementation order

1. **Model + migration** — `gtin`, `default_lot_quantity` on `Stock`; `raw_scan`
   `help_text` reworded. `makemigrations` + `migrate` via the dev container.
2. **Serializer + admin** — expose both as writable; validate `gtin` is 14 digits
   with a valid mod-10 check digit when non-empty, and `default_lot_quantity >= 1`.
3. **Backend tests** — field validation, partial update, a shared user writing
   the fields.
4. **`raw_scan` unconditional** — drop the serial condition; test that a code
   with no AI `21` still stores its payload. Smallest, independent step.
5. **`StockFormPage`** — two optional inputs, wired through `useCreateStock` /
   `useUpdateStock`; batch rows default their quantity.
6. **Reconciliation logic** — a pure helper (`utils/`) that takes the stored
   stock, the parsed scan and the typed quantity, and returns the list of
   discrepant fields plus the values to write. Testable with no UI.
7. **Confirmation modal** — current vs new per field, two outcomes.
8. **`StockDetailPage` integration** — prefill, call the helper on submit, show
   the modal, `PATCH` when accepted.
9. **i18n** (en/es/gl) and frontend tests; MSW handlers.

Backend first (1–4), then frontend (5–9). Step 4 ships value on its own.

## Critical files

| File | Changes |
|------|---------|
| `backend/apps/routines/models.py` | `Stock.gtin`, `Stock.default_lot_quantity`; `StockLot.raw_scan` help_text |
| `backend/apps/routines/migrations/00XX_*.py` | New: two columns on `stock` |
| `backend/apps/routines/serializers.py` | `StockSerializer` fields + GTIN check-digit and `default_lot_quantity` validation |
| `backend/apps/routines/admin.py` | Both fields in the `Stock` admin |
| `backend/apps/routines/tests.py` | Validation, partial update, shared-user write |
| `frontend/src/pages/StockFormPage.jsx` | Two optional inputs; batch rows prefill quantity |
| `frontend/src/pages/StockDetailPage.jsx` | Quantity prefill; reconciliation on submit; modal; unconditional `raw_scan` |
| `frontend/src/utils/stockScanReconcile.js` | New: pure discrepancy helper |
| `frontend/src/components/*Modal.jsx` + `.module.css` | New confirmation modal (current vs new per field) |
| `frontend/src/hooks/mutations/useCreateStockLot.js` | Unchanged contract; `raw_scan` now always populated by the caller |
| `frontend/src/i18n/{en,es,gl}.json` | Product-form labels, modal copy, per-field current/new wording |
| `frontend/src/test/mocks/handlers.js` | Stock payloads gain `gtin` and `default_lot_quantity` |

## Risks and considerations

- **A one-off quantity redefines the default.** Registering the leftovers of an
  opened box, or two boxes in one row, produces a quantity the user did not mean
  as a lasting default. The modal is exactly the guard against that, which is
  why it must name *which* value is being redefined and make "keep as is" the
  low-friction choice. The consequence of getting it wrong is mild by design —
  a prefilled number the user overwrites — because the field is a preference,
  not an accounting input.
- **Alternating presentations prompts every time.** Accepted by the user, but it
  is the behaviour most likely to be reported later as a nuisance. The escape
  hatch (a GTIN → quantity table) is documented above so the path is known.
- **Guests must not attempt the write.** Resolved in T029: only the owner may
  write these fields, because `IsOwner` already governs every stock write. The
  client has to gate the whole reconciliation on `is_owner` — firing the `PATCH`
  regardless would produce a guaranteed 403 and, offline, a queued mutation that
  can never drain. Pinned by `SharedStockProductIdentityTest`.
- **The offline queue: two mutations, one user action.** `useCreateStockLot`
  queues offline, and so does `useUpdateStock` — both are built on
  `useOfflineMutation`, so neither is lost. But they are *separate* queue
  entries with different `resourceKey`s (`stock:<id>` vs the lot's), so ordering
  between them is not guaranteed and one can fail while the other succeeds. The
  realistic bad outcome is mild — lot created, product not updated, and the next
  scan asks again — but the reconciliation must not assume the `PATCH` landed.
  Fire it and move on; never block lot creation on it.
- **`gtin` as a string, never a number.** Leading zeros are significant
  (`05705244020856`), so any numeric coercion corrupts it. The check digit is
  the cheap guard.
- **Reconciliation must be pure and unit-tested.** It is a small function with a
  combinatorial input space (each field blank / equal / different, scan present
  or not). Table-driven tests, not UI tests.
- **Coverage gate.** `vitest run --coverage` enforces 95% globally while the tree
  sits near 93.45% on branches, so the command exits non-zero regardless of this
  work. Judge by the per-file table for changed files.
- **`--c-accent` and `--c-radius-md` are not defined** as CSS tokens. Use
  `--c-primary`, `--c-surface`, `--c-border` and the real radius variables.

## Open design decisions

None. Ready for task breakdown.
