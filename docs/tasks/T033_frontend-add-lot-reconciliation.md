# T033 — Frontend: reconciliation in the add-lot flow

## Context

Plan: [docs/plans/gtin-and-default-lot-quantity.md](../plans/gtin-and-default-lot-quantity.md)

The integration task: `StockDetailPage`'s add-lot form starts prefilled from the
product's default, and on submit it reconciles what it learned against what the
product stores — silently when blank, with a prompt when different.

It also fixes the reason the feature was needed at all. Today
`StockDetailPage.jsx:153` sends the scanned payload **only when the code carries
a serial**:

```js
rawScan: scanned.serialNumber ? scanned.rawScan : '',
```

One of the three real packs behind this plan (`05705244020856`, the 10-unit box)
has no AI `21`. Scanning it fills the form correctly and then throws the payload
away — so that product could never learn anything. Either always or never; the
plan chose always.

**Dependencies**: T029 (API fields), T030 (helper), T031 (modal), T032 (MSW
handlers carry the new stock fields).

## Objective

Adding a lot — scanned or typed — prefills the quantity from the product,
persists the scan payload unconditionally, and reconciles the product's values
field by field, prompting only on a genuine disagreement. The lot is created
either way.

## Step 1 — Always send `raw_scan`

In `frontend/src/pages/StockDetailPage.jsx`, `handleAddLot` (around line 153),
drop the serial condition so the payload is sent whenever a scan produced it:

```js
rawScan: scanned.rawScan,
```

`scanned.rawScan` is already `''` for a hand-typed lot (`resetAddForm`, line 92),
so no extra guard is needed.

Add a test proving a scanned code **without** a serial still stores its payload —
that is the regression this fixes.

## Step 2 — Prefill the quantity

The add-lot form state starts as `{ qty: '', … }` (line 56). When
`stock.default_lot_quantity` is set, the quantity input starts with it instead,
still freely editable.

The scan path currently forces quantity to `1`. Change it to only do so when
there is **no** stored default — otherwise a scan would overwrite the user's own
preference on every read.

`resetAddForm` (line 90) must restore the prefilled value, not blank, so adding a
second lot in a row behaves consistently.

## Step 3 — Reconcile on submit

In `handleAddLot`, before creating the lot, call the T030 helper with the cached
stock, the parsed scan (or `null`) and the quantity being submitted.

- `silent` non-empty → fire a single `PATCH /stock/<id>/` via `useUpdateStock`
  with those values.
- `discrepant` non-empty → open the T031 modal. On **update**, `PATCH` with both
  the silent and the accepted values; on **keep**, `PATCH` only the silent ones
  (or skip it entirely when there are none).
- **The lot is created in every branch.** The modal must never be able to
  abandon the user's actual action.

Ordering matters for correctness, not for the UI: fire the `PATCH` and continue.
`useUpdateStock` is built on `useOfflineMutation` so it queues when offline, but
it is a **separate queue entry** from the lot with a different `resourceKey` —
ordering between them is not guaranteed and one can fail while the other
succeeds. Never block or fail lot creation on the outcome of the product update;
the worst case is that the next scan asks again.

## Step 4 — Owner-only reconciliation

**Discovered during T029, after this file was written.**
`StockViewSet.get_permissions` (`views.py:79-82`) restricts every write on a
stock to its owner. A shared user reads and consumes but never edits — a
boundary that predates this feature and that the user chose to keep rather than
widen. `SharedStockProductIdentityTest` pins it down: a guest gets **403** on
any attempt to write these fields.

So reconciliation runs **only for the owner**. The serializer already exposes
`is_owner`, so gate on it:

- Owner → full behaviour (silent assignment, modal on discrepancy, `PATCH`).
- Guest → the lot is created exactly as today, no `PATCH` is attempted and no
  modal is shown. Firing it anyway would produce a guaranteed 403 and, offline,
  a queued mutation that can never succeed.

The quantity prefill still works for guests: they can **read** both fields.

Add a test: a stock where `is_owner` is false, with a discrepant quantity →
lot created, no modal, no `PATCH`.

## Step 5 — i18n

Any new copy this flow needs, in all three files. The modal's own copy already
came with T031 — do not duplicate keys.

## Step 6 — Tests

In `frontend/src/pages/__tests__/StockDetailPage.test.jsx`:

1. **A scanned code with no serial stores its `raw_scan`** (the fix in Step 1).
2. A hand-typed lot sends an empty `raw_scan`.
3. Quantity is prefilled from `stock.default_lot_quantity` when set, and empty
   when not.
4. Scanning does **not** overwrite a prefilled quantity when a default exists;
   it does set `1` when there is none.
5. Blank product values + a scan → `PATCH` fires with both values, **no modal
   appears**, and the lot is created.
6. Matching values → **no `PATCH` at all**, no modal, lot created.
7. Different quantity → modal appears; choosing **update** issues the `PATCH`
   with the new value and creates the lot.
8. Different quantity → choosing **keep** creates the lot and issues **no**
   `PATCH` for that field.
9. **Hand-typed lot with a differing quantity still reconciles** (the rule is not
   scan-only), while the stored GTIN is left untouched.
10. Mixed case: GTIN matches, quantity blank → quantity assigned silently, no
    modal.
11. The lot is created even when the `PATCH` rejects — assert the create still
    happened.

## DoD — Definition of Done

1. `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/pages/__tests__/StockDetailPage.test.jsx` passes.
2. Full suite passes: `docker compose -f dev/docker-compose.yml exec frontend npx vitest run`.
3. Test 1 exists and fails against the old `rawScan: scanned.serialNumber ? … : ''`
   line — verify by reverting it locally once, then restoring.
4. Tests 7 and 8 assert the request bodies, not just that a modal appeared.
5. Test 11 proves lot creation is independent of the product update.
6. ESLint and Prettier clean.
7. Manual verification on a phone: scan a real pack, confirm the quantity
   prefills and the modal behaves. E2E cannot drive a real camera — this step is
   manual, as it was for T028.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Page tests | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/pages/__tests__/StockDetailPage.test.jsx 2>&1` | `page_tests.txt` | All pass |
| 2 | Full suite | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run 2>&1` | `full_suite.txt` | 0 failures |
| 3 | Lint | `docker compose -f dev/docker-compose.yml exec frontend npx eslint src 2>&1` | `lint.txt` | No errors |
| 4 | Manual scan | Screenshot of the add-lot form prefilled + the modal on a real device | `manual_scan.md` | Both behaviours observed |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/pages/StockDetailPage.jsx` | MODIFY |
| `frontend/src/pages/__tests__/StockDetailPage.test.jsx` | MODIFY |
| `frontend/src/i18n/en.json` | MODIFY |
| `frontend/src/i18n/es.json` | MODIFY |
| `frontend/src/i18n/gl.json` | MODIFY |

---

## Execution evidence

**Date**: 2026-08-06

**Modified files**:
- `frontend/src/pages/StockDetailPage.jsx` — `raw_scan` sent unconditionally;
  quantity prefilled from `default_lot_quantity` (form open, scan and reset);
  `submitLot()` split out of `handleAddLot()`; reconciliation on submit gated on
  `isOwner`; `StockValuesConfirmModal` wired to a `pendingReconcile` state.
- `frontend/src/pages/__tests__/StockDetailPage.test.jsx` — 12 new tests, plus
  one existing assertion corrected (see below).

No i18n keys were needed: the modal's copy shipped with T031 and this task adds
no new user-facing strings.

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Page tests | `docs/tasks/evidence/T033/page_tests.txt` | PASS — 69 passed |
| 2 | Full frontend suite | `docs/tasks/evidence/T033/full_suite.txt` | PASS — 1471 passed, 92 files |
| 3 | Regression test fails against the old line | `docs/tasks/evidence/T033/regression_check.txt` | PASS — reverting `rawScan` to the conditional form fails the test (`expected '' to be '0109506…10LOT-NOSER'`); line restored afterwards |
| 4 | ESLint on `src` | `docs/tasks/evidence/T033/lint.txt` | PASS — no output, exit 0 |
| 5 | Backend suite (unchanged by this task, re-run for safety) | `docs/tasks/evidence/T033/backend_tests.txt` | PASS — 733 tests, OK |
| 6 | Production build | `docs/tasks/evidence/T033/build.txt` | PASS — exit 0, SW generated |
| 7 | **Manual verification on a phone** | — | **NOT DONE — device disconnected** |

### DoD item 7 is outstanding

`adb` reports `no devices/emulators found`: the phone used earlier in the session
is unplugged, and the `adb reverse` tunnel with it. E2E cannot drive a real
camera (the same constraint recorded for T028), so this step needs a physical
device.

What remains to be checked by hand, with the phone reconnected and the scanner
served over `localhost:15173`:

1. Open a stock with a stored `default_lot_quantity` → the quantity field is
   prefilled with it.
2. Scan a pack → the prefilled quantity is **not** overwritten.
3. Change the quantity, submit → the confirmation modal appears with the correct
   current → new values; "update" writes it, "keep" does not.
4. Scan a pack with no AI 21 (the 10-unit box, `05705244020856`) → the lot is
   created and the product learns its GTIN.

The task is therefore **not marked Completed**; `INDEX.md` records it as
*Awaiting manual verification*, matching how T028 was left.

### Design decisions

**`isOwner` already existed.** Declaring a second one shadowed nothing — it was
a hard build error (`isOwner has already been declared`), caught by the test run,
not by review. The reconciliation reuses the existing binding at line 275.

**The product update runs after the lot, and its failure is swallowed.**
`useUpdateStock` is fired without `await` in the success path and its rejection
is caught and ignored. Both mutations queue offline through `useOfflineMutation`
but as separate entries with different `resourceKey`s, so ordering is not
guaranteed. Blaming a successful lot creation for a background write that failed
would be wrong; the cost of losing it is that the next lot asks again. Test:
`creates the lot even when the product update is rejected`.

**The parsed scan is kept in state.** `scanned` gained a `parsed` field so the
helper receives the same object `parseGs1` produced, rather than re-parsing the
raw string at submit time. Re-parsing would work but would run the parser twice
and could diverge if `handleDecoded`'s acceptance rules ever change.

**An existing test asserted the old, wrong behaviour.** `drops the serial from
the submitted body when the chip is cleared` expected `raw_scan` to be `''`
after clearing the serial chip. That was a consequence of the conditional being
removed here: clearing the chip means "do not track this as one physical pack",
not "forget the scan" — the GTIN inside the payload is the only record of which
product it is. The assertion now expects the payload to survive; the test's real
subject, the serial being dropped, is unchanged.

**Two extra tests beyond the eleven required**: a guest never sees the modal or
the `PATCH` (the T029 permission boundary), and a blank field is filled silently
while a set one matches (the field-by-field rule at the integration level, not
just in the helper).

### DoD item 7 — manual verification (completed 2026-08-07)

Verified in two environments, because the flow splits cleanly: everything except
the camera works on desktop, and only the camera needs the phone.

**Desktop Chrome** (browser automation, `localhost:15173`):

| Scenario | Observed |
|---|---|
| Prefill from the product | Quantity field opens at `1` (Metformin's stored default) |
| Discrepancy raises the modal | `Default quantity  1̶ → 6`, with the "saved either way" copy |
| Accepting writes it | Lot created (18→24 units) and `default_lot_quantity = 6` in the DB |
| The learned value comes back | Reopening the form starts the field at `6` |
| Declining writes nothing | Lot created (24→33) and the product **stayed at 6** |
| Field by field (Ibuprofen: GTIN set, quantity blank) | GTIN untouched, quantity assigned **silently to 12**, no modal |

**Phone** (Galaxy S23+ over `adb reverse`, real GS1 DataMatrix):

| Scenario | Observed |
|---|---|
| Prefill | Field opens at the stored default, not `1` |
| Scan does not overwrite it | Expiry `31/05/2028` and lot `VS6RE45` filled from the code, **quantity stayed at the prefilled value** |
| Serial captured | Chip shows `1864319151990` |
| Real-scan discrepancy | Modal showed **only** `Código de produto 09506000134376 → 08470007285144` — the quantity matched, so it was not listed |
| Declining | Lot created **with its `raw_scan` stored**, stored GTIN unchanged |

The last row is the whole feature in one line: field-by-field reconciliation on a
real scan, with the payload persisted regardless of the user's answer.

The instance was re-seeded afterwards, so the demo data is back to its intended
state (Metformin 6 lots / default 1, Ibuprofen 2 lots / default unset).
