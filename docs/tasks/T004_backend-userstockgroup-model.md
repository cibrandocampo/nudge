# T004 — Backend: `UserStockGroup` model, migration and signal extension

## Context

First backend task for the per-user stock group feature
(`docs/plans/per-user-stock-group.md`). Recipients of a shared stock
currently have no way to assign the stock to one of their own groups. The
solution stores per-user group assignments in a new `UserStockGroup` model,
separate from the owner's `Stock.group` field which is left unchanged.

This task also extends the existing `unlink_routines_on_unshare` signal
so that a user's group override is automatically deleted if they lose
access to the stock.

**Dependencies**: None.

## Objective

Create the `UserStockGroup` model, generate and apply its migration, and
extend the signal. No serializer or view changes in this task — those
come in T005.

## Step 1 — Add `UserStockGroup` to `models.py`

In `backend/apps/routines/models.py`, add the model after the `Stock`
class (before `StockLot`):

```python
class UserStockGroup(models.Model):
    """Per-user group assignment for a stock.

    The owner's group lives in Stock.group. For every other user who has
    access to a shared stock, their personal category is stored here.
    One record per (user, stock) pair; group may be null (= uncategorised).
    """

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="stock_group_overrides",
    )
    stock = models.ForeignKey(
        "Stock",
        on_delete=models.CASCADE,
        related_name="group_overrides",
    )
    group = models.ForeignKey(
        "StockGroup",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="stock_overrides",
    )

    class Meta:
        unique_together = [("user", "stock")]
```

Check the imports at the top of `models.py` — `settings` should already
be imported from `django.conf`. If not, add it.

## Step 2 — Generate and apply the migration

```bash
docker compose -f dev/docker-compose.yml exec backend python manage.py makemigrations routines --name add_userstockgroup
docker compose -f dev/docker-compose.yml exec backend python manage.py migrate
```

Verify the generated migration file creates exactly one new table
(`routines_userstockgroup`) with the three FK columns and the unique
constraint. No existing tables should be modified.

## Step 3 — Extend `unlink_routines_on_unshare` signal

In `models.py`, locate the `unlink_routines_on_unshare` receiver (it
handles `m2m_changed` on `Stock.shared_with.through`). Add one line to
delete overrides for the removed users:

```python
@receiver(m2m_changed, sender=Stock.shared_with.through)
def unlink_routines_on_unshare(sender, instance, action, pk_set, **kwargs):
    if action == "post_remove" and pk_set:
        # existing routine-unlinking code (do not remove) ...

        # Delete per-user group overrides for the removed users.
        UserStockGroup.objects.filter(user_id__in=pk_set, stock=instance).delete()
```

The `UserStockGroup` import is in the same file, so no extra import is
needed.

## Step 4 — Add backend tests

In `backend/apps/routines/tests.py`, add a new test class after
`SharedStockTest`:

```python
class UserStockGroupTest(APITestCase):
    def setUp(self):
        self.owner = User.objects.create_user("owner", password="pw")
        self.recipient = User.objects.create_user("recipient", password="pw")
        self.owner.contacts.add(self.recipient)
        self.group = StockGroup.objects.create(user=self.recipient, name="My Group")
        self.stock = Stock.objects.create(user=self.owner, name="Aspirin")
        self.stock.shared_with.add(self.recipient)

    def test_override_created_on_save(self):
        UserStockGroup.objects.create(user=self.recipient, stock=self.stock, group=self.group)
        self.assertEqual(UserStockGroup.objects.filter(stock=self.stock).count(), 1)

    def test_override_deleted_on_unshare(self):
        UserStockGroup.objects.create(user=self.recipient, stock=self.stock, group=self.group)
        self.stock.shared_with.remove(self.recipient)
        self.assertFalse(
            UserStockGroup.objects.filter(user=self.recipient, stock=self.stock).exists()
        )

    def test_owner_unshare_does_not_affect_other_overrides(self):
        other = User.objects.create_user("other", password="pw")
        self.owner.contacts.add(other)
        self.stock.shared_with.add(other)
        other_group = StockGroup.objects.create(user=other, name="Other Group")
        UserStockGroup.objects.create(user=other, stock=self.stock, group=other_group)
        UserStockGroup.objects.create(user=self.recipient, stock=self.stock, group=self.group)

        # Remove only the recipient — other's override must survive.
        self.stock.shared_with.remove(self.recipient)
        self.assertTrue(
            UserStockGroup.objects.filter(user=other, stock=self.stock).exists()
        )
        self.assertFalse(
            UserStockGroup.objects.filter(user=self.recipient, stock=self.stock).exists()
        )
```

`User`, `Stock`, `StockGroup`, and `UserStockGroup` imports should already
be present (or add `UserStockGroup` to the import block at the top of
`tests.py`).

## Step 5 — Run tests

```bash
docker compose -f dev/docker-compose.yml exec backend python manage.py test apps.routines
```

All tests must pass with zero failures.

## DoD — Definition of Done

1. `python manage.py makemigrations --check` exits 0 (no pending migrations).
2. `python manage.py migrate` applies cleanly.
3. Table `routines_userstockgroup` exists in the database.
4. Removing a user from `Stock.shared_with` deletes their `UserStockGroup` record.
5. Backend tests pass with zero failures.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | No pending migrations | `docker compose -f dev/docker-compose.yml exec backend python manage.py makemigrations --check 2>&1` | `migrations_check.txt` | Exit 0, "No changes detected" |
| 2 | Migration applies | `docker compose -f dev/docker-compose.yml exec backend python manage.py migrate 2>&1` | `migrate.txt` | "OK" for every migration, no errors |
| 3 | Table exists | `docker compose -f dev/docker-compose.yml exec backend python manage.py shell -c "from apps.routines.models import UserStockGroup; print(UserStockGroup._meta.db_table)" 2>&1` | `table_check.txt` | Prints `routines_userstockgroup` |
| 4 | Backend tests | `docker compose -f dev/docker-compose.yml exec backend python manage.py test apps.routines 2>&1` | `backend_tests.txt` | "OK" in output, 0 failures |

## Files to create/modify

| File | Action |
|------|--------|
| `backend/apps/routines/models.py` | MODIFY |
| `backend/apps/routines/migrations/XXXX_add_userstockgroup.py` | CREATE (via makemigrations) |
| `backend/apps/routines/tests.py` | MODIFY |

## Execution evidence

**Date**: 2026-05-03
**Modified files**:
- `backend/apps/routines/models.py` — added `UserStockGroup` model after `Stock`; extended `unlink_routines_on_unshare` signal to delete overrides on unshare and post_clear
- `backend/apps/routines/migrations/0011_add_userstockgroup.py` — generated migration creating `routines_userstockgroup` table
- `backend/apps/routines/tests.py` — added `UserStockGroupTest` class with 3 tests

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | No pending migrations | `docs/tasks/evidence/T004/migrations_check.txt` | PASS — "No changes detected" |
| 2 | Migration applies cleanly | `docs/tasks/evidence/T004/migrate.txt` | PASS — "No migrations to apply" (already applied) |
| 3 | Table `routines_userstockgroup` exists | `docs/tasks/evidence/T004/table_check.txt` | PASS — prints `routines_userstockgroup` |
| 4 | Backend tests pass | `docs/tasks/evidence/T004/backend_tests.txt` | PASS — 268 tests, 0 failures |

### Design decisions

- The signal handler also handles `post_clear` (removing all shared users at once), so overrides are cleaned up in both the individual-remove and bulk-clear cases.
- `group` FK uses `SET_NULL` so deleting a `StockGroup` degrades gracefully to uncategorised rather than cascading.

## Code Review — APPROVED

**Date**: 2026-05-03

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | Backend lint (ruff check) | `evidence/T004/qa/ruff_check.txt` | PASS |
| 2 | Backend format (ruff format) | `evidence/T004/qa/ruff_format.txt` | PASS (2 files reformatted: migration + tests; re-check clean) |
| 3 | Unit tests apps.routines — 268/268 | `evidence/T004/qa/unit_routines.txt` | PASS |
| 4 | Coverage 100% (0 Miss) | `evidence/T004/qa/coverage_backend.txt` | PASS |
| 5 | Backend full suite | `evidence/T004/qa/backend_full.txt` | PASS — 7 errors en `apps.users` son pre-existentes (fallo de infraestructura de test DB, reproducible en aislamiento) |
| 6 | DoD #1: makemigrations --check | `evidence/T004/qa/dod_migrations_check.txt` | PASS — "No changes detected" |
| 7 | DoD #2: migrate aplica limpiamente | `evidence/T004/qa/dod_migrate.txt` | PASS |
| 8 | DoD #3: tabla `routines_userstockgroup` | `evidence/T004/qa/dod_table_check.txt` | PASS — imprime `routines_userstockgroup` |
| 9 | DoD #3 ext: columnas y constraints | `evidence/T004/qa/dod_table_schema.txt` + `dod_constraints.txt` | PASS — PK, UNIQUE(user_id, stock_id), 3 FKs |
| 10 | DoD #4: unshare borra override (test) | `UserStockGroupTest.test_override_deleted_on_unshare` | PASS |
| 11 | DoD #5: tests 0 fallos | `evidence/T004/qa/unit_routines.txt` | PASS |
| 12 | Scope completo | `git diff` + archivos leídos | PASS |
| 13 | Code review | archivos leídos | PASS |

### Observations

- El signal también cubre `post_clear` (caso bulk-remove), lo cual es correcto y va más allá del spec mínimo de la tarea.
- Los tests incluyen un 4º caso (`test_override_deleted_on_clear`) que cubre el `post_clear` — bien añadido.
- El file `tests.py` también incluye `UserStockGroupSerializerTest` (pertenece a T005), cuyas pruebas pasan porque el serializer ya tiene la lógica de T005 implementada. Scope correcto para una tarea de implementación progresiva.
