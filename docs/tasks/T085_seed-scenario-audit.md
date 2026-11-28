# T085 — Seed audit: every current scenario visible from the UI

## Context

The release regenerates all public screenshots, and a screenshot can only show
what the fixture produces. Before capturing anything we need certainty that
`manage.py seed` covers every user-visible state of the features actually in
`main` — especially the GS1 work from v2.8.0 (scanning, serials, GTIN, default
lot quantity), which none of the current screenshots or docs reflect.

Plan: `docs/plans/release-v2.8.1-documentation.md`, phase 1.

The fixture's docstring already claims broad coverage: GS1-serialised packs
beside anonymous counts, a scanned pack whose code carries no serial,
consumed-lot snapshots in three shapes (with serial, without, pre-serial
legacy), product identity fully/half/unknown, every severity and sharing mode.
This task is a **verification pass**, not a rewrite — the expected outcome is
"no changes needed", proven with a checklist.

**Dependencies**: None.

## Objective

A written checklist proves that each user-visible state of the current feature
set is reachable in the seeded UI, and any gap found is closed with a minimal,
deterministic patch to the fixture.

## Step 1 — Enumerate the states that must be visible

Build the checklist from the features present in `main` (not the unmerged
serial branch). At minimum:

| Area | States to see in the UI |
|------|--------------------------|
| Stock lots | serialised pack (serial pill visible) · unserialised lot · lot with no expiry · multi-lot FEFO ordering |
| Scanning | a stock with `gtin` set · a lot carrying `raw_scan` · a scanned pack whose payload had no serial |
| Product identity | `default_lot_quantity` known · unknown |
| Severities | stock: critical / low / ok · expiry: reached / soon / ok |
| Routines | never started · due · overdue · upcoming · blocked by insufficient stock · phase-based interval |
| Sharing | owner-only · shared by me · shared with me · private |
| History | consumed-lot snapshot with serial · without · pre-serial legacy shape |
| Groups | own group · per-user group override on a shared stock |

For each row the question is not "is the row in the database?" but **"can I see
it on a screen?"**. A `raw_scan` value that no view renders is not screenshot
material.

## Step 2 — Verify against the running UI

Seed and walk the app at `http://localhost:15173` as `cibran@nudge.test`
(and `maria@nudge.test` for the shared perspective):

```bash
docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py seed
```

Record for each checklist row: the screen, the entity that demonstrates it, and
whether it is visible. Anything not visible is a gap.

## Step 3 — Patch only the gaps

If a gap is found, extend the fixture keeping its two invariants:

- **Deterministic**: every timestamp anchored to `now()` minus a fixed offset,
  never a wall-clock date.
- **Readable as a real life**, not a QA matrix — the fixture is the cast of
  every public screenshot, so a new entity must fit cibran's diabetes /
  medicine cabinet / travel / shared-household world.

Reuse the existing GS1 helpers (`_DEMO_GTIN`, `_gs1_payload`) rather than
inventing new payloads; T086 generates its DataMatrix from the same source.

## Step 4 — Prove nothing broke

The fixture feeds the E2E suite as well as the screenshots. Any change to it
can break specs that address entities by name.

```bash
docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test
docker run --rm --network host -e E2E_USERNAME=admin -e E2E_PASSWORD=adminpass \
  -e DEMO_USERS_PASSWORD=change-me -e BASE_URL=http://localhost:14173 \
  nudge-e2e npx playwright test --project=chromium-preview
```

Also confirm the seed is re-runnable: run it twice in a row and check the
second run succeeds (it wipes and rebuilds, so it must be idempotent in effect).

## DoD — Definition of Done

1. The checklist from step 1 exists as evidence, every row marked visible or
   patched, naming the screen and entity that demonstrates it.
2. Backend suite green: `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test`.
3. E2E `chromium-preview` green (18 specs) — proves no fixture regression.
4. `manage.py seed` run twice consecutively, second run exits 0.
5. If the fixture changed: `ruff check .` clean and the docstring's coverage
   list updated to match reality.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Coverage checklist | Manual walkthrough of step 2 | `seed_coverage_checklist.md` | Every row visible or patched |
| 2 | Backend tests | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test 2>&1 \| tail -5` | `backend_tests.txt` | "OK", 0 failures |
| 3 | E2E preview | `docker run --rm --network host … nudge-e2e npx playwright test --project=chromium-preview 2>&1 \| tail -5` | `e2e_preview.txt` | 0 failed |
| 4 | Seed idempotent | `for i in 1 2; do docker compose --env-file .env -f dev/docker-compose.yml exec -T backend python manage.py seed; echo "run $i -> $?"; done 2>&1 \| tail -4` | `seed_twice.txt` | Both runs exit 0 |

## Files to create/modify

| File | Action |
|------|--------|
| `backend/apps/core/management/commands/seed.py` | MODIFY (only if a gap is found) |
| `docs/tasks/evidence/T085/seed_coverage_checklist.md` | CREATE |

---

## Execution evidence

**Date**: 2026-08-09
**Modified files**:
- `backend/apps/core/management/commands/seed.py` — added maria's "Kitchen"
  group and a `UserStockGroup` override filing cibran's Brita cartridges under
  it; gave `IPL hair removal` a phase-based schedule whose first phase equals
  its previous fixed interval; imported `UserStockGroup` and added it to the
  explicit wipe order; refreshed the docstring's coverage list.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Coverage checklist, every row visible or patched | `evidence/T085/seed_coverage_checklist.md` | PASS |
| 2 | Backend suite green | `evidence/T085/backend_tests.txt` | PASS — Ran 740 tests, OK |
| 3 | E2E `chromium-preview` green | `evidence/T085/e2e_preview.txt` | PASS — 18 passed |
| 4 | Seed runs twice, both exit 0 | `evidence/T085/seed_twice.txt` | PASS — no duplication (10 routines / 12 stocks / 1 override) |
| 5 | `ruff check` + `ruff format --check` clean | `evidence/T085/ruff.txt` | PASS — all checks passed, 88 files formatted |
| 6 | Data-level audit of every checklist row | `evidence/T085/data_audit.txt` | PASS |
| 7 | UI-level visibility of both patched states | `evidence/T085/ui_visibility.txt` + 3 PNGs | PASS — 6/6 assertions |
| 8 | Phase change preserves spec behaviour | `evidence/T085/ipl_phase_behaviour.txt` | PASS — 336h for completions 1–5 |

### Design decisions

- **IPL converted to phases instead of adding a new routine.** A new routine
  would change the dashboard counts the README documents and that specs filter
  on. Converting `IPL hair removal` changes no count, and because
  `next_due_at()` short-circuits to `None` when there are no entries, its
  never-started state is untouched. Setting `interval_phases[0].interval_hours`
  to the old `interval_hours` (336) makes completions 1–5 behave exactly as
  before; the maintenance phase engages only from the sixth, which no spec
  reaches. Narratively it is also more accurate than a fixed interval.
- **The override uses a group maria alone owns ("Kitchen").** Filing the stock
  under a name both users have would have been invisible in the UI — the point
  of the feature is that the same stock renders under different headings, so the
  fixture needed a heading only one side has.
- **No fixture change for history snapshots.** The first audit pass reported the
  serial and legacy shapes as missing; that was a bug in the audit script, which
  scanned only `RoutineEntry` while both shapes live on `StockConsumption`.
  Verified before touching anything.

### Incident fixed during execution

`frontend-preview` could not build: `Rolldown failed to resolve import
"zxing-wasm/reader"`. Cause: the preview service has **its own** node_modules
volume, `nudge-dev_frontend_preview_node_modules`, separate from the dev one
documented in MEMORY.md; it predated the `zxing-wasm` dependency. Fixed by
removing that volume and rebuilding. Unrelated to this task's changes, but it
blocked DoD 3, so it was fixed rather than worked around.
