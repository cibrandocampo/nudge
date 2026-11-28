# T006 — Frontend: `useSetMyStockGroup` hook and group picker in StockDetailPage

## Context

Final task for the per-user stock group feature
(`docs/plans/per-user-stock-group.md`). The backend now returns the
effective `group` / `group_name` per user (T005) and exposes
`PATCH /api/stock/{id}/my-group/`. This task wires the frontend:
a new mutation hook, a group picker section visible only to recipients
in `StockDetailPage`, and the corresponding tests.

**Dependencies**: T005.

## Objective

Non-owner users who view a shared stock see a "Mi grupo" section with a
`<select>` populated with their own groups. Changing the selection calls
`PATCH /api/stock/{id}/my-group/` and the card updates instantly. Owners
do not see this section (they use the existing edit form).

## Step 1 — Add i18n keys

Add the following key to **all three** translation files
(`frontend/src/i18n/en.json`, `es.json`, `gl.json`):

```json
"stockDetail.myGroup": "My group"          // en
"stockDetail.myGroup": "Mi grupo"           // es
"stockDetail.myGroup": "O meu grupo"        // gl
```

Place it near the other `stockDetail.*` keys.

## Step 2 — Create `useSetMyStockGroup` mutation hook

Create `frontend/src/hooks/mutations/useSetMyStockGroup.js`:

```js
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '../../api/client'

export function useSetMyStockGroup() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ stockId, group }) =>
      api.patch(`/stock/${stockId}/my-group/`, { group }).then((r) => r.json()),
    onSuccess: (data) => {
      qc.setQueryData(['stock', data.id], data)
      qc.setQueryData(['stock'], (prev = []) =>
        prev.map((s) => (s.id === data.id ? data : s)),
      )
    },
  })
}
```

Pattern follows the existing `useConsumeStock` hook (`onSuccess` updates
both the single-item cache key and the list cache).

## Step 3 — Add MSW handler for `my-group`

In `frontend/src/test/mocks/handlers.js`, add a handler for the new
endpoint. Place it near the other stock handlers:

```js
http.patch(`${BASE}/stock/:id/my-group/`, async ({ params, request }) => {
  const body = await request.json()
  // Return the mock stock with the updated group fields.
  return HttpResponse.json({
    ...mockStock,
    id: Number(params.id),
    group: body.group ?? null,
    group_name: body.group ? 'Test Group' : null,
  })
}),
```

`mockStock` is the existing mock object already defined in `handlers.js`.

## Step 4 — Add group picker to `StockDetailPage`

In `frontend/src/pages/StockDetailPage.jsx`:

**a)** Import the new hook at the top:

```js
import { useSetMyStockGroup } from '../hooks/mutations/useSetMyStockGroup'
```

**b)** Instantiate the mutation inside the component:

```js
const setMyGroup = useSetMyStockGroup()
```

**c)** Add the "Mi grupo" section after the owner/shared-with blocks.
It must be visible only when `isOwner` is `false`:

```jsx
{!isOwner && (
  <section className={cx(shared.formSection, s.sharedBlock)} data-testid="my-group-section">
    <div className={shared.formSectionHeader}>
      <span className={shared.formSectionTitle}>{t('stockDetail.myGroup')}</span>
    </div>
    <select
      className={shared.input}
      value={stock.group ?? ''}
      onChange={(e) => {
        const val = e.target.value
        setMyGroup.mutate({ stockId: stock.id, group: val === '' ? null : Number(val) })
      }}
    >
      <option value="">{t('stockForm.groupNone')}</option>
      {groups.map((g) => (
        <option key={g.id} value={g.id}>
          {g.name}
        </option>
      ))}
    </select>
  </section>
)}
```

`groups` is already fetched by `useStockGroups()` earlier in the component
(returns the current user's own groups). `t('stockForm.groupNone')` reuses
the existing i18n key ("None" / "Ninguno" / "Ningún").

## Step 5 — Add MSW handler for stock groups (if not present)

Check `handlers.js` for a `GET /stock-groups/` handler. If absent, add:

```js
http.get(`${BASE}/stock-groups/`, () =>
  HttpResponse.json({ results: [{ id: 10, name: 'Test Group', display_order: 0 }] }),
),
```

## Step 6 — Add frontend tests

In `frontend/src/pages/__tests__/StockDetailPage.test.jsx`, add a new
describe block for the group picker:

```js
describe('my-group picker (recipient)', () => {
  const sharedStock = { ...stock, is_owner: false, owner_username: 'alice', group: null, group_name: null }

  beforeEach(() => {
    server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(sharedStock)))
  })

  it('renders the group picker when the user is not the owner', async () => {
    renderDetail()
    expect(await screen.findByTestId('my-group-section')).toBeInTheDocument()
  })

  it('does not render the group picker when the user is the owner', async () => {
    server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(stock)))
    renderDetail()
    await screen.findByText('Water filter')  // wait for load
    expect(screen.queryByTestId('my-group-section')).not.toBeInTheDocument()
  })

  it('calls my-group mutation when the select changes', async () => {
    const { user } = renderDetail()
    const select = await screen.findByTestId('my-group-section').then(
      (s) => within(s).getByRole('combobox'),
    )
    await user.selectOptions(select, '10')
    // MSW handler returns group: 10; check cache update via re-render
    await waitFor(() => expect(select.value).toBe('10'))
  })
})
```

Import `within` from `@testing-library/react` if not already imported.

## Step 7 — Run all relevant tests

```bash
docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/pages/__tests__/StockDetailPage.test.jsx
```

All tests must pass.

Then run the full frontend suite to check for regressions:

```bash
docker compose -f dev/docker-compose.yml exec frontend npx vitest run 2>&1
```

## DoD — Definition of Done

1. "Mi grupo" section visible in StockDetailPage only when `is_owner === false`.
2. `<select>` shows the user's own groups (from `useStockGroups()`).
3. Changing the select calls `PATCH /api/stock/{id}/my-group/` and updates the cached stock.
4. Section not rendered for owners.
5. Frontend tests pass with zero failures.
6. Full vitest suite passes (no regressions).

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | StockDetailPage tests | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/pages/__tests__/StockDetailPage.test.jsx 2>&1` | `frontend_detail_tests.txt` | All tests passed, 0 failures |
| 2 | Full frontend suite | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run 2>&1` | `frontend_all_tests.txt` | All tests passed, 0 failures |
| 3 | Frontend lint | `docker compose -f dev/docker-compose.yml exec frontend npx eslint src/pages/StockDetailPage.jsx src/hooks/mutations/useSetMyStockGroup.js 2>&1` | `frontend_lint.txt` | No errors |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/hooks/mutations/useSetMyStockGroup.js` | CREATE |
| `frontend/src/test/mocks/handlers.js` | MODIFY |
| `frontend/src/pages/StockDetailPage.jsx` | MODIFY |
| `frontend/src/pages/__tests__/StockDetailPage.test.jsx` | MODIFY |
| `frontend/src/i18n/en.json` | MODIFY |
| `frontend/src/i18n/es.json` | MODIFY |
| `frontend/src/i18n/gl.json` | MODIFY |

## Execution evidence

**Date**: 2026-05-03
**Modified files**:
- `frontend/src/i18n/en.json` — added `stockDetail.myGroup: "My group"`
- `frontend/src/i18n/es.json` — added `stockDetail.myGroup: "Mi grupo"`
- `frontend/src/i18n/gl.json` — added `stockDetail.myGroup: "O meu grupo"`
- `frontend/src/hooks/mutations/useSetMyStockGroup.js` — created; `useMutation` hook calling `PATCH /stock/{id}/my-group/`, updates `['stock', id]` and `['stock']` caches on success
- `frontend/src/test/mocks/handlers.js` — added `PATCH /stock/:id/my-group/` handler returning updated group fields
- `frontend/src/pages/StockDetailPage.jsx` — imported `useSetMyStockGroup`; added group picker section (visible only when `!isOwner`)
- `frontend/src/pages/__tests__/StockDetailPage.test.jsx` — added `my-group picker (recipient)` describe block with 3 tests; inner beforeEach sets up stock-groups handler with a real group so `selectOptions` works

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | StockDetailPage tests (33 total) | `docs/tasks/evidence/T006/frontend_detail_tests.txt` | PASS |
| 2 | Full frontend suite (989 total, 0 failures) | `docs/tasks/evidence/T006/frontend_all_tests.txt` | PASS |
| 3 | Frontend lint | `docs/tasks/evidence/T006/frontend_lint.txt` | PASS — no output (no errors) |

### Design decisions

- The inner `beforeEach` in the `my-group picker` describe block overrides the stock-groups handler with a group `{ id: 10, name: 'Test Group' }` so the `selectOptions(select, '10')` test has an actual option to select.
- The `useSetMyStockGroup` hook uses plain `useMutation` (not `useOfflineMutation`) since group assignment is not a critical operation that requires offline queuing.
- After `onSuccess`, only `['stock', id]` and `['stock']` are updated; no dashboard or entries invalidation needed since group assignment doesn't affect those views.
