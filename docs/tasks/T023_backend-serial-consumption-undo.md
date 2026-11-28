# T023 — Backend: serial in the consumption snapshot + no-merge undo restore

## Context

Part of the "Scan a GS1 DataMatrix to create a stock lot" feature
([docs/plans/scan-lot-from-datamatrix.md](../plans/scan-lot-from-datamatrix.md)).

T022 gave `StockLot` a serial number. Two consumption-side paths still ignore it:

- `_lot_consumed_dict` (`models.py:157`) builds the history snapshot stored in
  `RoutineEntry.consumed_lots` / `StockConsumption.consumed_lots`. Without the
  serial, once a pack is consumed there is no record of *which* box it was.
- `RoutineEntryViewSet.destroy` (`views.py:401-443`), the Undo flow, restores
  stock by matching `(lot_number, expiry_date)` and taking `.first()`. With
  several serialized packs of the same lot this picks an arbitrary row and
  increments it — merging two physical boxes into one row of quantity 2 — or
  recreates the lot with no serial at all, silently dropping duplicate
  protection.

This is a pre-existing bug that hand-typed lots rarely trigger and scanning makes
routine.

**Dependencies**: T022.

## Objective

The serial travels into the consumption snapshot, and Undo restores the exact
pack it consumed without ever merging two serialized boxes.

## Step 1 — Carry the serial in the snapshot

In `backend/apps/routines/models.py`, extend `_lot_consumed_dict` (line 157):

```python
def _lot_consumed_dict(lot, qty):
    return {
        "lot_number": lot.lot_number or None,
        "expiry_date": lot.expiry_date.isoformat() if lot.expiry_date else None,
        "serial_number": lot.serial_number or None,
        "quantity": qty,
    }
```

Both branches of `Stock.consume_lots` already route through this helper, so FEFO
and explicit lot selection both inherit the change with no further edits.

Update the docstring of `Stock.consume_lots` (line 100) where it documents the
returned shape.

## Step 2 — Serial-aware Undo restore

In `backend/apps/routines/views.py`, `RoutineEntryViewSet.destroy` (line 401),
replace the lot lookup with a branch on the snapshot's serial:

```python
                    serial = lot_data.get("serial_number") or ""
                    if serial:
                        lot = (
                            StockLot.objects.select_for_update()
                            .filter(stock=stock, serial_number=serial)
                            .first()
                        )
                    else:
                        lot = (
                            StockLot.objects.select_for_update()
                            .filter(
                                stock=stock,
                                lot_number=lot_number,
                                expiry_date=expiry_date,
                                serial_number="",
                            )
                            .first()
                        )
```

and pass the serial when recreating a wiped lot:

```python
                        StockLot.objects.create(
                            stock=stock,
                            lot_number=lot_number,
                            expiry_date=expiry_date,
                            quantity=qty,
                            serial_number=serial,
                        )
```

Two rules, both load-bearing:

- a snapshot **with** a serial matches only that exact serial;
- a snapshot **without** one matches only unserialized rows (`serial_number=""`),
  so it can never land on someone else's box.

Entries written before this task have no `serial_number` key — `.get()` returning
`None` must be treated as "no serial", which the code above does.

Update the method docstring to state the rule.

## Step 3 — Tests

In `backend/apps/routines/tests.py`, add to (or beside) the existing undo/consume
test classes:

1. **Snapshot content**: consuming a serialized lot writes `serial_number` into
   `entry.consumed_lots`; consuming an unserialized lot writes `None`.
2. **The regression**: a stock with **two serialized packs of the same lot and
   expiry** (quantity 1 each). Log a routine consuming 1 unit, then undo. Assert
   there are again **two rows**, each quantity 1, with the two original serials —
   not one row of quantity 2.
3. **Recreate path**: consume the only pack of a serialized lot so
   `delete_empty_lot` wipes the row, then undo. Assert the recreated lot carries
   its serial.
4. **Legacy snapshot**: an entry whose `consumed_lots` has no `serial_number` key
   restores exactly as before (matching the unserialized lot), proving backwards
   compatibility.
5. **Cross-contamination guard**: a stock holding one serialized pack and one
   unserialized lot with the same lot number and expiry. Undoing a consumption of
   the unserialized lot must not touch the serialized row.

## Step 4 — Format and run

```bash
docker compose --env-file .env -f dev/docker-compose.yml exec backend ruff format .
docker compose --env-file .env -f dev/docker-compose.yml exec backend ruff check .
docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.routines
```

## DoD — Definition of Done

1. `consumed_lots` entries contain a `serial_number` key (value `None` when the
   lot had no serial).
2. Undoing a consumption of one of two same-lot serialized packs leaves two rows
   of quantity 1, with both original serials intact.
3. Undoing a consumption that emptied a serialized lot recreates it **with** its
   serial.
4. An entry whose snapshot predates this change (no `serial_number` key) still
   restores correctly.
5. A serialized row is never selected as the restore target for an unserialized
   snapshot.
6. `apps.routines` tests pass with zero failures; ruff check and format clean.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Backend tests | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.routines 2>&1` | `backend_tests.txt` | "OK", 0 failures |
| 2 | Undo regression test named explicitly | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.routines -v 2 2>&1 \| grep -i "undo"` | `undo_tests.txt` | The two-serialized-packs test appears and passes |
| 3 | Lint | `docker compose --env-file .env -f dev/docker-compose.yml exec backend ruff check . 2>&1` | `ruff_check.txt` | "All checks passed" |
| 4 | Format | `docker compose --env-file .env -f dev/docker-compose.yml exec backend ruff format --check . 2>&1` | `ruff_format.txt` | No files would be reformatted |
| 5 | Coverage of touched files | `docker compose --env-file .env -f dev/docker-compose.yml exec backend coverage run manage.py test apps.routines && docker compose --env-file .env -f dev/docker-compose.yml exec backend coverage report --include="apps/routines/views.py,apps/routines/models.py" 2>&1` | `coverage.txt` | No uncovered new lines in the changed blocks |

## Files to create/modify

| File | Action |
|------|--------|
| `backend/apps/routines/models.py` | MODIFY |
| `backend/apps/routines/views.py` | MODIFY |
| `backend/apps/routines/tests.py` | MODIFY |

## Execution evidence

**Date**: 2026-08-06
**Modified files**:
- `backend/apps/routines/models.py` — `_lot_consumed_dict` carries
  `serial_number` (None when the lot has none); `Stock.consume_lots` docstring
  documents the new key and that pre-T023 snapshots lack it entirely
- `backend/apps/routines/views.py` — `RoutineEntryViewSet.destroy` builds its
  restore lookup from the snapshot's serial: with a serial it matches **only**
  that exact serial, without one it matches **only** unserialized rows
  (`serial_number=""`); a recreated lot is created with its serial. Docstring
  states the invariant
- `backend/apps/routines/tests.py` — `SerializedLotUndoTest` (8 tests);
  `make_lot` helper gained an optional `serial_number` kwarg

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | `apps.routines` suite (DoD 6) | `docs/tasks/evidence/T023/backend_tests.txt` | PASS — 370 tests, OK |
| 2 | Undo tests named and passing (DoD 1-5) | `docs/tasks/evidence/T023/undo_tests.txt` | PASS — 15 tests, OK |
| 3 | Full backend suite, no regressions | `docs/tasks/evidence/T023/backend_full.txt` | PASS — 717 tests, OK |
| 4 | Lint | `docs/tasks/evidence/T023/ruff_check.txt` | PASS — "All checks passed!" |
| 5 | Format | `docs/tasks/evidence/T023/ruff_format.txt` | PASS — 87 files already formatted |
| 6 | Coverage of touched files | `docs/tasks/evidence/T023/coverage.txt` | PASS — `models.py` 100%, `views.py` 98% with **zero** uncovered lines in the changed block |

DoD mapping:

| DoD | Test |
|-----|------|
| 1 — snapshot carries the serial | `test_snapshot_carries_serial`, `test_snapshot_serial_is_none_for_unserialized_lot` |
| 2 — two packs stay two rows | `test_undo_keeps_two_packs_of_the_same_lot_separate` |
| 3 — recreate keeps the serial | `test_undo_recreates_wiped_pack_with_its_serial` |
| 4 — legacy snapshot still restores | `test_undo_of_legacy_snapshot_without_serial_key` |
| 5 — a pack is never the target of an unserialized snapshot | `test_undo_of_unserialized_lot_does_not_touch_a_pack` |

### Design decisions

- **The regression tests were verified to fail against the old code.** The
  lookup was temporarily reverted to `filter(lot_number, expiry_date)` and the
  suite re-run: `test_undo_keeps_two_packs_of_the_same_lot_separate` and
  `test_undo_of_unserialized_lot_does_not_touch_a_pack` both failed (2 failures
  of 6), then passed again once restored. A regression test that passes against
  the bug it targets is worthless, so this check is part of the deliverable.
- **Lookup built as a dict, not two query branches.** The two cases differ only
  in their filter keys; a single `filter(stock=stock, **lookup)` keeps the
  `select_for_update()` and the increment/recreate logic in one place.
- **`make_lot` extended rather than a second helper added.** Per
  `backend-patterns`, the shared `make_*` fixtures are the reuse point; the new
  kwarg defaults to `""` so every existing call site is unaffected.
- **Two extra tests beyond the task spec** (`test_undo_skips_zero_quantity_snapshot_rows`,
  `test_shared_user_cannot_undo_owners_entry`) close the last two uncovered lines
  inside the `destroy` block. The four lines still uncovered in `views.py`
  (145-146, 342, 397) are in `StockViewSet.consume`'s error path and the entries
  filter — outside this task's changed block, and left alone rather than padding
  the diff.
