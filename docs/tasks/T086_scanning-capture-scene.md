# T086 — Scanning scene in the capture script: fake camera, generated DataMatrix, stalled decoder

## Context

GS1 scanning is the flagship feature of v2.8.0 and there is no image of it
anywhere. The capture script (`e2e/screenshots.js`) runs headless, where no
camera exists. Plan: `docs/plans/release-v2.8.1-documentation.md`, phase 2,
section "The scanning scene".

The decision taken: feed Chromium a **fake video device** showing a DataMatrix
framed in the viewfinder. The goal is explanatory — teach "point the camera at
the code on the box" — not to prove a decode happened.

**Dependencies**: None. The DataMatrix is generated from the GS1 payload the
seed already defines today (`_DEMO_GTIN`, `_gs1_payload` in
`backend/apps/core/management/commands/seed.py`), so this can be built in
parallel with T085.

## Objective

`e2e/screenshots.js` gains a scene that produces a screenshot of the scanner
modal with a live viewfinder and a DataMatrix centred in the reticle, generated
reproducibly with no binary fixture committed to the repository.

## Step 1 — Generate the DataMatrix

Add `bwip-js` as a devDependency in `e2e/package.json` (pure JS, renders
DataMatrix to PNG directly). Render the code from the **same GS1 payload the
fixture uses** — do not hand-write a second payload that can drift. Mirror the
shape produced by `_gs1_payload`: AI 01 (GTIN) + AI 17 (expiry `YYMMDD`) +
AI 10 (batch, GS-terminated) + AI 21 (serial).

Keep the payload in one exported constant at the top of the script with a
comment pointing at `seed.py` as its source of truth.

## Step 2 — Compose the frame and encode the video

The e2e image ships ffmpeg at `/usr/bin/ffmpeg` (verified) — no new tooling.

1. Compose the DataMatrix onto a plausible surface: a plain light background
   with a hint of a box edge. Not a bare code on white (reads as a test
   fixture), not a full mock product (reads as stock photography).
2. Encode to Y4M, which is what Chromium's fake capture expects:
   `ffmpeg -loop 1 -i frame.png -t 2 -pix_fmt yuv420p -f yuv4mpegpipe out.y4m`
   (adjust flags as needed; a short looping clip is enough).
3. Write both intermediates to a temp dir inside the container. **Nothing
   binary is committed** — `.gitignore` them if they land in the tree.

Ordering constraint: the `.y4m` must exist **before** `chromium.launch()`,
because the fake-device flag is a launch argument.

## Step 3 — Launch with the fake device

The script currently does a single `chromium.launch()`. Add the args there —
a fake camera present for every scene is harmless, since no other scene calls
`getUserMedia`:

```js
const browser = await chromium.launch({
  args: [
    '--use-fake-device-for-media-stream',
    `--use-file-for-fake-video-capture=${y4mPath}`,
    '--use-fake-ui-for-media-stream', // auto-grants the camera permission prompt
  ],
})
```

## Step 4 — Stop the decode from firing

A crisp valid DataMatrix decodes in milliseconds, and a successful decode
**closes the modal** and hands the payload to the form — the viewfinder shot
would never exist.

The decoder is `zxing-wasm`; its WebAssembly binary is served from a
same-origin Vite asset URL (`ZXING_WASM_URL`, from
`zxing-wasm/reader/zxing_reader.wasm?url`). Intercept it and let it hang for
the duration of the scene, using the same `context.route` technique the script
already uses for the conflict scene:

```js
const stallWasm = (route) => { /* never fulfil while the scene is open */ }
await context.route('**/*.wasm', stallWasm)
// … open the scanner, capture …
await context.unroute('**/*.wasm', stallWasm)
```

`getUserMedia` still resolves, the video still plays, the reticle still
renders; only the decode loop never arms.

**Verify on the first run**: that a pending wasm leaves the modal in its
live-viewfinder state and does **not** trip the component's `error` state
(`frontend/src/components/BarcodeScannerModal.jsx:221`), which would render an
error panel instead of the video. If it does trip, fall back to a slow
fulfilment (respond after a long delay) and capture inside that window.

## Step 5 — Capture with assertions that fail loudly

Both failure modes of this scene are silent: a premature decode photographs
whatever screen came next, and an error state photographs an error panel.
Neither throws on its own. So before the screenshot, assert:

1. The scanner dialog is visible.
2. The `<video>` element is visible and playing.
3. No error panel is present.

Only then `await screenshot(page, '<name>')`. Choose the filename to read well
in both the README and the landing carousel (e.g. `scan-lot.png`).

Reach the scanner the way a user does — from the add-lot flow on a stock detail
page — rather than by navigating to a URL, so the captured chrome is the real
one.

## Step 6 — Confirm the rest of the run still works

The new launch args and the wasm route must not disturb the other thirteen
scenes. Run the full script and confirm all scenes are produced.

## DoD — Definition of Done

1. `make screenshots` completes and writes **14** PNGs into `docs/screenshots/`.
2. The new PNG is 390×844 and shows the scanner modal with a DataMatrix inside
   the reticle — verified by eye, attached as evidence.
3. No binary video/image fixture is committed: `git status --porcelain docs/ e2e/` shows no `.y4m` or intermediate PNG.
4. The scene fails the run (non-zero exit) if the viewfinder is absent or the
   error panel appears — demonstrated by temporarily breaking the route and
   showing the script exits non-zero.
5. The other 13 scenes are still produced in the same run.
6. `e2e/package.json` declares `bwip-js`; `e2e/package-lock.json` updated.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Full run | `make screenshots 2>&1 \| tail -25` | `screenshots_run.txt` | 14 scene lines logged, exit 0 |
| 2 | The new image | Copy of the produced PNG | `scan-lot.png` | Viewfinder + DataMatrix in the reticle, no error panel |
| 3 | Dimensions | `file docs/screenshots/*.png \| grep -c "390 x 844"` | `dimensions.txt` | 14 |
| 4 | Fails loudly | Break the wasm route deliberately, re-run the scene | `fails_loudly.txt` | Non-zero exit, explicit message |
| 5 | No binaries staged | `git status --porcelain e2e/ \| grep -E '\.y4m\|frame.*png' \|\| echo CLEAN` | `no_binaries.txt` | "CLEAN" |

## Files to create/modify

| File | Action |
|------|--------|
| `e2e/screenshots.js` | MODIFY (payload constant, y4m generation, launch args, new scene) |
| `e2e/package.json` | MODIFY (`bwip-js` devDependency) |
| `e2e/package-lock.json` | MODIFY (regenerated) |
| `.gitignore` | MODIFY (only if intermediates land in the tree) |
| `Makefile` | MODIFY (only if the scene needs a new env var) |

---

## Execution evidence

**Date**: 2026-08-09
**Modified files**:
- `e2e/package.json` — `bwip-js@~4.7` devDependency
- `e2e/package-lock.json` — regenerated
- `e2e/screenshots.js` — GS1 payload constant mirroring `seed.py`,
  `buildFakeCameraVideo()` (bwip-js → ffmpeg → Y4M), fake-camera launch args,
  and the `scan-lot` scene with its guards

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | `make screenshots` writes 14 PNGs | `evidence/T086/screenshots_run.txt` | PASS — 14 scenes logged, exit 0 |
| 2 | New PNG shows the viewfinder with the code in the reticle | `evidence/T086/scan-lot.png` | PASS — reviewed by eye |
| 3 | All 14 are 390×844 | `evidence/T086/dimensions.txt` | PASS — 14/14 |
| 4 | Scene fails loudly without the hold | `evidence/T086/fails_loudly.txt` | PASS — exit 1, explicit message, **no image written** |
| 5 | Other 13 scenes still produced | `evidence/T086/screenshots_run.txt` | PASS |
| 6 | `bwip-js` declared and locked | `git diff e2e/package.json e2e/package-lock.json` | PASS |
| 7 | No binary fixture in the tree | `evidence/T086/no_binaries.txt` | PASS — CLEAN |

### Design decisions

- **Hold the wasm open rather than abort it.** Both keep the decoder from
  firing, but an abort is swallowed as "this frame did not decode" and the loop
  simply retries every 150 ms — one stalled request is quieter than seven a
  second for the same result. The hold is released explicitly at the end of the
  scene so the route handler never dangles.
- **The `screenshot()` helper is bypassed for this scene.** It waits for
  `networkidle`, which can never arrive while a request is deliberately held
  open. The scene settles and shoots inline instead; the helper carries a
  comment saying so.
- **The frame is composed with ffmpeg filters, not an image library.** A
  `drawbox` panel plus two bars standing in for print gives "a code on a box"
  without another dependency, and no font file is needed (`drawtext` would have
  required one).
- **The video is 4:3 (640×480).** It matches the aspect the modal asks the
  camera for, so the square centre crop the decoder takes is the same shape a
  real phone would hand it — and the code sits dead centre, which is both where
  the reticle frames it and where the crop looks.

### Two problems found and fixed during execution

1. **The scan button was unreachable.** `AddLotForm` is collapsed behind an
   "Add batch" toggle (`add-lot-toggle`), so `scan-lot` does not exist until it
   is opened. The first run timed out waiting for a button that was never going
   to render. The scene now opens the form the way a user does.
2. **The original guards would have shipped a wrong image.** They asserted the
   viewfinder as the modal opened, then `capture()` waited 400 ms before
   shooting — long enough for a decode to close the modal in between, producing
   a screenshot of the form behind it with a green run. Found while building the
   DoD-4 demonstration. The scene now re-asserts immediately before the shot;
   the demonstration confirms the run exits 1 and writes nothing.
