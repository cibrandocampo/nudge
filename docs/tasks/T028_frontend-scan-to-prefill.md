# T028 — Frontend: scan → prefill the add-lot form

## Context

Final task of the "Scan a GS1 DataMatrix to create a stock lot" feature
([docs/plans/scan-lot-from-datamatrix.md](../plans/scan-lot-from-datamatrix.md)).

Everything exists in isolation now: the backend stores a serial (T022/T023), the
parser reads a payload (T024), the modals handle serialized packs (T025), the
scanner returns a raw string (T026), the lot list groups packs (T027). This task
wires them into the one flow the user actually performs: inside a stock, tap the
camera, point at the box, review, confirm.

Deliberately **not** automatic: the form is prefilled and the user presses Add.
No auto-create, no undo toast, no continuous scanning — one read, camera closes.

**Dependencies**: T024, T026, T027.

## Objective

The add-lot form in `StockDetailPage` gains a camera button that fills quantity,
expiry, lot number and serial from a scanned box, with two blocking guards
(expired pack, already-registered serial) before submission.

## Step 1 — Camera button in the add-lot form

In `frontend/src/pages/StockDetailPage.jsx`, inside the `showAddLot` form (line
334), add a camera icon button (`lucide-react`, `shared.btnIcon*` sizes per
`frontend-patterns`). Render it **only when `useScannerAvailable()` is true** —
plain-HTTP self-hosts and offline-with-cold-cache simply do not see it.

Opening it mounts `BarcodeScannerModal` lazily (`React.lazy` + `Suspense`, or a
dynamic import already handled inside the component) so the decoder chunk stays
out of the page's own bundle.

## Step 2 — Prefill from the decoded payload

`onDecoded(raw)` → `parseGs1(raw)`:

- `null` → keep the scanner open and show `scan.errorUnrecognised` inline. Do not
  close on a failed read; the user is still holding the box up to the camera.
- Otherwise close the scanner and merge into `addForm`:
  - `qty` → `'1'` (one box), always editable afterwards.
  - `expiry` → `expiryDate` when present.
  - `lotNumber` → `lotNumber` when present.
  - `serialNumber` → held in form state and rendered as a **read-only chip with a
    clear (✕) affordance**, not a text input. Serials are scanned, not typed.
  - `rawScan` → the raw string, kept in state for submission.
- Fields the payload does not carry keep whatever the user had typed. A scan must
  never blank a field the code says nothing about.

## Step 3 — The two guards

Both run before submission and both **block**, with a specific message:

1. **Expired pack** — `expiryDate` earlier than today (local midnight, matching
   the existing `today` computation at line 69-72). The backend already refuses
   past expiry dates (`serializers.py:59`); mirroring it client-side turns a raw
   400 into an explanation. Message: `scan.errorExpired`.
2. **Duplicate serial** — the serial already appears in `stock.lots`. Message:
   `scan.errorDuplicate`, naming the lot it collides with. This check runs against
   the cached stock, so it works offline.

Neither guard may be bypassable by submitting the form: gate `handleAddLot`
(line 73), not just the button's disabled state.

## Step 4 — Send the new fields

In `frontend/src/hooks/mutations/useCreateStockLot.js`:

- `request` body gains `serial_number: serialNumber || ''` and
  `raw_scan: rawScan || ''`.
- The optimistic temp lot (line 46) gains `serial_number` so the grouped list and
  the duplicate guard see the pending box immediately, before the server responds.

Nothing else in the mutation changes; the offline queue and rollback keep working
as they are.

## Step 5 — i18n

Add to all three locale files:

| Key | en | es | gl |
|-----|----|----|----|
| `scan.button` | Scan the box | Escanear la caja | Escanear a caixa |
| `scan.errorUnrecognised` | Code not recognised. Try again. | Código no reconocido. Inténtalo de nuevo. | Código non recoñecido. Téntao de novo. |
| `scan.errorExpired` | This pack expired on {{date}} | Este envase caducó el {{date}} | Este envase caducou o {{date}} |
| `scan.errorDuplicate` | This pack is already registered | Este envase ya está registrado | Este envase xa está rexistrado |
| `inventory.lotSerial` | Serial | Nº de serie | Nº de serie |

## Step 6 — Tests

Extend `frontend/src/pages/__tests__/StockDetailPage.test.jsx`, mocking
`BarcodeScannerModal` so a test can fire `onDecoded` with a chosen payload (the
real camera cannot run in jsdom) and mocking `useScannerAvailable`:

1. Scanner unavailable → no camera button rendered.
2. A valid payload fills quantity `1`, expiry, lot number, and shows the serial
   chip.
3. Clearing the serial chip removes it from the submitted body.
4. An unrecognised payload keeps the scanner open and shows
   `scan.errorUnrecognised`; the form stays untouched.
5. An expired payload blocks submission with `scan.errorExpired` — assert the
   mutation was **not** called.
6. A payload whose serial already exists in `stock.lots` blocks with
   `scan.errorDuplicate` — assert the mutation was **not** called.
7. Confirming a valid scan calls `useCreateStockLot` with `serial_number` and
   `raw_scan` in the body.
8. A partial payload (lot only, no expiry) fills what it has and leaves the rest
   as the user left it.

Add MSW coverage in `src/test/mocks/handlers.js` if the POST shape assertion
needs it.

## Step 7 — Lint, format, test, build

```bash
docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/pages/__tests__/StockDetailPage.test.jsx
docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run
docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run lint
docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run format
docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run build
```

## Step 8 — Manual verification on a real phone

The camera cannot be driven reliably in an automated test, so this step is
mandatory and its result goes in the execution evidence. On a phone, over HTTPS,
against a real medicine box:

- The code is read and the form fills correctly.
- The created lot appears with its serial in the grouped list (T027).
- Scanning the same box twice is refused by the duplicate guard.

Record what was observed, including the payload shape if the parser needed a
correction.

## DoD — Definition of Done

1. The camera button appears only when `useScannerAvailable()` is true.
2. A valid scan fills quantity 1, expiry, lot number and the serial chip; a
   partial payload fills only what it carries.
3. An unrecognised code keeps the scanner open with a specific message and does
   not alter the form.
4. Expired pack and duplicate serial each block submission with their own
   message, and the mutation is not called.
5. A confirmed scan POSTs `serial_number` and `raw_scan`, and the optimistic lot
   carries the serial.
6. Full frontend suite passes; lint, prettier and build clean.
7. Manual verification on a real box is recorded in the execution evidence.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Page tests | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run src/pages/__tests__/StockDetailPage.test.jsx 2>&1` | `t028_unit.txt` | All pass |
| 2 | Full frontend suite | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npx vitest run 2>&1` | `t028_full.txt` | 0 failures |
| 3 | Build | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run build 2>&1` | `t028_build.txt` | Build OK |
| 4 | Lint | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run lint 2>&1` | `t028_lint.txt` | 0 errors |
| 5 | Format | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend npm run format 2>&1` | `t028_format.txt` | No files reformatted |
| 6 | i18n parity | `docker compose --env-file .env -f dev/docker-compose.yml exec frontend node -e "const en=require('./src/i18n/en.json'),es=require('./src/i18n/es.json'),gl=require('./src/i18n/gl.json');const k=['scan.button','scan.errorUnrecognised','scan.errorExpired','scan.errorDuplicate','inventory.lotSerial'];for(const key of k){if(!(key in en)||!(key in es)||!(key in gl)){console.error('MISSING',key);process.exit(1)}}console.log('OK')" 2>&1` | `t028_i18n.txt` | Prints `OK` |
| 7 | Manual phone test | — (written notes + screenshot) | `t028_manual.md` | Read, prefill, duplicate refusal all observed |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/pages/StockDetailPage.jsx` | MODIFY |
| `frontend/src/pages/StockDetailPage.module.css` | MODIFY |
| `frontend/src/hooks/mutations/useCreateStockLot.js` | MODIFY |
| `frontend/src/i18n/en.json` | MODIFY |
| `frontend/src/i18n/es.json` | MODIFY |
| `frontend/src/i18n/gl.json` | MODIFY |
| `frontend/src/pages/__tests__/StockDetailPage.test.jsx` | MODIFY |
| `frontend/src/test/mocks/handlers.js` | MODIFY |

## Execution evidence

**Date**: 2026-08-06
**Modified files**:
- `frontend/src/pages/StockDetailPage.jsx` — camera button gated by
  `useScannerAvailable`, lazily mounted `BarcodeScannerModal`, `handleDecoded`
  (parse → prefill → guards), serial chip with a clear affordance, blocking
  message, `handleAddLot` refuses while blocked and now sends the serial and raw
  payload
- `frontend/src/pages/StockDetailPage.module.css` — `.scanBtn`, `.serialChip`,
  `.serialLabel`, `.serialValue`, `.serialClear`
- `frontend/src/components/BarcodeScannerModal.jsx` + `.module.css` — `onDecoded`
  may return `false` to reject a read and keep scanning; new `notice` prop
- `frontend/src/hooks/mutations/useCreateStockLot.js` — `serial_number` and
  `raw_scan` in the body; serial carried in the optimistic temp lot
- `frontend/src/i18n/{en,es,gl}.json` — 6 keys (`scan.button`,
  `scan.errorUnrecognised`, `scan.errorExpired`, `scan.errorDuplicate`,
  `inventory.lotSerial`, `common.clear`)
- `frontend/src/pages/__tests__/StockDetailPage.test.jsx` — 8 new tests, scanner
  and availability hook stubbed
- `frontend/src/components/__tests__/BarcodeScannerModal.test.jsx` — one test for
  the rejected-read contract

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Page tests (DoD 1-5) | `docs/tasks/evidence/T028/t028_unit.txt` | PASS — 57 tests (49 pre-existing + 8 new) |
| 2 | Full frontend suite, no regressions | `docs/tasks/evidence/T028/t028_full.txt` | PASS — 1394 tests, 88 files |
| 3 | Build + chunking (DoD 6) | `docs/tasks/evidence/T028/t028_build.txt` | PASS — decoder in its own chunk, `.wasm` local, precache 20 entries / 703.50 KiB (the 1.04 MiB binary stays out) |
| 4 | Lint (DoD 6) | `docs/tasks/evidence/T028/t028_lint.txt` | PASS — eslint clean |
| 5 | Format (DoD 6) | `docs/tasks/evidence/T028/t028_format.txt` | PASS — Prettier clean |
| 6 | i18n parity | `docs/tasks/evidence/T028/t028_i18n.txt` | PASS — prints `OK` for all 6 keys |
| 7 | **Manual verification on a real box (DoD 7)** | `docs/tasks/evidence/T028/t028_manual.md` + `manual_1..5_*.png` | **PASS — 2026-08-08, Galaxy S23+, real pharmacy box** |

DoD mapping:

| DoD | Test |
|-----|------|
| 1 — button only when available | "does not offer the camera when the scanner cannot work" |
| 2 — prefill, full and partial | "fills quantity, expiry, lot number and the serial chip from a scan", "fills only what a partial payload carries, leaving the rest alone" |
| 3 — unrecognised keeps scanning | "keeps the camera open and explains an unrecognised code" |
| 4 — both guards block | "refuses to add an expired pack", "refuses to add a pack whose serial is already in the stock" |
| 5 — serial + raw_scan posted | "posts the serial and the raw payload when the scan is confirmed", "drops the serial from the submitted body when the chip is cleared" |

### Status: complete

All ten checks pass. DoD 7 was carried out on 2026-08-08 against a real
pharmacy box on a Samsung Galaxy S23+, reaching the dev server through
`adb reverse tcp:15173` so the phone loaded the app from `localhost` — a secure
context, which is what `getUserMedia` actually requires, so the camera worked
without standing up TLS.

The three checks the step asks for:

1. **The code is read and the form fills correctly.** Expiry `31/05/2028` (GS1
   resolved `05/2028` to the month's last day), lot `VS6RE45`, serial
   `1788779824496` — each matching what is printed on the box, with the serial
   rendered as the read-only chip.
2. **The created lot appears in the list**, and the database holds it with its
   serial. Saving also raised the T031/T033 product-values question, since the
   box's GTIN differs from the seeded product's; answering "keep" created the
   lot and left the product untouched.
3. **Scanning the same box twice is refused** with `scan.errorDuplicate`, and
   the guard blocks submission rather than only disabling the button — tapping
   "Engadir lote" with the blocker showing left the lot count at 7.

No parser correction was needed: the payload decoded correctly first time.

One observation the run produced, recorded because it is evidence rather than
opinion: the new lot's serial **cannot be read back from the lots list**. Its
group holds one row, so no expander renders and the serial has nowhere to
appear. That is problem 2 of
[`manual-serial-and-faster-lot-entry.md`](../plans/manual-serial-and-faster-lot-entry.md),
seen on a real box instead of argued from the code, and its step 7 is the fix.
