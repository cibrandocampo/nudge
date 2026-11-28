# Per-user stock group assignment

## Context

When a stock is shared with another user, the recipient currently sees the
owner's group/category tag — or no group at all if the owner hasn't set one.
The recipient has no way to organise shared stocks into their own groups
(e.g., "Insulina", "Medicamentos"). The stock detail page hides the group
picker behind the owner-only edit form.

The goal is a fully independent group assignment per user: each user
(owner and recipient alike) chooses which of their own groups a stock
belongs to. Owner's choice does not affect the recipient's view and vice
versa.

## Decisions confirmed with user

| Topic | Decision |
|-------|----------|
| Group visibility | Each user sees their own assignment; no fallback to owner's group |
| UX for recipients | Group picker in StockDetailPage (not in the edit form) |
| Cleanup on unshare | Delete the recipient's override when they are removed from `shared_with` |

## Design proposal

### New model: `UserStockGroup`

A per-user override that stores which group a given user has assigned to a
given stock. Separate from `Stock.group`, which remains the owner's
canonical assignment and is unchanged.

```
UserStockGroup
  user  (FK → User, CASCADE)
  stock (FK → Stock, CASCADE)
  group (FK → StockGroup, SET_NULL, nullable)

  UNIQUE (user, stock)
```

- Owner's group continues to live in `Stock.group` (no migration of existing
  data; no change to the edit form).
- Recipient's group lives in `UserStockGroup`. If no record exists, the
  recipient sees no group (null).

### Serializer: effective group

`StockSerializer.to_representation()` is overridden to substitute `group`
and `group_name` with the requesting user's effective assignment:

- If `stock.user == request.user` (owner): return `stock.group` as today.
- Otherwise: look up the prefetched `UserStockGroup` for that user+stock.

The viewset queryset adds a targeted Prefetch to avoid N+1 queries:

```python
Prefetch(
    'group_overrides',
    queryset=UserStockGroup.objects.select_related('group')
                                   .filter(user=request.user),
    to_attr='_my_group_override'
)
```

No changes to the write path of the existing PATCH endpoint.

### New API action: `my-group`

```
PATCH /api/stock/{id}/my-group/
Body: { "group": <int|null> }
```

- Accessible by any user who has read access to the stock (owner or shared).
- If called by the owner: updates `Stock.group` directly (keeps the single
  source of truth for the owner; the edit form continues to work as before).
- If called by a non-owner: creates or updates `UserStockGroup(user, stock,
  group)`.
- Validates that the supplied group belongs to `request.user`.
- Returns the full updated stock serialization.

### Signal: cleanup on unshare

The existing `unlink_routines_on_unshare` signal (fires on
`Stock.shared_with m2m_changed post_remove`) is extended to also delete
`UserStockGroup` records for the removed users:

```python
UserStockGroup.objects.filter(user_id__in=pk_set, stock=instance).delete()
```

### Frontend: group picker for recipients

In `StockDetailPage`, a new "Mi grupo" row is rendered when `is_owner ===
false`. It shows a `<select>` populated with the user's own groups (from
the existing `useStockGroups()` hook). Changing the value fires the new
`useSetMyStockGroup` mutation.

The owner's section is not affected; they still use the full edit form.

The InventoryPage group pill (`group_name` in the stock card) automatically
reflects the user's effective group because the serializer already returns
the right value — no frontend changes needed there.

## Scope

### What is included
- `UserStockGroup` model + migration
- Serializer override (`to_representation`) for effective `group` / `group_name`
- `my-group` PATCH action on `StockViewSet`
- Prefetch on queryset (avoid N+1)
- Signal extension: delete overrides on unshare
- Backend tests covering all new paths
- `useSetMyStockGroup` mutation hook + MSW handler
- Group picker in `StockDetailPage` (recipient only)
- Frontend tests for the new UI

### What is NOT included
- Per-user group for routines (different resource, separate feature)
- Changing how owners set their group (still via edit form / PATCH)
- InventoryPage group filter (already works once the serializer returns
  the effective group)
- Combining owner + shared-with chips in the detail page (tiny separate fix)

## Affected layers

| Layer | Impact |
|-------|--------|
| Backend (Django/DRF) | New model, migration, serializer override, new action, signal extension |
| Frontend (React/Vite) | New mutation hook, new UI section in StockDetailPage |
| Celery/Redis | None |
| Infrastructure (Docker) | None |
| Database (PostgreSQL) | One new table: `routines_userstockgroup` |

## Implementation order

1. Backend: `UserStockGroup` model + migration
2. Backend: extend `unlink_routines_on_unshare` signal to delete overrides
3. Backend: serializer `to_representation()` override + queryset Prefetch
4. Backend: `my-group` PATCH action on `StockViewSet`
5. Backend: tests
6. Frontend: MSW handler + `useSetMyStockGroup` mutation hook
7. Frontend: group picker in `StockDetailPage`
8. Frontend: tests

## Critical files

| File | Changes |
|------|---------|
| `backend/apps/routines/models.py` | Add `UserStockGroup` model; extend signal |
| `backend/apps/routines/migrations/XXXX_userstockgroup.py` | New migration |
| `backend/apps/routines/serializers.py` | Override `to_representation()` in `StockSerializer` |
| `backend/apps/routines/views.py` | Add `my-group` action; add Prefetch to queryset |
| `backend/apps/routines/tests/` | New test cases |
| `frontend/src/hooks/mutations/useSetMyStockGroup.js` | New mutation hook |
| `frontend/src/test/mocks/handlers.js` | New MSW handler |
| `frontend/src/pages/StockDetailPage.jsx` | Group picker for recipients |
| `frontend/src/pages/__tests__/StockDetailPage.test.jsx` | New test cases |
| `frontend/src/i18n/en.json` + `es.json` + `gl.json` | New i18n keys |

## Risks and considerations

- **N+1 queries**: mitigated by the targeted `Prefetch('group_overrides', ...)`
  on the viewset queryset. Must verify with Django's query count in tests.
- **Owner calling `my-group`**: allowed and updates `Stock.group` directly,
  keeping the edit form and the new endpoint consistent.
- **`group` field writability in serializer**: the existing `group` field on
  `StockSerializer` is a `PrimaryKeyRelatedField` validated against
  `request.user`'s groups — this validation remains correct and untouched
  for owner PATCH. The `to_representation()` override only affects reads.
- **Migration safety**: additive-only (new table). No existing data is
  touched; zero downtime.

## Open design decisions

None — all decisions confirmed above.
