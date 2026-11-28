# T003 — Fix: show other recipients alongside owner in StockDetailPage

## Context

When a user views a stock shared with them (`is_owner === false`), the page
shows the owner as an avatar chip. But if the stock is also shared with
additional users, those other recipients are invisible — the current user
has no way to know who else has access.

This is a purely frontend fix. No backend changes needed: the API already
returns `shared_with_details` (a list of all users in `shared_with`) to
every user with read access, including non-owners.

**Dependencies**: None.

## Objective

In `StockDetailPage`, when the viewer is not the owner, render the owner
chip followed by chips for any other users in `shared_with_details`,
filtering out the current user (who is already viewing the page). Use the
existing `formChip` / `formChipAvatar` styles and `avatarInitial` utility
so the output is visually identical to the "Shared with" section on the
owner's view.

## Step 1 — Import `useAuth` in StockDetailPage

`avatarInitial` is already imported. Add `useAuth` from `AuthContext`:

```js
import { useAuth } from '../contexts/AuthContext'
```

Then inside the component, destructure the current user:

```js
const { user } = useAuth()
```

## Step 2 — Extend the owner section with other recipients

The existing block (lines ~205–220) renders only the owner chip. Extend it
to also render chips for other recipients:

```jsx
{stock.is_owner === false && stock.owner_username && (
  <section className={cx(shared.formSection, s.sharedBlock)} data-testid="owner-info">
    <div className={shared.formSectionHeader}>
      <span className={shared.formSectionTitle}>{t('sharing.owner')}</span>
    </div>
    <div className={shared.formChipsRow}>
      {/* Owner chip */}
      <span className={shared.formChip}>
        <span className={shared.formChipAvatar} aria-hidden="true">
          {avatarInitial({ username: stock.owner_username })}
        </span>
        <span>{stock.owner_username}</span>
      </span>

      {/* Other recipients — exclude the current user */}
      {stock.shared_with_details
        ?.filter((c) => c.username !== user?.username)
        .map((c) => (
          <span key={c.id} className={shared.formChip}>
            <span className={shared.formChipAvatar} aria-hidden="true">
              {avatarInitial(c)}
            </span>
            <span>{c.username}</span>
          </span>
        ))}
    </div>
  </section>
)}
```

No other JSX changes are needed.

## Step 3 — Update StockDetailPage tests

In `frontend/src/pages/__tests__/StockDetailPage.test.jsx`, add two new
tests inside the existing sharing describe block (or wherever the owner
test lives):

```js
it('shows other recipients alongside the owner chip when shared with multiple users', async () => {
  const sharedStock = {
    ...stock,
    is_owner: false,
    owner_username: 'alice',
    shared_with_details: [
      { id: 3, username: 'testuser', first_name: '', last_name: '' },
      { id: 4, username: 'bob', first_name: 'Bob', last_name: '' },
    ],
  }
  server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(sharedStock)))
  renderDetail()
  const section = await screen.findByTestId('owner-info')
  expect(section).toHaveTextContent('alice')  // owner
  expect(section).toHaveTextContent('bob')    // other recipient
  expect(section).not.toHaveTextContent('testuser')  // current user filtered out
})

it('shows only the owner chip when there are no other recipients', async () => {
  const sharedStock = {
    ...stock,
    is_owner: false,
    owner_username: 'alice',
    shared_with_details: [{ id: 3, username: 'testuser', first_name: '', last_name: '' }],
  }
  server.use(http.get(`${BASE}/stock/1/`, () => HttpResponse.json(sharedStock)))
  renderDetail()
  const section = await screen.findByTestId('owner-info')
  expect(section).toHaveTextContent('alice')
  expect(section).not.toHaveTextContent('testuser')
})
```

## Step 4 — Run tests

```bash
docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/pages/__tests__/StockDetailPage.test.jsx
```

All tests must pass.

## DoD — Definition of Done

1. When viewing a shared stock with multiple recipients, all chips (owner + other recipients, excluding current user) appear inside `data-testid="owner-info"`.
2. When viewing a shared stock where you are the only recipient, only the owner chip appears.
3. Frontend tests pass with zero failures.
4. Frontend lint passes.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | Frontend tests | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/pages/__tests__/StockDetailPage.test.jsx 2>&1` | `frontend_tests.txt` | All tests passed, 0 failures |
| 2 | Frontend lint | `docker compose -f dev/docker-compose.yml exec frontend npx eslint src/pages/StockDetailPage.jsx 2>&1` | `frontend_lint.txt` | No errors |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/pages/StockDetailPage.jsx` | MODIFY |
| `frontend/src/pages/__tests__/StockDetailPage.test.jsx` | MODIFY |

## Execution evidence

**Date**: 2026-05-03
**Modified files**:
- `frontend/src/pages/StockDetailPage.jsx` — import `useAuth`, destructure `user`, extend owner section to render filtered `shared_with_details` chips
- `frontend/src/pages/__tests__/StockDetailPage.test.jsx` — two new tests: multiple recipients visible (current user excluded), sole recipient shows only owner chip

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | Frontend tests (30 tests) | `docs/tasks/evidence/T003/frontend_tests.txt` | PASS |
| 2 | Frontend lint | `docs/tasks/evidence/T003/frontend_lint.txt` | PASS (no output) |

## Code Review — APPROVED

**Date**: 2026-05-03

### QA verification

| # | Deliverable | Evidence | Result |
|---|------------|----------|--------|
| 1 | Frontend lint (archivos tarea) | `evidence/T003/qa/eslint.txt` | PASS |
| 2 | Frontend format (archivos tarea) | `evidence/T003/qa/prettier_scoped.txt` | PASS |
| 3 | Unit tests StockDetailPage | `evidence/T003/qa/unit_StockDetailPage.txt` | PASS — 30/30 |
| 4 | Coverage código nuevo | `evidence/T003/qa/coverage_frontend.txt` | PASS — todo el código añadido cubierto; líneas 80, 190-192, 320 sin cubrir son pre-existentes (confirmado por `git diff main`) |
| 5 | Suite frontend completa | `evidence/T003/qa/frontend_full.txt` | PASS — 986/986, sin regresiones |
| 6 | DoD #1: chips múltiples + filtro current user | test L253 `StockDetailPage.test.jsx` | PASS |
| 7 | DoD #2: solo owner chip cuando único recipient | test L271 `StockDetailPage.test.jsx` | PASS |
| 8 | Scope completo | `git diff main` | PASS — import `useAuth`, import `avatarInitial`, `const { user }`, chips rendering |
| 9 | Code review | archivos leídos | PASS — convenciones correctas, optional chaining seguro (`user?.username`), `key={c.id}` correcto |

### Observations

- `avatarInitial` no estaba importada antes de esta tarea (a pesar de lo que decía el enunciado); se añadió correctamente en el diff.
- `HistoryPage.jsx` y `StockDetailPage.module.css` tienen format issues pre-existentes (fuera de scope de esta tarea).
