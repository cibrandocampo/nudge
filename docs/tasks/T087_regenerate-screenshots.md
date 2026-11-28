# T087 — Regenerate every screenshot and review each one

## Context

Twelve of the thirteen PNGs in `docs/screenshots/` date from 2026-07-25 — the
v2.7.0 era, before GS1 scanning existed — and two refactors have landed since
that change what they show (#75 extracted the stock-detail components and
unified the lot consumption flow, #76 split `shared.module.css`). This task
produces the full, consistent set that ships with v2.8.1.

Plan: `docs/plans/release-v2.8.1-documentation.md`, phase 3.

**Dependencies**: T085 (the fixture must be right before it is photographed),
T086 (the scanning scene must exist).

## Objective

`docs/screenshots/` contains a complete, current, visually coherent set
captured in a single run from a tree that matches what v2.8.1 ships, with every
image reviewed by eye.

## Step 1 — Verify the tree before capturing anything

**This is the failure that would silently ship wrong marketing.** The unmerged
branch `feat/manual-serial-and-faster-lot-entry` changes the add-lot form's
shape (T049 put lot and serial behind a `+ campos` disclosure, T048 made the
serial typeable, T051 added "save and add another"). Capturing with that branch
checked out would publish a UI the released image does not have.

```bash
git branch --show-current          # must be the release branch, cut from main
git log --oneline main..HEAD       # must contain no feature commits
```

Then rebuild the dev frontend from that tree so the running container is not
serving a stale bundle:

```bash
docker compose --env-file .env -f dev/docker-compose.yml up -d --build frontend
```

## Step 2 — Capture

`make screenshots` seeds, builds the e2e image, runs the script against
`http://localhost:15173` and copies the PNGs into `docs/screenshots/`.

```bash
export DEMO_USERS_PASSWORD=change-me   # must match the seeded password
make screenshots
```

Note the script must run against the **dev server** (or a preview build with
`VITE_E2E_MODE=true`): the `offline-banner` and `conflict-modal` scenes depend
on the `__NUDGE_REACHABILITY_*` hooks, compiled in only under
`import.meta.env.DEV` or that flag. Against a production bundle those two
scenes throw rather than producing a wrong image — which is correct, but means
the run fails.

## Step 3 — Review every image by eye

A broken scene fails loudly; a **wrong** scene does not. Open all 14 and check:

- No empty state where data was expected (a list with "nothing here yet" means
  the fixture or the login went sideways).
- No modal caught mid-animation, no half-rendered skeleton, no spinner.
- No error panel or toast left over from a previous scene.
- Text is English throughout (the script pins `locale: 'en-US'`).
- The serial pill is visible wherever pack-level tracking is the point.
- Nothing personal or accidental in frame.

Then classify each image against its predecessor: **meaningfully changed**
(new UI, new data) versus **cosmetically changed** (a few pixels of relative
time). This list goes in the PR body — thirteen binary diffs are otherwise
unreviewable.

## Step 4 — Record UI bugs as follow-ups, do not fix them

If a screenshot exposes a genuine UI defect, this is a documentation release:
write it down as a follow-up task candidate with the evidence image, and leave
the code alone. Fixing product code here would turn a patch release into an
untested feature release.

## DoD — Definition of Done

1. `docs/screenshots/` contains 14 PNGs, all 390×844.
2. Every image reviewed against the step-3 checklist; the review is recorded as
   evidence, not just asserted.
3. Meaningful-versus-cosmetic classification written and ready for the PR body.
4. Captured from a branch containing no feature commits beyond `main`
   (evidence 1 proves it).
5. Any UI defect found is written up as a follow-up, with none fixed in this
   branch: `git status --porcelain frontend/ backend/` is empty.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Clean tree | `git branch --show-current && git log --oneline main..HEAD` | `branch_check.txt` | Release branch, no feature commits |
| 2 | Capture run | `make screenshots 2>&1 \| tail -25` | `screenshots_run.txt` | 14 scenes logged, exit 0 |
| 3 | Inventory | `file docs/screenshots/*.png \| sed 's/.*screenshots\///'` | `inventory.txt` | 14 files, all 390 x 844 |
| 4 | Review notes | Manual pass of step 3 | `review_notes.md` | Every image listed with verdict + change class |
| 5 | No code touched | `git status --porcelain frontend/ backend/ \|\| echo CLEAN` | `no_code_changes.txt` | Empty / "CLEAN" |

## Files to create/modify

| File | Action |
|------|--------|
| `docs/screenshots/*.png` | MODIFY (13 regenerated) |
| `docs/screenshots/scan-lot.png` | CREATE (from T086) |
| `docs/tasks/evidence/T087/review_notes.md` | CREATE |

---

## Execution evidence

**Date**: 2026-08-09
**Modified files**:
- `docs/screenshots/*.png` — 13 regenerated, `scan-lot.png` added (14 total)
- `e2e/screenshots.js` — scene 8 retargeted from `Hidroferol drops` to
  `Metformin 850mg`; the `metformin` lookup moved up to the shared fixture
  guard (it was duplicated in the scanner scene, which would have been a
  redeclaration error in the same scope)

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Captured from a branch with no feature commits | `evidence/T087/branch_check.txt` | PASS — one docs commit; `git diff main..HEAD -- frontend/ backend/` empty |
| 2 | Capture run produces 14 scenes | `evidence/T087/screenshots_run.txt` | PASS — exit 0 |
| 3 | 14 PNGs, all 390×844 | `evidence/T087/inventory.txt` | PASS — 14/14 |
| 4 | Every image reviewed against the step-3 checklist | `evidence/T087/review_notes.md` | PASS — 14 verdicts recorded |
| 5 | Meaningful vs cosmetic classification | `evidence/T087/ssim.txt` + review notes | PASS — SSIM-backed |
| 6 | No product code touched | `evidence/T087/no_code_changes.txt` | PASS — `frontend/` empty; `backend/seed.py` is T085's |

### Design decisions

- **Classification is measured, not eyeballed.** Thirteen binary diffs are
  unreviewable by inspection, so each new image was compared to its `HEAD`
  version with ffmpeg's SSIM filter. Five come out byte-comparable (1.000000),
  five drift only with relative dates (≥0.97), three changed materially, one is
  new. The numbers go in the PR body so a reviewer knows where to look.
- **One review-driven capture change.** `stock-detail.png` failed the task's own
  checklist item — "the serial pill is visible wherever pack-level tracking is
  the point" — because `Hidroferol drops` has neither serials nor lot snapshots
  in its consumption rows. Scene 8 now targets `Metformin 850mg`. This is
  capture-script scope, not product code; step 4's prohibition is on fixing UI
  defects, and this was not one.
- **Three findings recorded as follow-ups rather than fixed**: the push banner
  present in all 14 images, `Hidroferol drops` consumption rows with empty
  `consumed_lots`, and the self-signup wording on `login.png`. Reasoning for
  each is in the review notes; the first is explicitly *not* a regression —
  `settings.png` scores 1.000000 against the July capture, so that state has
  shipped in every screenshot the project has published.

### Note for T088

`stock-detail.png` now shows Metformin rather than Hidroferol. The landing's alt
text is generic enough to remain accurate, but T088 owns rereading it, and the
image is now a candidate for the README's second inline slot since it evidences
serial tracking directly.
