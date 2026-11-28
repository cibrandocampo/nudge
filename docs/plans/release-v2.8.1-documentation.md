# Release v2.8.1 — documentation parity

## Context

`v2.8.0` (2026-08-07) shipped the flagship GS1 feature: scan the DataMatrix on
a medicine box to add a stock lot, with serial-level pack tracking and a
per-stock GTIN (PR #74). **Neither the README nor the landing mentions it.** A
grep for `scan|barcode|gs1|serial|gtin|datamatrix` across `README.md` and
`site/src/` returns nothing.

The visual assets have drifted too. Twelve of the thirteen PNGs in
`docs/screenshots/` are dated 2026-07-25 — the `v2.7.0` era, before scanning
existed. Since then two refactors landed on `main` that touch what those
images show: #75 extracted the stock-detail components and unified the lot
consumption flow, #76 split `shared.module.css` by role.

This release closes that gap. It ships **no product code** — only documentation,
regenerated screenshots and whatever seed work is needed to make those
screenshots representative.

## Decisions confirmed with user

| Topic | Decision |
|-------|----------|
| Release scope | Documentation only, on top of what is already in `main`. Update docs → open PR → approve → merge → tag **v2.8.1** → cut the GitHub release |
| Unmerged feature branch | `feat/manual-serial-and-faster-lot-entry` (58c033c, series T047–T053) stays **out** of this release. It is a feature and belongs in a minor bump, not a patch |
| Screenshots | Regenerate **all thirteen**, but only after auditing that the seed fixture covers every scenario currently in `main` |
| Capture method | Extend the existing Playwright script (`e2e/screenshots.js`, driven by `make screenshots`) rather than capturing by hand |
| Landing depth for scanning | A feature card plus one screenshot in the carousel. No new narrative section |
| Scanning screenshot | Fake video device showing a DataMatrix framed in the viewfinder. The goal is **explanatory rather than literal**: the image must teach "point the camera at the code on the box", not prove a decode happened |

## Design proposal

### The constraint that governs everything: capture from `main`

Screenshots must be produced from a tree that contains **only what v2.8.1
ships**. The unmerged serial branch changes the add-lot form's shape — T049 put
the lot number and serial behind a `+ campos` disclosure, T048 turned the serial
into a typeable field, T051 added "save and add another". Capturing while that
branch is checked out would publish a UI that the released image does not have.

Practical rule for the whole plan: the working branch is cut from `main`, and
`make screenshots` runs against a dev stack built from that branch.

### Phase 1 — Seed audit

The fixture is already rich. Its docstring claims coverage of GS1-serialised
packs beside anonymous counts, a scanned pack whose code carries no serial,
consumed-lot snapshots in three shapes (with serial, without, pre-serial
legacy), and product identity fully/half/unknown. The audit is a verification
pass, not a rewrite:

1. Enumerate the user-visible states of the features in `main` — scanning,
   serial pills, GTIN, default lot quantity, per-user stock groups, interval
   phases, direct consumption, expiry severities.
2. For each, confirm the seed produces at least one instance **visible from the
   UI**, not merely present in the database. A row that exists but never renders
   is not screenshot material.
3. Patch the seed only where a gap is found, keeping its two existing
   properties: deterministic (`now()` minus fixed offsets, never wall-clock)
   and readable as a real person's life rather than a QA matrix.

Deliverable: either a seed patch, or a written "no changes needed" with the
checklist that proves it.

### Phase 2 — Extend the capture script

`e2e/screenshots.js` already captures thirteen scenes in one run at 390×844
with `locale: 'en-US'`. New scenes to add:

- **The scan in progress.** The asset that carries the feature: the scanner
  modal open, live viewfinder, a DataMatrix framed inside the reticle. Design
  detailed in "The scanning scene" below.
- **Serial-aware stock detail.** Scene 8 currently targets `Hidroferol drops`.
  If that stock has no serialised packs after the audit, point the scene at one
  that does — the serial pill is the whole visual argument for pack-level
  tracking.

Everything else stays as is: the script's structure, the fresh-context trick for
maria, and the dev-only reachability hooks the offline and conflict scenes rely
on.

#### The scanning scene

Four pieces, all verified against the current code:

**1. Feed a fake camera.** Chromium takes
`--use-fake-device-for-media-stream` plus
`--use-file-for-fake-video-capture=<file.y4m>`, passed through
`chromium.launch({ args })`. The scanner calls `getUserMedia` normally and
never knows the difference.

**2. Build the frame at capture time, not in git.** The e2e image ships
ffmpeg at `/usr/bin/ffmpeg` (verified), so the pipeline is:
generate a DataMatrix from the seed's own GS1 payload → compose it onto a
plausible box-surface background → `ffmpeg -i frame.png … out.y4m`. Nothing
binary enters the repository, and the code in the picture can never drift from
the payload the fixture uses. `bwip-js` is the natural generator — pure JS, one
devDependency in `e2e/package.json`, renders DataMatrix directly.

**3. Stop the decode from firing.** This is the non-obvious part. A crisp,
valid DataMatrix *will* be decoded within milliseconds, and a successful decode
closes the modal and hands the payload back to the form — the viewfinder shot
would never happen. The decoder is `zxing-wasm`, and its WebAssembly binary is
served from a same-origin Vite asset URL (`ZXING_WASM_URL`, emitted by
`zxing-wasm/reader/zxing_reader.wasm?url`). So: `context.route()` the `.wasm`
request and let it hang for the duration of the scene. `getUserMedia` still
resolves, the video still plays, the reticle still renders — the decode loop
simply never arms. The script already uses `context.route` for the conflict
scene, so this introduces no new technique.

To verify during implementation: that a pending wasm leaves the modal in its
live-viewfinder state and does **not** trip the component's `error` state
(`BarcodeScannerModal.jsx:221`), which would render an error panel instead of
the video. If it does, the fallback is to stall the request with a slow
fulfilment rather than an indefinite hang, capturing inside that window.

**4. Composition.** The decoder reads only a centre square crop of the video,
so the DataMatrix must sit centred to look right inside the reticle — which is
also exactly where the explanatory value is. Frame the code as if the phone
were held over a medicine box: code sharp, a hint of packaging around it.

### Phase 3 — Regenerate

`make screenshots` against the dev stack: it seeds, builds the e2e image, runs
the script at `http://localhost:15173` and copies the PNGs into
`docs/screenshots/`. Requires `DEMO_USERS_PASSWORD` exported and the dev
compose up. Review every image before staging — a broken scene fails loudly,
but a *wrong* scene (empty state, stale data, a modal caught mid-animation)
does not.

### Phase 4 — README

The README deliberately delegates the product tour to the landing and keeps
itself technical. Changes stay in that spirit:

- Introduce scanning where the reader meets the product. Today the intro jumps
  from the tagline to the two inline screenshots; scanning deserves a line.
- Reconsider which two screenshots are inline. `dashboard` earns its place; the
  second slot is currently `lot-selection` and is a candidate for the scanning
  asset, which is the more distinctive capability.
- Refresh the *Demo seed* section if phase 1 changed the fixture — it documents
  the three users and the shape of the data, and it already claims the fixture
  feeds "the public screenshots pipeline".
- Verify the version badges still match reality (Python 3.13, Django 5.2,
  React 19.2, Vite 8.1).

### Phase 5 — Landing

Two edits in `site/src/pages/index.astro`, both to existing arrays:

- A card in `features` for scanning, in the voice of its neighbours.
- An entry in `screenshots` pointing at the new PNG, with caption and alt text.
  Alt text is content here, not an afterthought: the carousel is the only place
  a screen reader learns what the app looks like.

No new component. `site/scripts/copy-screenshots.mjs` mirrors
`docs/screenshots/` into `site/public/screenshots/` on prebuild and prunes
stale files, so nothing else needs touching. Build with `npm run build`
(copy-screenshots → `astro check` → `astro build`) in a `node:24-alpine`
one-off; the site is not part of the dev compose.

### Phase 6 — Ship

1. PR from the working branch to `main`, review, merge.
2. `site-deploy.yml` fires on the merge and republishes
   <https://nudge.cibran.es/> automatically — no manual deploy step.
3. Tag `v2.8.1` and cut the GitHub release. CI publishes the Docker images
   under `stable` and `v2.8.1`.
4. Release notes frame it honestly: documentation and screenshots catching up
   with the scanning feature delivered in v2.8.0, no behaviour change.

## Scope

### What is included

- Seed audit, plus a patch if the audit finds a gap.
- New capture scenes in `e2e/screenshots.js` and regeneration of all thirteen
  existing PNGs.
- README updates for scanning and any seed change.
- Landing feature card and carousel entry.
- Tag and release for v2.8.1.

### What is NOT included

- Merging `feat/manual-serial-and-faster-lot-entry`. It ships in the next minor.
- Any task from the T054–T084 remediation series.
- A narrative landing section for scanning (explicitly declined — card and
  screenshot only).
- Restyling the landing or restructuring the README.

## Affected layers

| Layer | Impact |
|-------|--------|
| Backend (Django/DRF) | Only `apps/core/management/commands/seed.py`, and only if the audit finds a gap. No models, no API |
| Frontend (React/Vite) | None. If a screenshot exposes a UI bug, it is recorded as a follow-up, not fixed here |
| Celery/Redis | None |
| Infrastructure (Docker) | None. `make screenshots` and the e2e image are used as they are |
| Database (PostgreSQL) | None. Reseeding is a dev-stack operation |
| Docs / site | The substance of the release: `README.md`, `docs/screenshots/*.png`, `site/src/pages/index.astro` |

## Implementation order

Backend before content, content before prose, prose before release:

1. Cut the working branch from `main`.
2. Seed audit; patch the fixture if needed (with its tests still green).
3. Extend `e2e/screenshots.js` with the new scene(s).
4. Run `make screenshots`; review every PNG by eye.
5. Update the README.
6. Update the landing; build it locally to prove `astro check` passes.
7. PR, review, merge — the landing redeploys itself.
8. Tag `v2.8.1`, cut the release, confirm the Docker tags appear.

## Critical files

| File | Changes |
|------|---------|
| `backend/apps/core/management/commands/seed.py` | Conditional — only if the audit finds an uncovered scenario |
| `e2e/screenshots.js` | New scene(s); possibly retarget the stock-detail scene |
| `docs/screenshots/*.png` | All thirteen regenerated, plus the new one(s) |
| `README.md` | Scanning in the intro, inline screenshot choice, demo-seed section, badges |
| `site/src/pages/index.astro` | One `features` card, one `screenshots` entry |
| `Makefile` | Only if a new env var is needed by the added scene |

## Risks and considerations

- **Capturing from the wrong branch** is the failure that would silently ship
  wrong marketing. Guard: verify `git branch --show-current` and that the dev
  frontend container was rebuilt from that branch before running the capture.
- **The scanning scene has two failure modes**, both silent. If the wasm route
  does not hold, the code decodes and the modal closes — the capture then
  photographs whatever came next. If the wasm route trips the error state, the
  capture photographs an error panel. Neither throws. Guard: assert the video
  element is visible and the error panel absent *before* taking the shot, so a
  broken scene fails the run instead of shipping a wrong image.
- **An explanatory image must still be honest.** The UI in the frame is the
  real UI and the code is a real DataMatrix carrying the fixture's real GS1
  payload; only the camera feed is synthetic. Nothing in the caption or alt
  text should claim more than that.
- **Thirteen binary files change at once.** The PR diff will be mostly PNG
  churn, which is hard to review. Mitigation: state in the PR body which scenes
  changed *meaningfully* versus which only moved by a few pixels of relative
  time, and paste the new ones inline.
- **Dev-only hooks.** The `offline-banner` and `conflict-modal` scenes depend on
  `__NUDGE_REACHABILITY_*`, compiled in only under `import.meta.env.DEV` or
  `VITE_E2E_MODE=true`. Running the capture against a production bundle fails
  those two scenes — the script throws rather than producing a wrong image,
  which is the correct behaviour.
- **Latent coupling with the remediation roadmap.** The script's `api()` helper
  reads `localStorage.getItem('access_token')`. T082 moves the access token into
  memory, which will break it. Not a problem now; worth a note in T082 so the
  script is updated in the same task.
- **Patch version for a feature's documentation.** `v2.8.1` documents a v2.8.0
  capability. That is coherent (no behaviour change), as long as the release
  notes do not read as if scanning is new in v2.8.1.

## Open design decisions

None blocking. The scanning-scene question is closed: fake video device with a
generated DataMatrix, decode suppressed by stalling the wasm, as designed in
phase 2.

Two details are delegated to implementation, with the recommendation already
written:

1. **How the wasm is stalled** — indefinite hang versus slow fulfilment.
   Decided by whichever keeps the modal out of its error state; verify on the
   first run rather than guessing.
2. **How much packaging to draw around the code** — a bare DataMatrix on white
   reads as a test fixture; a full mock box risks looking like stock
   photography. Recommendation: a plain light surface with a suggestion of a
   box edge, enough to make the frame legible without inventing a product.
