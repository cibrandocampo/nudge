# Add lot: choose scan or manual up front

## Context

Adding a lot from the stock detail page (`StockDetailPage` → `AddLotForm`)
starts from a single small "Añadir lote" button. Pressing it unfolds the whole
form — quantity, expiry, "Más campos", three action buttons — with a "Escanear
la caja" button on top of it.

Two problems with that:

1. **Scanning costs two taps and a detour.** Someone holding a box has to open
   the form, look past fields they will not type, and press scan. The camera,
   which is what they wanted, is the second step instead of the first.
2. **"Guardar y añadir otro" is not understood.** It was introduced by
   `manual-serial-and-faster-lot-entry.md` (save and keep the form open, values
   cleared). In practice the third button next to Cancel and Save reads as
   noise, and the user prefers the form to simply close after saving.

The fix is to ask *how* before showing *what*: two equal buttons — automatic
(scan) and manual — and a form that only appears once the choice is made.

## Decisions confirmed with user

| Topic | Decision |
|-------|----------|
| Entry point | The single "Añadir lote" toggle is replaced by **two buttons of equal visual weight**, under a "Añadir lote" heading |
| Labels | **QR icon + "Automático"** and **pencil icon + "Manual"** |
| Visual hierarchy | **Same weight always.** No emphasis based on GTIN or any other product property |
| Automático | Opens the camera **directly**. A successful read shows the form **prefilled** (only the fields the code filled are revealed, as today) with **Cancel + Guardar**. Cancelling the camera returns to the two buttons |
| Manual | Shows the basic fields (quantity, expiry), the existing **"Más campos"** control, and **Cancel + Guardar** |
| After saving | The form **closes** and the user stays on the product detail page, back at the two buttons |
| "Guardar y añadir otro" | **Removed** — reverses the decision in `manual-serial-and-faster-lot-entry.md` |
| Scan button inside the manual form | **Removed.** The mode is chosen before the form opens |
| Scanner failure | The scanner modal offers a **"switch to manual"** button that closes the camera and opens the manual form |
| Reuse of earlier decisions | Unchanged from `scan-lot-from-datamatrix.md`: one read then the camera closes (no continuous scanning); a read prefills and the user confirms (no auto-create) |

## Design proposal

### Three states instead of two

`AddLotForm` today has `open: boolean` plus `scannerOpen: boolean`. It becomes
a single `mode`:

| `mode` | What is on screen |
|--------|-------------------|
| `closed` | Heading "Añadir lote" + the two buttons (or one, see below) |
| `scanning` | The two buttons stay behind the `BarcodeScannerModal` |
| `form` | The form: quantity, expiry, folded fields + "Más campos", blockers, Cancel + Guardar |

Transitions:

```
closed ──Automático──▶ scanning ──read accepted──▶ form (prefilled)
   ▲                      │  └──close / Esc──────▶ closed
   │                      └──"switch to manual"──▶ form (empty)
   ├──────Manual──────────────────────────────────▶ form (empty)
   └──── Cancel / save resolved ◀──────────────────  form
```

A rejected save keeps `mode === 'form'` with every value in place — the
existing promise contract (`onSubmit` resolves → close, rejects → keep) is
unchanged, only the "keep open after success" branch disappears.

The prefilled form after a scan is the **same form** as manual. There is no
separate "review" component: the only difference is which fields arrive filled
and revealed, which `handleDecoded` already does today. That keeps every rule
of the current form (expiry/duplicate blockers, expiry inheritance from a picked
batch, quantity default, disclosure) in one place.

### When the scanner is not available

`useScannerAvailable()` already hides scanning when there is no secure context,
no camera API, or the app is offline with no cached decoder. In that case only
the **Manual** button is rendered under the heading — same component, the
automatic button is simply absent.

That hook has one false positive that becomes much more visible now that
"Automático" is a first-class button: a desktop browser exposes
`getUserMedia` even with **no camera attached**, so the button appears and then
fails with "No se ha encontrado ninguna cámara". The hook gains a fourth
condition: `navigator.mediaDevices.enumerateDevices()` lists at least one
`videoinput`. Device *kinds* are available without camera permission (only the
labels are withheld), so this does not trigger a permission prompt. If
`enumerateDevices` is missing or throws, the hook keeps today's behaviour
(assume a camera may exist) rather than hiding the feature.

### Scanner fallback to manual

`BarcodeScannerModal` gets an optional `onManual` prop. When provided, a
secondary "Introducir a mano" button is rendered:

- under the error message (`permission`, `noCamera`, `busy`, `decoder`,
  `insecure`) — the camera will not work, so this is the way forward;
- under the hint/notice while the camera is live — for a scratched code, a
  print the decoder cannot read, or a product with no code after all.

Pressing it closes the modal and opens the manual form **empty**: a rejected
read never writes to the form (`handleDecoded` returns `false` before touching
state), so there is nothing to carry over.

The prop is optional so the modal keeps no knowledge of `AddLotForm`; today it
has a single caller.

### Save button

The submit button is labelled **"Guardar"** (`common.save`) instead of today's
"Añadir lote", which now names the section heading. While saving it shows
"Añadiendo…" (`inventory.adding`) as today.

### Offline

Unchanged in substance: while the server is unreachable both buttons render
disabled (`aria-disabled` + the `.disabled` look) and pressing either shows the
`offline.pageUnavailable` toast, exactly as the current toggle does.

### Icons

The sprite (`src/assets/icons.svg`) already has `pencil`. It has **no QR
icon**: add lucide's `qr-code` as `i-qr-code`, following the existing symbol
format. `scan-line` stays for the scanner modal.

## Scope

### What is included
- `AddLotForm`: `mode` state machine, two-button entry, removal of the in-form
  scan button and of "Guardar y añadir otro" (`keepOpenRef`, `add-and-another`),
  submit relabelled "Guardar"
- `BarcodeScannerModal`: optional `onManual` fallback button
- `useScannerAvailable`: `videoinput` presence check
- `i-qr-code` symbol in the sprite
- i18n in `en`, `es`, `gl`: new keys for the two buttons and the fallback;
  `inventory.addAndAnother` and `scan.button` deleted (both become unused)
- CSS for the two-button row (equal width side by side, readable at 375px)
- Unit tests (`AddLotForm`, `BarcodeScannerModal`, `useScannerAvailable`,
  `StockDetailPage`) and the E2E helper + spec that drive the form

### What is NOT included
- `StockFormPage` (product creation with initial batches). It has its own
  per-row form and no scanner entry point; untouched
- Continuous / multi-box scanning — still out, per `scan-lot-from-datamatrix.md`
- Any backend change
- Re-scanning from inside the prefilled form. A misread is corrected by editing
  the field, or by Cancel → Automático again

## Affected layers

| Layer | Impact |
|-------|--------|
| Backend (Django/DRF) | None |
| Frontend (React/Vite) | `AddLotForm` + its CSS module, `BarcodeScannerModal`, `useScannerAvailable`, icon sprite, i18n ×3, unit tests |
| Celery/Redis | None |
| Infrastructure (Docker) | None |
| Database (PostgreSQL) | None |
| E2E | `helpers/stocks.js` (`addLot`), `inventory.spec.js` |

## Implementation order

1. Sprite: add `i-qr-code`.
2. `useScannerAvailable`: `videoinput` check, with tests (present, absent,
   `enumerateDevices` missing/throwing).
3. `BarcodeScannerModal`: `onManual` prop and button in both the error and the
   live states, with tests (rendered only when provided; calls `onManual`).
4. `AddLotForm`: `mode` state, two-button entry, scan-first flow, removals,
   "Guardar" label; i18n ×3 (add new keys, delete the two unused ones); CSS.
5. Unit tests: rewrite the `AddLotForm` suite around the new entry (manual
   path, scan path, cancel from camera, fallback, no-scanner single button,
   offline), drop the save-and-add-another cases, update `StockDetailPage`
   tests.
6. E2E: `addLot` helper clicks Manual and saves with "Save"; update
   `inventory.spec.js`; full `chromium-dev` suite ×3 without retries.
7. Screenshots: regenerate any of the 14 that show the lots card
   (`make screenshots`, diff by md5 per MEMORY).

## Critical files

| File | Changes |
|------|---------|
| `frontend/src/components/AddLotForm.jsx` | `open` + `scannerOpen` → `mode`; closed state renders heading + two buttons; Automático goes straight to the scanner; scan button inside the form removed; `keepOpenRef` and the `add-and-another` button removed; submit labelled `common.save`; `onManual` passed to the modal |
| `frontend/src/components/AddLotForm.module.css` | Two-button row and heading replace `.addLotToggle`; `.scanBtn` removed |
| `frontend/src/components/BarcodeScannerModal.jsx` | Optional `onManual`; secondary button in the error and live branches |
| `frontend/src/hooks/useScannerAvailable.js` | `enumerateDevices` → at least one `videoinput` |
| `frontend/src/assets/icons.svg` | `i-qr-code` symbol |
| `frontend/src/i18n/{en,es,gl}.json` | New: heading reuse of `inventory.addLot`, `inventory.addLotScan` ("Automático"), `inventory.addLotManual` ("Manual"), `scan.manualFallback` ("Introducir a mano"). Deleted: `inventory.addAndAnother`, `scan.button` |
| `frontend/src/components/__tests__/AddLotForm.test.jsx` | Entry and flow rewritten; save-and-add-another cases removed |
| `frontend/src/components/__tests__/BarcodeScannerModal.test.jsx` | `onManual` cases |
| `frontend/src/hooks/__tests__/useScannerAvailable.test.jsx` | `videoinput` cases |
| `frontend/src/pages/__tests__/StockDetailPage.test.jsx` | `add-lot-toggle` → `add-lot-manual`; "Add batch" submit → "Save" |
| `e2e/tests/helpers/stocks.js` | `addLot` presses Manual, submits with "Save" |
| `e2e/tests/inventory.spec.js` | Same locators (lines 38, 79, 81) |

New testids: `add-lot-scan`, `add-lot-manual`, `scan-manual-fallback`.
Removed: `add-lot-toggle`, `scan-lot`, `add-and-another`.

## Risks and considerations

- **"Automático" does not say "camera".** The label was chosen by the user; the
  QR icon and the "Añadir lote" heading carry the meaning. Worth a look on a
  real phone once built — if it reads ambiguously, the cheap fix is the label,
  not the flow.
- **Form shape change → E2E.** MEMORY: T049 broke two specs by changing the form
  without running E2E. `addLot` is the single place that drives this form, and
  CI does not run E2E, so the suite has to be run locally (×3, no retries).
- **Coverage gates.** Frontend branches gate at 93. Removing the
  save-and-add-another branch and the in-form scan button removes covered
  branches too; the new `mode` transitions and the fallback must be covered so
  the number does not drop.
- **`enumerateDevices` across browsers.** Before permission, Chromium and
  Firefox list device kinds with blank labels; Safari lists a placeholder per
  kind when a device exists. The fallback for a missing/throwing API is "assume
  available", so the worst case is today's behaviour, never a hidden scanner on
  a phone that has one.
- **Lazy decoder load.** Automático now opens the modal on the first tap, so
  the `lazy()` chunk and the ~1 MB WASM start loading at that moment, as they
  do today when the in-form scan button is pressed. No change in cost, only in
  when the user meets the `Suspense` fallback (`null`). Worth checking the
  first open on a slow connection does not look like a dead button.
- **Decision reversal is documented**: `manual-serial-and-faster-lot-entry.md`
  keeps its history; this plan supersedes its "Third form action" and "What
  carries over to the next lot" rows.

## Open design decisions

None.
