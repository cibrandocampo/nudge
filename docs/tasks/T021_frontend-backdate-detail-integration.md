# T021 — Frontend: back-date integration in `RoutineDetailPage`

## Context

Part of the "Backdate routine completion" feature
([docs/plans/backdate-routine-completion.md](../plans/backdate-routine-completion.md)).

T020 delivered the two primitives: a `clientCreatedAt`-aware `useLogRoutine` and
the `LogDateModal`. This task wires them into the routine detail page: split both
primary action buttons into a flex row with a small 🕐 button that opens the
modal, and thread the chosen timestamp through the log flow (including the
lot-selection detour).

**Dependencies**: T020.

## Objective

On `RoutineDetailPage`, both primary actions — "Mark as done" (`is_due`) and "Do
it now" / advance (not due) — become a flex row: the primary button at `flex: 1`
plus a narrow 🕐 button. The clock button opens `LogDateModal`; confirming logs
the routine with the chosen `client_created_at` while the audit `created_at`
stays server-assigned. The recent-history list already renders the effective
(backdated) time via `effectiveDate()` — no change needed there.

## Step 1 — Thread `clientCreatedAt` through the log flow

In `frontend/src/pages/RoutineDetailPage.jsx`:

- `runLog` accepts an optional `clientCreatedAt` and forwards it:

  ```js
  const runLog = async (lotSelections, clientCreatedAt) => {
    setCompleting(true)
    try {
      await logMutation.mutateAsync({
        routineId: Number(id),
        routineName: routine?.name,
        lotSelections,
        clientCreatedAt,
      })
    } catch (err) {
      showToast({ type: 'error', message: errorToastMessage(err, t) })
    } finally {
      setCompleting(false)
    }
  }
  ```

- `markDone` accepts an optional `clientCreatedAt` and carries it into the
  lot-selection detour so the timestamp survives `LotSelectionModal`:

  ```js
  const markDone = async (clientCreatedAt) => {
    if (routine?.requires_lot_selection) {
      const stock = findCachedStock(queryClient, routine?.stock)
      const lots = lotsForSelection(stock)
      if (lots.length === 0) {
        showToast({ type: 'error', message: t('common.actionError') })
        return
      }
      setLotModal({ lots, clientCreatedAt })
      return
    }
    await runLog(undefined, clientCreatedAt)
  }

  const handleLotConfirm = async (lotSelections) => {
    const clientCreatedAt = lotModal?.clientCreatedAt
    setLotModal(null)
    await runLog(lotSelections, clientCreatedAt)
  }
  ```

  Keep the existing auto-log-from-push `useEffect` calling `markDone()` with no
  argument (logs at `now`).

## Step 2 — Modal state + clock handler

- Add state: `const [dateModalMode, setDateModalMode] = useState(null)` where the
  value is `'due'`, `'advance'`, or `null`. (A single piece of state serves both
  rows; the value records which row opened it, though both ultimately call
  `markDone(iso)`.)
- Add a handler that mirrors the stock-depleted guard used by the primary buttons
  before opening the modal:

  ```js
  const openDateModal = (mode) => {
    if (routineStockDepleted) {
      showToast({ type: 'error', message: t('routine.detail.noStockToast') })
      return
    }
    setDateModalMode(mode)
  }
  ```

## Step 3 — Split the `is_due` button into a flex row

Wrap the existing `is_due` primary button (currently
`RoutineDetailPage.jsx:338-359`) in a flex row and add the 🕐 button beside it:

```jsx
{routine.is_due && (
  <div className={s.actionRow}>
    <button
      className={cx(shared.btn, shared.btnPrimary, s.primaryAction, (completing || routineStockDepleted) && shared.disabled)}
      onClick={() => { if (routineStockDepleted) { showToast({ type: 'error', message: t('routine.detail.noStockToast') }); return } markDone() }}
      disabled={completing}
      aria-disabled={routineStockDepleted ? 'true' : undefined}
      title={routineStockDepleted ? t('routine.detail.noStockToast') : undefined}
    >
      {completing ? t('routine.detail.logging') : t('routine.detail.markDone')}
    </button>
    <button
      type="button"
      className={cx(shared.btn, shared.btnPrimary, s.pickTimeBtn, (completing || routineStockDepleted) && shared.disabled)}
      onClick={() => openDateModal('due')}
      disabled={completing}
      aria-label={t('routine.detail.pickTimeAria')}
      title={t('routine.detail.pickTimeAria')}
      data-testid="pick-time-due"
    >
      🕐
    </button>
  </div>
)}
```

Note: the primary button loses its own `margin-bottom` (moved to `.actionRow`) —
see Step 5.

## Step 4 — Split the advance (not-due) button into a flex row

Apply the same treatment to the not-due button (`RoutineDetailPage.jsx:361-382`).
The plain primary button keeps opening the advance confirmation
(`setShowAdvanceConfirm(true)`); the 🕐 button opens the date modal **directly**
(the explicit date choice replaces the "ahead of schedule" confirm):

```jsx
{!routine.is_due && routine.is_active && (
  <div className={s.actionRow}>
    <button
      className={cx(shared.btn, shared.btnPrimary, s.primaryAction, (completing || routineStockDepleted) && shared.disabled)}
      onClick={() => { if (routineStockDepleted) { showToast({ type: 'error', message: t('routine.detail.noStockToast') }); return } setShowAdvanceConfirm(true) }}
      disabled={completing}
      aria-disabled={routineStockDepleted ? 'true' : undefined}
      title={routineStockDepleted ? t('routine.detail.noStockToast') : undefined}
    >
      {t('routine.detail.advance')}
    </button>
    <button
      type="button"
      className={cx(shared.btn, shared.btnPrimary, s.pickTimeBtn, (completing || routineStockDepleted) && shared.disabled)}
      onClick={() => openDateModal('advance')}
      disabled={completing}
      aria-label={t('routine.detail.pickTimeAria')}
      title={t('routine.detail.pickTimeAria')}
      data-testid="pick-time-advance"
    >
      🕐
    </button>
  </div>
)}
```

## Step 5 — Render the modal + CSS

- Import `LogDateModal` and render it when `dateModalMode` is set:

  ```jsx
  {dateModalMode && (
    <LogDateModal
      onConfirm={(iso) => { setDateModalMode(null); markDone(iso) }}
      onCancel={() => setDateModalMode(null)}
    />
  )}
  ```

- In `frontend/src/pages/RoutineDetailPage.module.css`:
  - Add `.actionRow { display: flex; gap: 0.5rem; margin-bottom: 1.5rem; }`.
  - Remove `margin-bottom` from `.primaryAction` (now on `.actionRow`) and make it
    `flex: 1` so it fills the row; keep `width: auto` behaviour within flex.
  - Add `.pickTimeBtn { flex: 0 0 auto; width: 3rem; padding: 0.75rem 0; font-size: 1.1rem; }`.

  Verify the primary button still reads full-width visually (~85%) with the 🕐
  button occupying the remainder.

## Step 6 — Tests

Extend `frontend/src/pages/__tests__/RoutineDetailPage.test.jsx`:

- For a due routine: the 🕐 button (`pick-time-due`) renders; clicking it opens
  the modal; confirming a chosen datetime calls the log mutation with a
  `clientCreatedAt` matching the picked instant (assert `client_created_at` in the
  request, or the mutation variables, per how the test harness mocks the API).
- Lot-selection carry-through: for a routine with `requires_lot_selection`,
  opening via 🕐 then confirming the lot modal still logs with the chosen
  `clientCreatedAt`.
- Stock-depleted: the 🕐 button shows the no-stock toast and does not open the
  modal.
- Advance row: the `pick-time-advance` button opens the date modal directly (does
  not show the advance confirmation).

## DoD — Definition of Done

1. Both action rows render a `flex: 1` primary button plus a narrow 🕐 button.
2. The plain primary buttons behave exactly as before (due logs at `now`; advance
   shows the advance confirm).
3. The 🕐 button opens `LogDateModal`; confirming logs the routine with the chosen
   `client_created_at`; `created_at` remains server-assigned (unchanged behaviour).
4. The chosen timestamp survives the `LotSelectionModal` detour.
5. The stock-depleted guard applies to the 🕐 button on both rows.
6. `RoutineDetailPage` tests cover: modal open, backdated log, lot carry-through,
   stock-depleted guard, advance-direct-open.
7. Lint and format clean.

## Evidence to produce

| # | Description | Command | File | PASS condition |
|---|-------------|---------|------|----------------|
| 1 | RoutineDetailPage tests | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run src/pages/__tests__/RoutineDetailPage.test.jsx 2>&1` | `t021_page_tests.txt` | All tests pass |
| 2 | Full frontend unit suite | `docker compose -f dev/docker-compose.yml exec frontend npx vitest run 2>&1` | `t021_full_unit.txt` | 0 failures (coverage-threshold exit code may be non-zero — judge by the failures count, per MEMORY.md) |
| 3 | Lint | `docker compose -f dev/docker-compose.yml exec frontend npm run lint 2>&1` | `t021_lint.txt` | 0 errors |
| 4 | Format check | `docker compose -f dev/docker-compose.yml exec frontend npm run format 2>&1` | `t021_format.txt` | No files reformatted (or committed after running) |

## Files to create/modify

| File | Action |
|------|--------|
| `frontend/src/pages/RoutineDetailPage.jsx` | MODIFY |
| `frontend/src/pages/RoutineDetailPage.module.css` | MODIFY |
| `frontend/src/pages/__tests__/RoutineDetailPage.test.jsx` | MODIFY |

## Execution evidence

**Date**: 2026-07-24
**Modified files**:
- `frontend/src/pages/RoutineDetailPage.jsx` — `runLog`/`markDone` accept optional `clientCreatedAt` (carried through the lot-selection detour via `lotModal.clientCreatedAt`); new `dateModalMode` state + `openDateModal` guard; both action buttons (`is_due` "Mark as done" and not-due "Do it now") wrapped in a `.actionRow` flex row with a narrow 🕐 `pick-time` button; `LogDateModal` rendered when `dateModalMode` is set; imported `LogDateModal`
- `frontend/src/pages/RoutineDetailPage.module.css` — new `.actionRow` (flex, gap, bottom margin) and `.pickTimeBtn` (narrow fixed width); `.primaryAction` changed from `width:100%`+`margin-bottom` to `flex:1` (margin now on the row)
- `frontend/src/pages/__tests__/RoutineDetailPage.test.jsx` — new describe block (4 tests: backdated log on due, time carried through lot selection, stock-depleted guard on 🕐, advance opens picker directly without the ahead-of-schedule confirm); tightened two existing `findByRole(/Mark as done/i)` queries to exact name so they target the primary button (the 🕐 aria-label also contains the phrase)

### Verification table

| # | Deliverable | Evidence file | Result |
|---|------------|---------------|--------|
| 1 | RoutineDetailPage tests (66 tests) | `docs/tasks/evidence/T021/t021_page_tests.txt` | PASS (66 passed) |
| 2 | Full frontend unit suite (85 files) | `docs/tasks/evidence/T021/t021_full_unit.txt` | PASS (1300 passed, 0 failures) |
| 3 | Frontend lint | `docs/tasks/evidence/T021/t021_lint.txt` | PASS (0 errors) |
| 4 | Prettier format (all touched files unchanged) | `docs/tasks/evidence/T021/t021_format.txt` | PASS |

### Design decisions

- **Shared `pickTimeAria` label collides with role queries**: the 🕐 button's
  accessible name ("Mark as done at a specific time") is a superstring of the
  primary button's name, so `getByRole('button', { name: /Mark as done/i })`
  became ambiguous. Rather than weaken the a11y label, the two affected existing
  tests were tightened to an exact-name match — a precision improvement, not a
  loosening. `getByText('Mark as done')` (used elsewhere) is unaffected because
  the 🕐 button's text content is the emoji, not the phrase.
- **Advance row: 🕐 skips the ahead-of-schedule confirm** (per plan): picking an
  explicit date is already a deliberate action, so the date modal opens directly.
  The plain "Do it now" button keeps the confirmation.
- **`dateModalMode` records the origin row** ('due' | 'advance') even though both
  paths call `markDone(iso)`; kept as a single state to avoid a second flag and
  to leave room for row-specific copy later.

## Code Review — APPROVED

**Date**: 2026-07-25

Independent QA — all evidence re-executed from scratch (not trusting dev-3-run).

### QA verification

| # | Phase | Deliverable | Evidence | Result |
|---|-------|------------|----------|--------|
| 1 | 3.1 | Frontend lint (eslint) | `evidence/T021/qa/eslint.txt` | PASS (exit 0, no errors) |
| 2 | 3.1 | Frontend format (prettier --check) | `evidence/T021/qa/prettier.txt` | PASS (all files styled) |
| 3 | 3.2 | Targeted unit tests (RoutineDetailPage) | `evidence/T021/qa/unit_RoutineDetailPage.txt` | PASS (70 passed) |
| 4 | 3.2b | Coverage of modified file | `evidence/T021/qa/coverage_frontend.txt` | PASS (see note) |
| 5 | 3.3 | Full frontend suite | `evidence/T021/qa/frontend_full.txt` | PASS (1304 passed, 85 files) |
| 6 | 3.4 | E2E — routine completion flow | `evidence/T021/qa/e2e_routine_completion.txt` | PASS (5 passed, chromium-dev) |
| 7 | 3.5 | Functional DoD (all behavioural, verified via unit + E2E) | — | PASS |
| 8 | 4.1 | Scope completed | — | PASS |
| 9 | 4.2 | Code review | — | PASS |

Backend lint/format/tests/coverage: **N/A** — T021 modifies zero backend files, so it cannot regress the backend.

### Coverage note (not a blocker)

`RoutineDetailPage.jsx` — 95.49% stmts / 95.91% branch / 95.32% lines. The 2 uncovered
lines (**247-251** the Edit button's offline-unreachable branch; **484** the delete
`ConfirmModal` `onCancel`) are **pre-existing**, confirmed absent from this branch's diff
(`git diff main`). Every line T021 introduced is covered — including the date-modal
`onCancel` (added a cancel-path test) and the stock-detail chevron link (3 dedicated tests).

### E2E scope rationale

No E2E spec interacts with the routine-**detail** action buttons that T021 restructured:
`markRoutineDone` (helpers/routines.js:18) clicks the dashboard **card's** `Done` button
(`RoutineCard.jsx`, untouched), and no spec references "Mark as done"/"Do it now"/`pick-time`.
Ran `routine-completion.spec.js` anyway because it exercises the shared `useLogRoutine` path
(modified by T020/T021) end-to-end — 5/5 green.

### Observations

- Clean flex-row split; the stock-depleted guard is correctly mirrored onto the pick-time
  button on both rows; the chosen timestamp is threaded through the `LotSelectionModal`
  detour via `lotModal.clientCreatedAt`.
- Two **user-requested refinements** landed in `RoutineDetailPage.jsx` during the session,
  beyond the original task scope but explicitly approved: (a) the pick-time glyph changed
  from the 🕐 emoji to the `history` lucide icon via the shared `Icon` component — this
  *better* satisfies frontend conventions than the emoji the task originally specified;
  (b) a stock-detail chevron `Link` (gated on stock accessibility via `findCachedStock`,
  reusing the `common.openDetail` i18n key). Both are covered by tests and lint/format clean.
- Non-blocking suggestion: the `history` icon + the pre-existing `pickTimeAria`
  ("Mark as done at a specific time") are slightly out of sync semantically now that the
  glyph signals "past time"; consider revisiting the aria copy if the affordance evolves.
