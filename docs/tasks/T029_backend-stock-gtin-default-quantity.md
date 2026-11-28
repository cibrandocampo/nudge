# T029 — Backend: `gtin` and `default_lot_quantity` on `Stock`

## Context

Plan: [docs/plans/gtin-and-default-lot-quantity.md](../plans/gtin-and-default-lot-quantity.md)

A GS1 DataMatrix does **not** carry how many units a box holds — verified against
three real packs (1, 5 and 10 units) whose symbols differ only in the GTIN. The
pack size is master data attached to the GTIN, so the app has to learn it from
the user instead of reading it.

This task adds the two places that knowledge will live. `Stock` gains the product
code and the quantity to prefill when adding a lot. Both are optional, both are
plain user data — not a catalogue, no external resolution, no uniqueness across
stocks.

The previous feature (`scan-lot-from-datamatrix.md`) deliberately did not store
the GTIN, keeping the whole payload in `StockLot.raw_scan` "so the option is not
burned". This task takes that option.

**Dependencies**: None.

## Objective

`Stock` carries two new optional fields, writable through the API by anyone with
access to the stock (owner or shared user), validated, visible in the admin, and
covered by tests. No data migration and no behaviour change to any existing
endpoint.

## Step 1 — Model fields

In `backend/apps/routines/models.py`, add to `Stock`:

```python
gtin = models.CharField(
    max_length=14,
    blank=True,
    help_text="GS1 AI 01 — product code read from the pack. Empty when unknown.",
)
default_lot_quantity = models.PositiveIntegerField(
    null=True,
    blank=True,
    help_text="Quantity to prefill when adding a lot. Null when not yet known.",
)
```

Two things that matter:

- `gtin` is a **string**, never a number. Leading zeros are significant
  (`05705244020856`), so any numeric coercion corrupts it.
- `default_lot_quantity` is `null` when unknown, which is distinct from `0`.
  `null` means "never set"; that is what triggers silent assignment later.

Add no constraint, no index and no uniqueness: two stocks may legitimately carry
the same GTIN.

Also reword `StockLot.raw_scan`'s `help_text`. It currently reads "Raw decoded
barcode payload, kept for traceability." From now on it is also the source of
product identity:

```python
help_text="Raw decoded barcode payload. Kept for traceability and as the source of product identity (GTIN)."
```

## Step 2 — Migration

```bash
docker compose -f dev/docker-compose.yml exec backend python manage.py makemigrations routines
docker compose -f dev/docker-compose.yml exec backend python manage.py migrate
```

Expected: one additive migration adding two columns to `routines_stock`, plus the
`AlterField` for the `raw_scan` help text. **No data migration** — the feature is
not deployed and no row carries a `raw_scan` yet.

Read the generated file before moving on and confirm it contains nothing else.

## Step 3 — Serializer

In `backend/apps/routines/serializers.py`, add both fields to `StockSerializer.Meta.fields`.
They are **writable** — do not add them to `read_only_fields`.

Add validation:

```python
def validate_gtin(self, value):
    if value == "":
        return value
    if not is_valid_gtin(value):
        raise serializers.ValidationError(...)
    return value
```

The check-digit rule (mod-10 over the first 13 digits of a GTIN-14, multiplying
alternately by 3 and 1 from the right) already exists in JS at
`frontend/src/utils/gs1.js:78` — mirror that logic, it is the cheapest guard
against a corrupt value.

`default_lot_quantity` must reject `0` and negatives. `PositiveIntegerField`
already excludes negatives; add a `MinValueValidator(1)` on the model field or an
explicit `validate_default_lot_quantity` — a default of zero is meaningless.

Use i18n-ready error messages consistent with the surrounding serializer style.

## Step 4 — Admin

In `backend/apps/routines/admin.py`, `StockAdmin` (line 37) currently has
`list_display = ["name", "user", "group", "total_quantity", "updated_at"]`.

Add both fields so they are inspectable and editable from the admin. Keep
`list_display` readable — putting `gtin` there is useful, `default_lot_quantity`
is optional. Both must be editable in the form.

## Step 5 — Tests

In `backend/apps/routines/tests.py`:

1. A stock created without either field has `gtin == ""` and
   `default_lot_quantity is None`.
2. `PATCH /api/stock/<id>/` with a valid GTIN persists it, and the GET returns it
   as a **string with its leading zero intact** (use `"05705244020856"`).
3. `PATCH` with a GTIN failing the check digit returns 400.
4. `PATCH` with `default_lot_quantity: 0` returns 400; with `5` it persists.
5. **A shared (non-owner) user with access can PATCH both fields.** The plan
   decided anyone with access may update them; this test pins that down so the
   permission layer is not accidentally tightened later.
6. Existing stocks keep working: an untouched stock still serializes fine with
   both fields absent/blank.

## DoD — Definition of Done

1. Backend tests pass: `docker compose -f dev/docker-compose.yml exec backend python manage.py test`
2. `makemigrations --check --dry-run` reports no pending migrations.
3. The generated migration adds exactly two columns plus the `raw_scan` help-text
   alteration, and contains no `RunPython`.
4. A GTIN with a leading zero round-trips through the API unchanged as a string.
5. An invalid check digit and a `default_lot_quantity` of `0` are both rejected
   with 400.
6. A non-owner shared user can update both fields.
7. `ruff`/formatting clean if the project runs it in pre-commit.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Backend tests | `docker compose -f dev/docker-compose.yml exec backend python manage.py test 2>&1` | `backend_tests.txt` | "OK", 0 failures |
| 2 | No pending migrations | `docker compose -f dev/docker-compose.yml exec backend python manage.py makemigrations --check --dry-run 2>&1` | `migrations_check.txt` | "No changes detected" |
| 3 | Migration content | `cat backend/apps/routines/migrations/00*_stock_gtin*.py` | `migration.txt` | Two `AddField` + one `AlterField`, no `RunPython` |
| 4 | GTIN round-trip | Test output for the leading-zero case | `backend_tests.txt` | Test present and passing |

## Files to create/modify

| File | Action |
|------|--------|
| `backend/apps/routines/models.py` | MODIFY |
| `backend/apps/routines/migrations/00XX_stock_gtin_default_lot_quantity.py` | CREATE (generated) |
| `backend/apps/routines/serializers.py` | MODIFY |
| `backend/apps/routines/admin.py` | MODIFY |
| `backend/apps/routines/tests.py` | MODIFY |

---

## Execution evidence

**Date**: 2026-08-06

**Modified files**:
- `backend/apps/routines/models.py` — `Stock.gtin` (`CharField(14, blank)`) and
  `Stock.default_lot_quantity` (`PositiveIntegerField(null, blank, MinValueValidator(1))`);
  `StockLot.raw_scan` help_text reworded to name it as the source of product identity.
- `backend/apps/routines/migrations/0016_stock_default_lot_quantity_stock_gtin_and_more.py` — two `AddField` + one `AlterField`, no `RunPython`.
- `backend/apps/routines/serializers.py` — module-level `is_valid_gtin()` mirroring
  `frontend/src/utils/gs1.js`; both fields added to `StockSerializer.Meta.fields`
  (writable, **not** in `read_only_fields`); `validate_gtin` and
  `validate_default_lot_quantity`.
- `backend/apps/routines/admin.py` — `gtin` in `list_display` and `search_fields`;
  both fields editable in the form.
- `backend/apps/routines/tests.py` — `StockProductIdentityTest` (11 tests) and
  `SharedStockProductIdentityTest` (3 tests).

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Full backend suite (733 tests) | `docs/tasks/evidence/T029/backend_tests.txt` | PASS — `Ran 733 tests`, `OK` |
| 2 | No pending migrations | `docs/tasks/evidence/T029/migrations_check.txt` | PASS — "No changes detected" |
| 3 | Migration content | `docs/tasks/evidence/T029/migration.txt` | PASS — 2 `AddField`, 1 `AlterField`, 0 `RunPython` |
| 4 | GTIN leading-zero round trip | `docs/tasks/evidence/T029/backend_tests.txt` | PASS — `test_patch_persists_gtin_with_its_leading_zero` |
| 5 | Bad check digit + quantity 0 rejected | `docs/tasks/evidence/T029/backend_tests.txt` | PASS — `test_patch_rejects_a_bad_check_digit`, `test_patch_rejects_a_zero_default_lot_quantity` |
| 6 | Admin exposes both fields | `docs/tasks/evidence/T029/admin.txt` | PASS — both in the editable form; `gtin` in list_display/search_fields |
| 7 | ruff check + format | `docs/tasks/evidence/T029/lint.txt` | PASS — "All checks passed!", 88 files formatted |

### Design decisions

**DoD item 6 was wrong and has been corrected: only the owner writes these fields.**

The task required "a non-owner shared user can update both fields", following the
plan. Implementing it revealed that `StockViewSet.get_permissions`
(`views.py:79-82`) already restricts `update`, `partial_update` and `destroy` to
`IsOwner()` — a boundary that predates this feature: a shared user reads and
consumes a stock but never edits it. Neither the plan's decision nor this task's
DoD accounted for that.

Rather than widen a deliberate permission boundary, the user chose to keep it.
Consequence, confirmed and now pinned by tests:

- The owner fills and updates `gtin` and `default_lot_quantity`.
- A shared user **reads** both (which is what makes the quantity prefill work for
  them) and gets **403** on any attempt to write them.
- `SharedStockProductIdentityTest` asserts all three facts, so the boundary is
  documented in code rather than in a comment.

**Downstream impact on T033**: the reconciliation flow must be offered only to
the owner. The serializer already exposes `is_owner`, so the client gates on it —
a guest scanning a discrepant pack saves the lot and is not offered the update.
T033's task file has been updated accordingly.

**`is_valid_gtin` is duplicated, not shared.** The check-digit rule now exists in
Python (`serializers.py`) and JS (`utils/gs1.js:78`). Sharing it across the stack
would mean an endpoint round trip, which defeats the offline-first requirement
that put the parser on the client in the first place. The Python docstring names
its counterpart so the two stay in sync.

**No uniqueness on `gtin`.** Two stocks may legitimately carry the same code —
this is user data, not a product catalogue. `test_two_stocks_may_share_a_gtin`
pins that down.
