# T022 — Backend: `serial_number` + `raw_scan` on `StockLot`

## Context

First backend task of the "Scan a GS1 DataMatrix to create a stock lot" feature
([docs/plans/scan-lot-from-datamatrix.md](../plans/scan-lot-from-datamatrix.md)).

A medicine box carries a GS1 DataMatrix holding lot number, expiry date and a
**serial number unique to that physical pack**. The current `StockLot` model has
nowhere to put the serial, so registering the same box twice is undetectable.

This task adds the two fields, the uniqueness guarantee, and — critically — makes
the create endpoint stop merging serialized lots. `StockLotViewSet.create`
(`views.py:193-211`) currently absorbs a new lot into an existing one when
`(lot_number, expiry_date)` match. That is correct for hand-typed lots and
destructive for scanned ones: the second box of a lot would be swallowed by the
first row and its serial never stored, with the total quantity still looking
right.

**Dependencies**: None.

## Objective

`StockLot` can store a serial number and the raw scanned payload; the same serial
cannot be registered twice in one stock; and a POST carrying a serial always
creates its own row. No frontend changes.

## Step 1 — Add the fields and the constraint

In `backend/apps/routines/models.py`, extend `StockLot` (around line 200):

```python
    serial_number = models.CharField(
        max_length=20,
        blank=True,
        help_text="GS1 AI 21 — serial of the physical pack. Empty for hand-entered lots.",
    )
    raw_scan = models.TextField(
        blank=True,
        help_text="Raw decoded barcode payload, kept for traceability.",
    )
```

`max_length=20` is the GS1 limit for AI 21 (`an..20`).

In `StockLot.Meta.constraints`, **add** (do not replace the existing
`stocklot_qty_gte_0`):

```python
            models.UniqueConstraint(
                fields=["stock", "serial_number"],
                condition=~models.Q(serial_number=""),
                name="unique_serial_per_stock",
            ),
```

The `condition` is what makes it a partial index: existing and future lots with
an empty serial are unaffected, so no data migration is needed.

Update the `StockLot` docstring with the no-merge invariant:

> A lot carrying a serial identifies one physical pack: it is never merged,
> compacted or incremented. It is matched by its exact serial, or a new row is
> created. Quantity may still decrease through consumption.

## Step 2 — Generate and apply the migration

```bash
docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py makemigrations routines --name add_stocklot_serial
docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py migrate
```

Verify the generated file contains exactly two `AddField` operations and one
`AddConstraint`. No other model may appear in it.

## Step 3 — Expose the fields in the serializer

In `backend/apps/routines/serializers.py`, `StockLotSerializer` (line 48): add
`"serial_number"` and `"raw_scan"` to `Meta.fields`. Leave
`read_only_fields` as it is — both are writable on create.

Add a friendly duplicate check so the client gets a 400 with a usable message
instead of a raw `IntegrityError` 500. The serializer does not know the stock
(the viewset injects it on `save()`), so read it from the view kwargs:

```python
    def validate_serial_number(self, value):
        if not value:
            return value
        view = self.context.get("view")
        stock_pk = view.kwargs.get("stock_pk") if view else None
        if stock_pk and StockLot.objects.filter(stock_id=stock_pk, serial_number=value).exists():
            raise serializers.ValidationError("This pack is already registered in this stock.")
        return value
```

The DB constraint remains the real guarantee; this only improves the error.

## Step 4 — Stop merging serialized lots on create

In `backend/apps/routines/views.py`, `StockLotViewSet.create` (line 193): the
existing-lot lookup must be skipped entirely when the incoming payload carries a
serial, and must never select a serialized row as the merge target:

```python
        data = serializer.validated_data
        existing = None
        if not data.get("serial_number", ""):
            existing = StockLot.objects.filter(
                stock=stock,
                lot_number=data.get("lot_number", ""),
                expiry_date=data.get("expiry_date"),
                serial_number="",
            ).first()
        if existing:
            # ...unchanged merge branch...
```

Two conditions, both required:

- the incoming payload carries a serial → never merge, always insert;
- a candidate row carries a serial → never a valid merge target
  (`serial_number=""` in the lookup).

The rest of `create` (the merge branch and the `serializer.save(stock=stock)`
fallback) is unchanged.

## Step 5 — Admin

In `backend/apps/routines/admin.py`, add `"serial_number"` to
`StockLotInline.fields` (after `lot_number`). Leave `raw_scan` out of the inline
— it is long, noisy, and only needed for forensics.

## Step 6 — Tests

In `backend/apps/routines/tests.py`, add a `StockLotSerialTest(APITestCase)`
class covering:

1. Creating a lot with a serial stores it (`POST /api/stock/{id}/lots/`, 201,
   response contains `serial_number`).
2. Posting the **same serial twice** in the same stock returns 400 (not 500).
3. The same serial in a **different stock** is accepted (uniqueness is per stock).
4. **Two different serials, same `lot_number` and `expiry_date`** produce **two
   rows**, each with quantity 1 — the merge-on-create regression.
5. Two lots with **no** serial, same lot number and expiry, still merge into one
   row with the summed quantity (the existing behaviour must not regress).
6. Model-level: `StockLot.objects.create(...)` with a duplicate non-empty serial
   raises `IntegrityError`; two lots with empty serials do not.

Reuse the existing `make_*` helpers in `tests.py`. Test 5 is the regression guard
for hand-typed lots — do not drop it.

## Step 7 — Format and run

```bash
docker compose --env-file .env -f dev/docker-compose.yml exec backend ruff format .
docker compose --env-file .env -f dev/docker-compose.yml exec backend ruff check .
docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.routines
```

## DoD — Definition of Done

1. `makemigrations --check` reports no pending changes.
2. The migration applies cleanly and adds exactly two columns plus one partial
   unique index on `routines_stocklot`.
3. `POST /api/stock/{id}/lots/` accepts and returns `serial_number` and
   `raw_scan`.
4. Posting a duplicate serial into the same stock returns **400**, never 500.
5. Two lots with different serials but identical lot number and expiry exist as
   two separate rows.
6. Two lots with empty serials and identical lot number and expiry still merge
   into a single row.
7. `apps.routines` tests pass with zero failures; ruff check and format are clean.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | No pending migrations | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py makemigrations --check 2>&1` | `migrations_check.txt` | Exit 0, "No changes detected" |
| 2 | Migration applies | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py migrate 2>&1` | `migrate.txt` | No errors |
| 3 | Columns + constraint exist | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py shell -c "from django.db import connection;c=connection.cursor();c.execute(\"select column_name from information_schema.columns where table_name='routines_stocklot'\");print(c.fetchall());c.execute(\"select indexname from pg_indexes where tablename='routines_stocklot'\");print(c.fetchall())" 2>&1` | `schema_check.txt` | Lists `serial_number`, `raw_scan` and `unique_serial_per_stock` |
| 4 | Backend tests | `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py test apps.routines 2>&1` | `backend_tests.txt` | "OK", 0 failures |
| 5 | Lint | `docker compose --env-file .env -f dev/docker-compose.yml exec backend ruff check . 2>&1` | `ruff_check.txt` | "All checks passed" |
| 6 | Format | `docker compose --env-file .env -f dev/docker-compose.yml exec backend ruff format --check . 2>&1` | `ruff_format.txt` | No files would be reformatted |

## Files to create/modify

| File | Action |
|------|--------|
| `backend/apps/routines/models.py` | MODIFY |
| `backend/apps/routines/migrations/XXXX_add_stocklot_serial.py` | CREATE (via makemigrations) |
| `backend/apps/routines/serializers.py` | MODIFY |
| `backend/apps/routines/views.py` | MODIFY |
| `backend/apps/routines/admin.py` | MODIFY |
| `backend/apps/routines/tests.py` | MODIFY |

## Execution evidence

**Date**: 2026-08-06
**Modified files**:
- `backend/apps/routines/models.py` — `StockLot.serial_number` (max 20, blank) and
  `raw_scan` (TextField, blank); partial `UniqueConstraint(stock, serial_number)`
  conditioned on a non-empty serial; docstring states the no-merge invariant
- `backend/apps/routines/migrations/0015_add_stocklot_serial.py` — CREATE: exactly
  two `AddField` + one `AddConstraint`, no other model touched
- `backend/apps/routines/serializers.py` — `StockLotSerializer` exposes both new
  fields; `validate_serial_number` turns a duplicate into a 400; `StockSerializer`
  nests lots with `omit=["raw_scan"]`
- `backend/apps/routines/views.py` — `StockLotViewSet.create` no longer merges when
  the payload carries a serial, and never selects a serialized row as merge target
- `backend/apps/routines/admin.py` — `serial_number` column in `StockLotInline`
- `backend/apps/routines/tests.py` — `StockLotSerialTest` (9 tests); added
  `IntegrityError` / `transaction` imports

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | No pending migrations (DoD 1) | `docs/tasks/evidence/T022/migrations_check.txt` | PASS — "No changes detected", exit 0 |
| 2 | Migration applies (DoD 2) | `docs/tasks/evidence/T022/migrate.txt` | PASS — `0015_add_stocklot_serial... OK` |
| 3 | Columns + partial unique index (DoD 2) | `docs/tasks/evidence/T022/schema_check.txt` | PASS — `serial_number`, `raw_scan`, and `unique_serial_per_stock ... WHERE (NOT ((serial_number)::text = ''::text))` |
| 4 | API + behaviour (DoD 3-6) | `docs/tasks/evidence/T022/backend_tests.txt` | PASS — 362 tests, OK |
| 5 | Full backend suite, no regressions | `docs/tasks/evidence/T022/backend_full.txt` | PASS — 709 tests, OK |
| 6 | Lint (DoD 7) | `docs/tasks/evidence/T022/ruff_check.txt` | PASS — "All checks passed!" |
| 7 | Format (DoD 7) | `docs/tasks/evidence/T022/ruff_format.txt` | PASS — 87 files already formatted |

DoD items 3-6 map to named tests in `StockLotSerialTest`:
`test_create_lot_stores_serial_and_raw_scan`,
`test_duplicate_serial_in_same_stock_returns_400`,
`test_two_serials_same_lot_and_expiry_create_two_rows`,
`test_unserialized_lots_still_merge`, plus
`test_serialized_lot_is_never_a_merge_target`,
`test_same_serial_in_different_stock_is_allowed`,
`test_db_constraint_rejects_duplicate_serial`,
`test_db_constraint_allows_many_empty_serials`.

### Design decisions

- **`raw_scan` omitted from the nested stock payload** (not in the task spec).
  `StockSerializer.lots` is serialized on the inventory list, which prefetches
  every lot of every stock; shipping each raw barcode payload there would grow
  the app's most-fetched response for data no client screen reads. It stays fully
  available on the lot endpoint. Covered by
  `test_stock_payload_carries_serial_but_not_raw_scan`.
- **No `CheckConstraint quantity <= 1` on serialized lots**, per the plan: the
  serial means "these units came from this pack", which stays coherent if a stock
  is ever counted in tablets rather than boxes. The scan flow (T028) defaults the
  quantity to 1 instead.
- **`validate_serial_number` reads `stock_pk` from the view kwargs** because the
  stock is injected by the viewset at `save()` time, not present on the
  serializer during validation. It excludes `self.instance` so a PATCH that
  resends the same serial is not rejected. The DB constraint remains the actual
  guarantee; the validator only makes the failure legible.
- **Merge guard is two-sided**: incoming serial → never merge; candidate row with
  a serial → never a merge target (`serial_number=""` in the lookup). Either half
  alone leaves a hole.
