# T005 — Backend: effective group in serializer and `my-group` action

## Context

Second backend task for the per-user stock group feature
(`docs/plans/per-user-stock-group.md`). With the `UserStockGroup` model
in place (T004), the API must now:

1. Return each user's **effective group** (owner sees `Stock.group`;
   recipient sees their `UserStockGroup.group`) in the `group` and
   `group_name` fields of every stock response.
2. Expose a `PATCH /api/stock/{id}/my-group/` endpoint that lets any user
   with read access assign the stock to one of their own groups.

**Dependencies**: T004.

## Objective

Modify `StockSerializer` to return the effective group per requesting user,
add a `Prefetch` to the viewset queryset to avoid N+1 queries, and
implement the `my_group` action on `StockViewSet`. All paths covered by
tests.

## Step 1 — Override `to_representation` in `StockSerializer`

In `backend/apps/routines/serializers.py`, locate `StockSerializer` and
add (or extend) a `to_representation` method:

```python
def to_representation(self, instance):
    data = super().to_representation(instance)
    request = self.context.get("request")
    if request and instance.user != request.user:
        # Use the prefetched list set by StockViewSet.get_queryset()
        overrides = getattr(instance, "_my_group_override", None) or []
        if overrides:
            override = overrides[0]
            data["group"] = override.group_id
            data["group_name"] = override.group.name if override.group else None
        else:
            data["group"] = None
            data["group_name"] = None
    return data
```

The existing `group` and `group_name` fields and their write-path
validation are **not changed** — only the read output is patched here.

## Step 2 — Add `Prefetch` to `StockViewSet.get_queryset()`

In `backend/apps/routines/views.py`, import `Prefetch` and
`UserStockGroup`:

```python
from django.db.models import Prefetch
from .models import UserStockGroup
```

Then in `StockViewSet.get_queryset()`, add the prefetch to the existing
chain:

```python
.prefetch_related(
    # ... existing prefetch_related entries ...
    Prefetch(
        "group_overrides",
        queryset=UserStockGroup.objects.select_related("group").filter(
            user=self.request.user
        ),
        to_attr="_my_group_override",
    ),
)
```

This loads each stock's override for the requesting user in a single
extra query for the whole list — not per stock.

## Step 3 — Add `my_group` action to `StockViewSet`

In `views.py`, add the action (import `StockGroup` if not already
imported at the top):

```python
from rest_framework import status
from rest_framework.decorators import action
from rest_framework.response import Response

# inside StockViewSet:

@action(detail=True, methods=["patch"], url_path="my-group")
def my_group(self, request, pk=None):
    """Set the requesting user's personal group for this stock."""
    stock = self.get_object()
    group_id = request.data.get("group")

    if group_id is not None:
        try:
            group = StockGroup.objects.get(id=group_id, user=request.user)
        except StockGroup.DoesNotExist:
            return Response(
                {"group": ["Invalid group."]},
                status=status.HTTP_400_BAD_REQUEST,
            )
    else:
        group = None

    if stock.user == request.user:
        # Owner: update Stock.group directly (keeps edit-form consistent)
        stock.group = group
        stock.save(update_fields=["group"])
    else:
        # Recipient: upsert UserStockGroup
        UserStockGroup.objects.update_or_create(
            user=request.user,
            stock=stock,
            defaults={"group": group},
        )

    serializer = self.get_serializer(stock)
    return Response(serializer.data)
```

Note: `action` and `Response` may already be imported — check before
adding.

## Step 4 — Add backend tests

Add a `UserStockGroupSerializerTest` class in
`backend/apps/routines/tests.py` after `UserStockGroupTest`:

```python
class UserStockGroupSerializerTest(APITestCase):
    def setUp(self):
        self.owner = User.objects.create_user("owner2", password="pw")
        self.recipient = User.objects.create_user("recip2", password="pw")
        self.owner.contacts.add(self.recipient)
        self.owner_group = StockGroup.objects.create(user=self.owner, name="Owner Group")
        self.recip_group = StockGroup.objects.create(user=self.recipient, name="Recip Group")
        self.stock = Stock.objects.create(user=self.owner, name="Ibuprofen", group=self.owner_group)
        self.stock.shared_with.add(self.recipient)

    # ── GET: effective group in serialization ─────────────────────

    def test_owner_sees_own_stock_group(self):
        self.client.force_login(self.owner)
        res = self.client.get(f"/api/stock/{self.stock.id}/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["group"], self.owner_group.id)
        self.assertEqual(res.data["group_name"], "Owner Group")

    def test_recipient_sees_null_group_before_override(self):
        self.client.force_login(self.recipient)
        res = self.client.get(f"/api/stock/{self.stock.id}/")
        self.assertEqual(res.status_code, 200)
        self.assertIsNone(res.data["group"])
        self.assertIsNone(res.data["group_name"])

    def test_recipient_sees_own_group_after_override(self):
        UserStockGroup.objects.create(
            user=self.recipient, stock=self.stock, group=self.recip_group
        )
        self.client.force_login(self.recipient)
        res = self.client.get(f"/api/stock/{self.stock.id}/")
        self.assertEqual(res.data["group"], self.recip_group.id)
        self.assertEqual(res.data["group_name"], "Recip Group")

    def test_owner_group_unaffected_by_recipient_override(self):
        UserStockGroup.objects.create(
            user=self.recipient, stock=self.stock, group=self.recip_group
        )
        self.client.force_login(self.owner)
        res = self.client.get(f"/api/stock/{self.stock.id}/")
        self.assertEqual(res.data["group"], self.owner_group.id)

    # ── PATCH my-group ─────────────────────────────────────────────

    def test_recipient_can_set_group(self):
        self.client.force_login(self.recipient)
        res = self.client.patch(
            f"/api/stock/{self.stock.id}/my-group/",
            {"group": self.recip_group.id},
            format="json",
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["group"], self.recip_group.id)
        self.assertTrue(
            UserStockGroup.objects.filter(
                user=self.recipient, stock=self.stock, group=self.recip_group
            ).exists()
        )

    def test_recipient_can_clear_group(self):
        UserStockGroup.objects.create(
            user=self.recipient, stock=self.stock, group=self.recip_group
        )
        self.client.force_login(self.recipient)
        res = self.client.patch(
            f"/api/stock/{self.stock.id}/my-group/", {"group": None}, format="json"
        )
        self.assertEqual(res.status_code, 200)
        self.assertIsNone(res.data["group"])

    def test_recipient_cannot_use_other_users_group(self):
        other_group = StockGroup.objects.create(user=self.owner, name="Owner Private")
        self.client.force_login(self.recipient)
        res = self.client.patch(
            f"/api/stock/{self.stock.id}/my-group/",
            {"group": other_group.id},
            format="json",
        )
        self.assertEqual(res.status_code, 400)

    def test_owner_my_group_updates_stock_group(self):
        new_group = StockGroup.objects.create(user=self.owner, name="New Owner Group")
        self.client.force_login(self.owner)
        res = self.client.patch(
            f"/api/stock/{self.stock.id}/my-group/",
            {"group": new_group.id},
            format="json",
        )
        self.assertEqual(res.status_code, 200)
        self.stock.refresh_from_db()
        self.assertEqual(self.stock.group, new_group)

    def test_my_group_not_accessible_to_non_shared_user(self):
        stranger = User.objects.create_user("stranger", password="pw")
        self.client.force_login(stranger)
        res = self.client.patch(
            f"/api/stock/{self.stock.id}/my-group/", {"group": None}, format="json"
        )
        self.assertEqual(res.status_code, 404)
```

## Step 5 — Run tests

```bash
docker compose -f dev/docker-compose.yml exec backend python manage.py test apps.routines
```

All tests must pass.

## DoD — Definition of Done

1. `GET /api/stock/{id}/` returns `group: null, group_name: null` for a
   recipient who has not set an override.
2. After `PATCH /api/stock/{id}/my-group/` with a valid group, the same
   GET returns the recipient's group.
3. The owner's `group` is never affected by a recipient's override.
4. Supplying another user's group ID to `my-group` returns HTTP 400.
5. A user with no access to the stock gets HTTP 404.
6. Backend tests pass with zero failures.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Backend tests | `docker compose -f dev/docker-compose.yml exec backend python manage.py test apps.routines 2>&1` | `backend_tests.txt` | "OK" in output, 0 failures |
| 2 | Recipient group is null before override | `curl -s -X GET http://localhost:8000/api/stock/<id>/ -H "Authorization: Bearer <token>" 2>&1` | `recipient_get.txt` | `"group": null` in response |
| 3 | Backend lint | `docker compose -f dev/docker-compose.yml exec backend ruff check apps/routines/ 2>&1` | `backend_lint.txt` | No errors |

## Files to create/modify

| File | Action |
|------|--------|
| `backend/apps/routines/serializers.py` | MODIFY |
| `backend/apps/routines/views.py` | MODIFY |
| `backend/apps/routines/tests.py` | MODIFY |

## Execution evidence

**Date**: 2026-05-03
**Modified files**:
- `backend/apps/routines/serializers.py` — added `to_representation` to `StockSerializer`; recipients see their `UserStockGroup.group` (or null); owners see `Stock.group` unchanged
- `backend/apps/routines/views.py` — imported `UserStockGroup`; added `_my_group_override` Prefetch to `get_queryset()`; added `my_group` PATCH action to `StockViewSet`
- `backend/apps/routines/tests.py` — added `UserStockGroupSerializerTest` with 9 tests covering GET serialization and PATCH my-group

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Backend tests pass (277 total, 0 failures) | `docs/tasks/evidence/T005/backend_tests.txt` | PASS |
| 2 | Recipient group is null before override (live HTTP) | `docs/tasks/evidence/T005/recipient_get.txt` | PASS — `"group": null` |
| 3 | Backend lint | `docs/tasks/evidence/T005/backend_lint.txt` | PASS — "All checks passed!" |

### Design decisions

- `to_representation` only patches read output for non-owners; the write path (`validate_group`) is untouched so owner-only group validation remains in place.
- After `update_or_create` in `my_group`, `stock._my_group_override` is set manually on the in-memory instance so the response reflects the new override without an extra DB round-trip.
- The Prefetch uses `to_attr="_my_group_override"` (leading underscore) to avoid colliding with the real `group_overrides` related manager.
