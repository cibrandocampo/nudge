# T088 — Document scanning in the README and the landing

## Context

A grep for `scan|barcode|gs1|serial|gtin|datamatrix` across `README.md` and
`site/src/` returns **nothing**: the flagship feature of v2.8.0 is invisible in
both public surfaces. Plan:
`docs/plans/release-v2.8.1-documentation.md`, phases 4 and 5.

README and landing are one task on purpose. The unit of work is writing the
scanning story once and placing it in both surfaces; splitting it invites the
same feature being described in two different voices.

**Dependencies**: T087 (the new screenshot must exist before anything
references it).

## Objective

Both public surfaces describe GS1 scanning accurately, illustrated with the new
screenshot, and the landing builds clean.

## Step 1 — Write the scanning description once

One short paragraph and one one-line version, in the project's existing voice
(concrete, no marketing inflation). It must convey, honestly:

- Point the camera at the DataMatrix printed on the box.
- Lot number and expiry date are filled in from the code.
- A pack with a serial is tracked as **one physical box**, never merged with
  another — which is what makes "which box did I open?" answerable.
- The product code (GTIN) is remembered per stock item.

Do not claim what the release does not have: typing a serial by hand ships in
the next minor, not here.

## Step 2 — README

The README delegates the product tour to the landing and keeps itself
technical. Stay in that spirit:

1. **Intro**: today it jumps from the tagline to two inline screenshots.
   Scanning deserves the one-liner from step 1.
2. **Inline screenshots**: the two `<img>` tags near the top currently show
   `dashboard.png` and `lot-selection.png`. `dashboard` earns its slot;
   evaluate swapping the second for the scanning image, which is the more
   distinctive capability. Keep the `raw.githubusercontent.com/...` URL form
   and write real `alt` text.
3. **Demo seed section**: if T085 patched the fixture, update the description
   and the three-user table to match.
4. **Badges**: verify Python 3.13 / Django 5.2 / React 19.2 / Vite 8.1 still
   match `backend/requirements.txt` and `frontend/package.json`; fix any drift.

## Step 3 — Landing

Two edits in `site/src/pages/index.astro`, both to existing arrays — no new
component:

1. A card in the `features` array for scanning, matching the length and tone of
   its neighbours.
2. An entry in the `screenshots` array pointing at the new PNG, with `caption`
   and `alt`. Alt text is content here, not an afterthought: the carousel is
   the only place a screen reader learns what the app looks like.

`site/scripts/copy-screenshots.mjs` mirrors `docs/screenshots/` into
`site/public/screenshots/` on prebuild and prunes stale files, so no asset
needs copying by hand.

## Step 4 — Build the landing

The site is not part of the dev compose; build it in a one-off container:

```bash
docker run --rm -v "$PWD/site":/app -v "$PWD/docs":/docs -w /app node:24-alpine \
  sh -c 'npm ci && npm run build'
```

`npm run build` is copy-screenshots → `astro check` → `astro build`.
`astro check` is a type gate and will fail on a malformed array entry.

## Step 5 — Proofread both surfaces together

Read the README paragraph and the landing card side by side. They should agree
on terminology (one name for the code — "DataMatrix" — not three) and neither
should promise the unmerged serial-entry work.

## DoD — Definition of Done

1. `grep -riE 'scan|datamatrix|serial|gtin' README.md site/src/` returns hits in
   both (currently zero).
2. The landing builds: the step-4 command exits 0, including `astro check`.
3. The new screenshot renders in the built site:
   `ls site/dist/screenshots/` contains the new PNG.
4. No broken image reference: every `src` in the `screenshots` array of
   `index.astro` exists in `docs/screenshots/`.
5. Badge versions in the README match the real pins.
6. Neither surface mentions typing a serial by hand (not in this release).

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Scanning documented | `grep -riE 'scan\|datamatrix\|gtin' README.md site/src/ \| head -20` | `scanning_documented.txt` | Hits in both surfaces |
| 2 | Site build | step-4 command, `2>&1 \| tail -20` | `site_build.txt` | Exit 0, `astro check` clean |
| 3 | Asset published | `ls site/dist/screenshots/` | `dist_assets.txt` | New PNG present |
| 4 | No dangling refs | `grep -oE "screenshots/[a-z-]+\.png" site/src/pages/index.astro \| sort -u \| while read p; do test -f "docs/$p" \|\| echo "MISSING $p"; done; echo done` | `refs_ok.txt` | No "MISSING" lines |

## Files to create/modify

| File | Action |
|------|--------|
| `README.md` | MODIFY |
| `site/src/pages/index.astro` | MODIFY |

---

## Execution evidence

**Date**: 2026-08-09
**Modified files**:
- `README.md` — scanning paragraph in the intro; second inline screenshot
  swapped from `lot-selection.png` to `scan-lot.png`; demo-seed section now says
  what the fixture demonstrates
- `site/src/pages/index.astro` — "Scan the box" feature card, `scan-lot.png`
  carousel entry, and four alt-text corrections
- `site/src/components/FeatureCard.astro` — `scan-line` icon added to the
  whitelist

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Scanning documented in both surfaces | `evidence/T088/scanning_documented.txt` | PASS — 4 hits in README, 4 in `site/src` (was 0) |
| 2 | Landing builds, `astro check` clean | `evidence/T088/site_build.txt` | PASS — exit 0, 0 errors / 0 warnings |
| 3 | New screenshot published in the build | `evidence/T088/dist_assets.txt` | PASS — 14 PNGs, `scan-lot.png` present |
| 4 | No dangling image reference | `evidence/T088/refs_ok.txt` | PASS — no MISSING lines |
| 5 | Badges match the real pins | `evidence/T088/badges.txt` | PASS — no drift |
| 6 | Neither surface promises manual serial entry | grep in `scanning_documented.txt` run | PASS — no such claim |
| 7 | Built page renders with no broken image | `evidence/T088/landing_render.txt` + 2 PNGs | PASS — 10 carousel images, 0 broken, 0 console errors |

### Design decisions

- **The scanning story is written once and placed twice.** The README paragraph
  and the landing card use the same three beats in the same order — camera on
  the DataMatrix, batch/expiry/product code fill themselves in, a pack with a
  serial stays one physical box — so the two surfaces cannot drift into
  describing the feature differently.
- **"Batch" for the thing you add, "pack" for the physical box.** The app's own
  button says "Add batch" and its field says "Batch ID", so the copy follows the
  UI rather than introducing a third word. "Lot" is left where the existing FEFO
  copy already uses it.
- **The README's second inline screenshot is now the scanner.** `dashboard`
  keeps the first slot; scanning is the more distinctive capability and was the
  one with no image anywhere. `lot-selection.png` still appears on the landing,
  so nothing was lost.
- **A new icon had to be registered, not just referenced.** `FeatureCard`'s
  `ICONS` map is typed as `keyof typeof ICONS`, so an unknown name is an
  `astro check` failure rather than a missing glyph. Lucide's `scan-line` paths
  were added to the map.

### Four alt-text corrections, found while proofreading

The regenerated captures made three existing alt strings factually wrong, and
`stock-detail.png` changed subject in T087:

| Image | Was | Now |
|-------|-----|-----|
| `dashboard.png` (lifecycle) | "with four routines, one shared" | describes today/upcoming and badged shares, no counts |
| `inventory.png` (lifecycle) | "with five stock items, one shared" | describes grouping, alerts and per-lot expiry, no counts |
| `lot-selection.png` (lifecycle) | "two Vitamin D lots" | "the available lots ordered by expiry date" |
| `stock-detail.png` (carousel) | "per-lot quantities and consumption audit" | also names the scanned-pack count and the serial in the audit |

Hard counts were removed rather than corrected: they are the part that silently
rots every time the fixture or the capture changes, and alt text is the only
description a screen-reader user gets.

### Observations, not acted on

- The feature grid now holds nine cards, so the last row has one card alone
  (`lg:grid-cols-4`). Adding a tenth feature purely for symmetry would be the
  padding this project's voice avoids, so the orphan stands.
- `astro check` reports one pre-existing hint in `src/layouts/Base.astro:36`
  (a JSON-LD `<script>` that will be treated as `is:inline`). Untouched by this
  task, not a failure, and the build exits 0.
