import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { Route, Routes, useNavigationType } from 'react-router-dom'
import { clear, enqueue, list } from '../../offline/queue'
import { mockNetworkError } from '../../test/mocks/handlers'
import { server } from '../../test/mocks/server'
import { renderWithProviders } from '../../test/helpers'
import { REFUSED_PATTERN } from '../../utils/haptics'
import RoutineDetailPage from '../RoutineDetailPage'

// Reachability as the page reads it; true unless a test flips it (and resets
// it in its own `finally`). Same pattern as Layout / SettingsPage tests.
const reachableRef = { current: true }
vi.mock('../../hooks/useServerReachable', () => ({
  useServerReachable: () => reachableRef.current,
}))

const BASE = 'http://localhost/api'

// The rare actions live in «More» (T152): open it, then take the item.
async function menuItem(user, name) {
  await user.click(await screen.findByRole('button', { name: 'More actions' }))
  return screen.getByRole('menuitem', { name })
}

// How the page was reached: a delete must replace the deleted routine's entry.
function NavType() {
  return <span data-testid="nav-type">{useNavigationType()}</span>
}

function renderDetail(overrides = {}) {
  return renderWithProviders(
    <Routes>
      <Route path="/routines/:id" element={<RoutineDetailPage />} />
      <Route
        path="/"
        element={
          <>
            <div>Home</div>
            <NavType />
          </>
        }
      />
    </Routes>,
    { initialEntries: ['/routines/1'], ...overrides },
  )
}

// Not due by the clock either: the page reads due / overdue from `next_due_at` (routineStatus).
const NOT_DUE_AT = new Date(Date.now() + 48 * 3600000).toISOString()

const routine = {
  id: 1,
  name: 'Take vitamins',
  description: 'Daily vitamins',
  interval_hours: 24,
  is_active: true,
  is_due: true,
  is_overdue: true,
  hours_until_due: -2,
  next_due_at: new Date(Date.now() - 2 * 3600000).toISOString(),
  created_at: '2025-01-15T10:00:00Z',
  stock_name: 'Vitamin D',
  stock_quantity: 10,
  stock_usage: 1,
  stock: 1,
}

// Stock used to feed the lot-selection modal — T063 derives the list from
// this cached stock instead of a dedicated endpoint.
const stockForLotSelection = {
  id: 1,
  name: 'Vitamin D',
  quantity: 10,
  lots: [
    { id: 1, lot_number: 'LOT-A', expiry_date: '2099-01-01', quantity: 2, created_at: '2026-01-01T00:00:00Z' },
    { id: 2, lot_number: 'LOT-B', expiry_date: '2099-06-01', quantity: 5, created_at: '2026-01-02T00:00:00Z' },
  ],
}
const stockListHandler = http.get(`${BASE}/stock/`, () => HttpResponse.json([stockForLotSelection]))

describe('RoutineDetailPage', () => {
  beforeEach(() => {
    server.use(
      http.get(`${BASE}/routines/1/`, () => HttpResponse.json(routine)),
      http.get(`${BASE}/routines/1/entries/`, () =>
        HttpResponse.json([{ id: 10, created_at: '2025-02-20T09:00:00Z', notes: null }]),
      ),
    )
  })

  it('shows loading state', () => {
    renderDetail()
    expect(screen.getByTestId('spinner')).toBeInTheDocument()
  })

  it('shows error state on API failure', async () => {
    server.use(http.get(`${BASE}/routines/1/`, () => HttpResponse.error()))
    renderDetail()
    await waitFor(() => expect(screen.getByText(/Could not load data/)).toBeInTheDocument())
  })

  it('shows not found when routine is null', async () => {
    server.use(http.get(`${BASE}/routines/1/`, () => new HttpResponse(null, { status: 404 })))
    renderDetail()
    await waitFor(() => expect(screen.getByText('Routine not found.')).toBeInTheDocument())
  })

  it('renders routine name and description', async () => {
    renderDetail()
    await waitFor(() => expect(screen.getByText('Take vitamins')).toBeInTheDocument())
    expect(screen.getByText('Daily vitamins')).toBeInTheDocument()
  })

  it('renders interval, status, and next due meta', async () => {
    renderDetail()
    await waitFor(() => expect(screen.getByText('Take vitamins')).toBeInTheDocument())
    expect(screen.getByText('Every day')).toBeInTheDocument()
    expect(screen.getByText('Active')).toBeInTheDocument()
  })

  it('renders stock info', async () => {
    renderDetail()
    await waitFor(() => expect(screen.getByText(/Vitamin D/)).toBeInTheDocument())
  })

  it('paints the stock row with the severity dot derived from the cached stock', async () => {
    // Severity contract is the post-T164 3-tier ('critical' | 'low' | 'ok').
    // The legacy 'out' literal was removed; passing it would yield no dot.
    server.use(
      http.get(`${BASE}/stock/`, () =>
        HttpResponse.json([{ ...stockForLotSelection, quantity: 0, stock_severity: 'critical' }]),
      ),
    )
    renderDetail()
    const dot = await screen.findByTestId('stock-severity-dot')
    expect(dot.className).toContain('dotDanger')
  })

  it('paints the stock dot warning when severity is "low"', async () => {
    server.use(
      http.get(`${BASE}/stock/`, () =>
        HttpResponse.json([{ ...stockForLotSelection, quantity: 2, stock_severity: 'low' }]),
      ),
    )
    renderDetail()
    const dot = await screen.findByTestId('stock-severity-dot')
    expect(dot.className).toContain('dotWarning')
  })

  it('paints the stock dot success when severity is "ok"', async () => {
    server.use(
      http.get(`${BASE}/stock/`, () =>
        HttpResponse.json([{ ...stockForLotSelection, quantity: 10, stock_severity: 'ok' }]),
      ),
    )
    renderDetail()
    const dot = await screen.findByTestId('stock-severity-dot')
    expect(dot.className).toContain('dotSuccess')
  })

  it('omits the severity dot until the stock cache resolves', async () => {
    renderDetail()
    await waitFor(() => expect(screen.getByText(/Vitamin D/)).toBeInTheDocument())
    expect(screen.queryByTestId('stock-severity-dot')).not.toBeInTheDocument()
  })

  it('shows mark as done button when due', async () => {
    renderDetail()
    await waitFor(() => expect(screen.getByText('Mark as done')).toBeInTheDocument())
  })

  it('shows error when mark done fails', async () => {
    server.use(http.post(`${BASE}/routines/1/log/`, () => new HttpResponse(null, { status: 500 })))
    const { user } = renderDetail()
    await waitFor(() => expect(screen.getByText('Mark as done')).toBeInTheDocument())
    await user.click(screen.getByText('Mark as done'))
    await waitFor(() => expect(screen.getByText(/Something went wrong/)).toBeInTheDocument())
  })

  it('a log queued offline keeps what the routine had, its entry count too, for a discard', async () => {
    await clear()
    const plain = { ...routine, stock: null, stock_name: null, stock_quantity: null, entry_count: 3 }
    server.use(
      http.get(`${BASE}/routines/1/`, () => HttpResponse.json(plain)),
      mockNetworkError('post', '/routines/1/log/'),
    )
    const { user } = renderDetail()
    await waitFor(() => expect(screen.getByText('Mark as done')).toBeInTheDocument())
    await user.click(screen.getByText('Mark as done'))

    await waitFor(async () => expect(await list()).toHaveLength(1))
    const [entry] = await list()
    expect(entry.rollbackArgs.previous).toEqual({
      next_due_at: plain.next_due_at,
      last_entry_at: null,
      hours_until_due: -2,
      entry_count: 3,
    })
    await clear()
  })

  it('shows error when toggle active fails', async () => {
    server.use(http.patch(`${BASE}/routines/1/`, () => new HttpResponse(null, { status: 500 })))
    const { user } = renderDetail()
    const deactivate = await menuItem(user, 'Deactivate')
    await user.click(deactivate)
    await waitFor(() => expect(screen.getByText(/Something went wrong/)).toBeInTheDocument())
  })

  it('marks as done and refreshes', async () => {
    let logCalled = false
    server.use(
      http.post(`${BASE}/routines/1/log/`, () => {
        logCalled = true
        return HttpResponse.json({ id: 1 }, { status: 201 })
      }),
    )
    const { user } = renderDetail()
    await waitFor(() => expect(screen.getByText('Mark as done')).toBeInTheDocument())
    await user.click(screen.getByText('Mark as done'))
    await waitFor(() => expect(logCalled).toBe(true))
  })

  it('toggles active state', async () => {
    let patched = false
    server.use(
      http.patch(`${BASE}/routines/1/`, () => {
        patched = true
        return HttpResponse.json({ ...routine, is_active: false })
      }),
    )
    const { user } = renderDetail()
    const deactivate = await menuItem(user, 'Deactivate')
    await user.click(deactivate)
    await waitFor(() => expect(patched).toBe(true))
  })

  it('shows delete confirmation and deletes', async () => {
    const { user } = renderDetail()
    const deleteBtn = await menuItem(user, 'Delete routine')
    await user.click(deleteBtn)
    // Confirm modal should appear
    expect(screen.getByText(/Delete "Take vitamins"/)).toBeInTheDocument()
    await user.click(screen.getAllByText('Delete').find((btn) => btn.closest('[role="dialog"]')))
    await waitFor(() => expect(screen.getByText('Home')).toBeInTheDocument())
    expect(screen.getByTestId('nav-type')).toHaveTextContent('REPLACE')
    expect(screen.getByTestId('nav-type')).toHaveTextContent('REPLACE')
  })

  it('Cancel in the delete confirmation keeps the routine', async () => {
    const deletes = []
    server.use(
      http.delete(`${BASE}/routines/1/`, () => {
        deletes.push(1)
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const { user } = renderDetail()
    await user.click(await menuItem(user, 'Delete routine'))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByText('Take vitamins')).toBeInTheDocument()
    expect(deletes).toEqual([])
  })

  it('renders recent history entries', async () => {
    const { user } = renderDetail()
    expect(await screen.findByRole('heading', { level: 2, name: 'Recent history' })).toBeInTheDocument()
    expect(await menuItem(user, 'View history')).toHaveAttribute('href', '/history?type=routines&routine=1')
  })

  it('shows lot selection modal when routine requires_lot_selection', async () => {
    server.use(
      http.get(`${BASE}/routines/1/`, () => HttpResponse.json({ ...routine, requires_lot_selection: true })),
      stockListHandler,
    )
    const { user, queryClient } = renderDetail()
    await waitFor(() => expect(screen.getByText('Mark as done')).toBeInTheDocument())
    await waitFor(() => expect(queryClient.getQueryData(['stock'])).toBeTruthy())

    await user.click(screen.getByText('Mark as done'))

    await waitFor(() => expect(screen.getByText('Select items to consume')).toBeInTheDocument())
  })

  it('confirms lot selection and calls log with lot_selections', async () => {
    let logBody = null
    server.use(
      http.get(`${BASE}/routines/1/`, () => HttpResponse.json({ ...routine, requires_lot_selection: true })),
      stockListHandler,
      http.post(`${BASE}/routines/1/log/`, async ({ request }) => {
        logBody = await request.json()
        return HttpResponse.json({ id: 1 }, { status: 201 })
      }),
    )

    const { user, queryClient } = renderDetail()
    await waitFor(() => expect(screen.getByText('Mark as done')).toBeInTheDocument())
    await waitFor(() => expect(queryClient.getQueryData(['stock'])).toBeTruthy())

    await user.click(screen.getByText('Mark as done'))
    await waitFor(() => expect(screen.getByText('Select items to consume')).toBeInTheDocument())

    await user.click(screen.getByText('LOT-A'))
    await user.click(screen.getByText('Confirm'))

    await waitFor(() => expect(logBody).not.toBeNull())
    expect(logBody.lot_selections).toEqual([{ lot_id: 1, quantity: 1 }])
  })

  it('multi mode: pre-distributes and confirms with stepper', async () => {
    let logBody = null
    server.use(
      http.get(`${BASE}/routines/1/`, () =>
        HttpResponse.json({ ...routine, stock_usage: 3, requires_lot_selection: true }),
      ),
      stockListHandler,
      http.post(`${BASE}/routines/1/log/`, async ({ request }) => {
        logBody = await request.json()
        return HttpResponse.json({ id: 1 }, { status: 201 })
      }),
    )

    const { user, queryClient } = renderDetail()
    await waitFor(() => expect(screen.getByText('Mark as done')).toBeInTheDocument())
    await waitFor(() => expect(queryClient.getQueryData(['stock'])).toBeTruthy())

    await user.click(screen.getByText('Mark as done'))
    await waitFor(() => expect(screen.getByText(/Distribute 3 units across lots/)).toBeInTheDocument())

    // FEFO pre-distributes: LOT-A=2, LOT-B=1 → total=3/3
    expect(screen.getByText(/3\/3/)).toBeInTheDocument()

    await user.click(screen.getByText('Confirm'))

    await waitFor(() => expect(logBody).not.toBeNull())
    expect(logBody.lot_selections).toEqual([
      { lot_id: 1, quantity: 2 },
      { lot_id: 2, quantity: 1 },
    ])
  })

  it('cancels lot selection modal without logging', async () => {
    let logCalled = false
    server.use(
      http.get(`${BASE}/routines/1/`, () => HttpResponse.json({ ...routine, requires_lot_selection: true })),
      stockListHandler,
      http.post(`${BASE}/routines/1/log/`, () => {
        logCalled = true
        return HttpResponse.json({ id: 1 }, { status: 201 })
      }),
    )

    const { user, queryClient } = renderDetail()
    await waitFor(() => expect(screen.getByText('Mark as done')).toBeInTheDocument())
    await waitFor(() => expect(queryClient.getQueryData(['stock'])).toBeTruthy())

    await user.click(screen.getByText('Mark as done'))
    await waitFor(() => expect(screen.getByText('Select items to consume')).toBeInTheDocument())

    await user.click(screen.getByText('Cancel'))

    expect(logCalled).toBe(false)
    expect(screen.queryByText('Select items to consume')).not.toBeInTheDocument()
  })

  it('shows error when delete fails', async () => {
    server.use(http.delete(`${BASE}/routines/1/`, () => new HttpResponse(null, { status: 500 })))
    const { user } = renderDetail()
    const deleteBtn = await menuItem(user, 'Delete routine')
    await user.click(deleteBtn)
    await user.click(screen.getAllByText('Delete').find((btn) => btn.closest('[role="dialog"]')))
    await waitFor(() => expect(screen.getByText(/Something went wrong/)).toBeInTheDocument())
  })

  it('auto-marks done when opened with action=mark-done', async () => {
    let logCalled = false
    server.use(
      http.post(`${BASE}/routines/1/log/`, () => {
        logCalled = true
        return HttpResponse.json({ id: 1 }, { status: 201 })
      }),
    )
    renderWithProviders(
      <Routes>
        <Route path="/routines/:id" element={<RoutineDetailPage />} />
        <Route path="/" element={<div>Home</div>} />
      </Routes>,
      { initialEntries: ['/routines/1?action=mark-done'] },
    )
    await waitFor(() => expect(logCalled).toBe(true))
  })

  it('shows error when no lots are available for selection (empty stock cache)', async () => {
    server.use(
      http.get(`${BASE}/routines/1/`, () => HttpResponse.json({ ...routine, requires_lot_selection: true })),
      // Empty stock list → findCachedStock returns undefined → no lots.
      http.get(`${BASE}/stock/`, () => HttpResponse.json([])),
    )
    const { user } = renderDetail()
    await waitFor(() => expect(screen.getByText('Mark as done')).toBeInTheDocument())
    await user.click(screen.getByText('Mark as done'))
    await waitFor(() => expect(screen.getByText(/Something went wrong/)).toBeInTheDocument())
  })

  it('shows error when lot confirm log fails', async () => {
    server.use(
      http.get(`${BASE}/routines/1/`, () =>
        HttpResponse.json({ ...routine, requires_lot_selection: true, stock_usage: 1 }),
      ),
      stockListHandler,
      http.post(`${BASE}/routines/1/log/`, () => new HttpResponse(null, { status: 500 })),
    )
    const { user, queryClient } = renderDetail()
    await waitFor(() => expect(screen.getByText('Mark as done')).toBeInTheDocument())
    await waitFor(() => expect(queryClient.getQueryData(['stock'])).toBeTruthy())

    await user.click(screen.getByText('Mark as done'))
    await waitFor(() => expect(screen.getByText('Select items to consume')).toBeInTheDocument())

    await user.click(screen.getByText('LOT-A'))
    await user.click(screen.getByText('Confirm'))

    await waitFor(() => expect(screen.getByText(/Something went wrong/)).toBeInTheDocument())
  })

  it('shows interval in hours for non-standard intervals', async () => {
    server.use(http.get(`${BASE}/routines/1/`, () => HttpResponse.json({ ...routine, interval_hours: 8 })))
    renderDetail()
    await waitFor(() => expect(screen.getByText('Every 8h')).toBeInTheDocument())
  })

  it('shows "Due now" when next_due_at is null', async () => {
    server.use(http.get(`${BASE}/routines/1/`, () => HttpResponse.json({ ...routine, next_due_at: null })))
    renderDetail()
    await waitFor(() => expect(screen.getByText('Due now')).toBeInTheDocument())
  })

  it('shows notes on entries that have notes', async () => {
    server.use(
      http.get(`${BASE}/routines/1/entries/`, () =>
        HttpResponse.json([{ id: 10, created_at: '2025-02-20T09:00:00Z', notes: 'took with meal' }]),
      ),
    )
    renderDetail()
    await waitFor(() => expect(screen.getByText('took with meal')).toBeInTheDocument())
  })

  it('does not show stock info when stock_name is null', async () => {
    server.use(http.get(`${BASE}/routines/1/`, () => HttpResponse.json({ ...routine, stock_name: null })))
    renderDetail()
    await waitFor(() => expect(screen.getByText('Take vitamins')).toBeInTheDocument())
    expect(screen.queryByText(/Vitamin D/)).not.toBeInTheDocument()
  })

  it('shows interval in weeks', async () => {
    server.use(http.get(`${BASE}/routines/1/`, () => HttpResponse.json({ ...routine, interval_hours: 168 })))
    renderDetail()
    await waitFor(() => expect(screen.getByText('Every week')).toBeInTheDocument())
  })

  it('shows interval in months', async () => {
    server.use(http.get(`${BASE}/routines/1/`, () => HttpResponse.json({ ...routine, interval_hours: 720 })))
    renderDetail()
    await waitFor(() => expect(screen.getByText('Every month')).toBeInTheDocument())
  })

  it('shows interval in years', async () => {
    server.use(http.get(`${BASE}/routines/1/`, () => HttpResponse.json({ ...routine, interval_hours: 8760 })))
    renderDetail()
    await waitFor(() => expect(screen.getByText('Every year')).toBeInTheDocument())
  })

  it('shows advance button when routine is not due but active', async () => {
    server.use(
      http.get(`${BASE}/routines/1/`, () =>
        HttpResponse.json({
          ...routine,
          is_due: false,
          is_overdue: false,
          next_due_at: NOT_DUE_AT,
          hours_until_due: 48,
        }),
      ),
    )
    renderDetail()
    await waitFor(() => expect(screen.getByText('Do it now')).toBeInTheDocument())
  })

  it('shows inactive status and activate button', async () => {
    server.use(
      http.get(`${BASE}/routines/1/`, () =>
        HttpResponse.json({ ...routine, is_active: false, is_due: false, next_due_at: NOT_DUE_AT }),
      ),
    )
    const { user } = renderDetail()
    await waitFor(() => expect(screen.getByText('Inactive')).toBeInTheDocument())
    expect(await menuItem(user, 'Activate')).toBeInTheDocument()
  })

  it('renders back link and edit button', async () => {
    renderDetail()
    await waitFor(() => expect(screen.getByText('Back to routines')).toBeInTheDocument())
    // T182: pencil is a `<button>` so it can show the offline toast.
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument()
  })

  it('the edit button opens the routine form', async () => {
    const { user } = renderWithProviders(
      <Routes>
        <Route path="/routines/:id" element={<RoutineDetailPage />} />
        <Route path="/routines/:id/edit" element={<div>Edit form</div>} />
      </Routes>,
      { initialEntries: ['/routines/1'] },
    )
    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    expect(screen.getByText('Edit form')).toBeInTheDocument()
  })

  it('offline, the edit button stays put and says the form is unavailable', async () => {
    reachableRef.current = false
    try {
      const { user } = renderDetail()
      await user.click(await screen.findByRole('button', { name: 'Edit' }))
      expect(await screen.findByText('This section is not available offline.')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument()
    } finally {
      reachableRef.current = true
    }
  })

  it('shows next due with both relative and absolute datetime', async () => {
    const futureDate = new Date(Date.now() + 3 * 24 * 3600000) // ~3 days from now
    server.use(
      http.get(`${BASE}/routines/1/`, () =>
        HttpResponse.json({ ...routine, next_due_at: futureDate.toISOString(), is_due: false }),
      ),
    )
    renderDetail()
    await waitFor(() => expect(screen.getByText('Take vitamins')).toBeInTheDocument())
    // Should contain the separator · between relative and absolute parts
    const nextDueValue = screen.getByText(/·/)
    expect(nextDueValue).toBeInTheDocument()
  })

  it('shows stock summary and per-log usage in separate rows', async () => {
    const { container } = renderDetail()
    await waitFor(() => expect(screen.getByText('Take vitamins')).toBeInTheDocument())
    // Stock row: "10 × Vitamin D"
    expect(container.textContent).toMatch(/10 × Vitamin D/)
    // Per-log row: separate label "Per log" + value "1 u." (DOM nodes
    // concatenate without spaces in textContent, so allow optional
    // whitespace between label and value).
    expect(container.textContent).toMatch(/Per log\s*1 u\./)
  })
})

describe('RoutineDetailPage — advance button', () => {
  const notDueRoutine = {
    id: 1,
    name: 'Take vitamins',
    interval_hours: 24,
    is_active: true,
    is_due: false,
    requires_lot_selection: false,
    next_due_at: NOT_DUE_AT,
    stock_name: null,
    stock_quantity: null,
    stock_usage: null,
    stock: null,
  }

  beforeEach(() => {
    server.use(
      http.get(`${BASE}/routines/1/`, () => HttpResponse.json(notDueRoutine)),
      http.get(`${BASE}/routines/1/entries/`, () => HttpResponse.json([])),
    )
  })

  it('shows advance button when not due and active', async () => {
    renderDetail()
    await waitFor(() => expect(screen.getByText('Do it now')).toBeInTheDocument())
    expect(screen.queryByText('Mark as done')).not.toBeInTheDocument()
  })

  it('does not show advance button when due', async () => {
    server.use(
      http.get(`${BASE}/routines/1/`, () =>
        HttpResponse.json({
          ...notDueRoutine,
          is_due: true,
          next_due_at: new Date(Date.now() - 3600000).toISOString(),
        }),
      ),
    )
    renderDetail()
    await waitFor(() => expect(screen.getByText('Mark as done')).toBeInTheDocument())
    expect(screen.queryByText('Do it now')).not.toBeInTheDocument()
  })

  it('offers Mark as done when the cached flags say not due but the due time has passed', async () => {
    server.use(
      http.get(`${BASE}/routines/1/`, () =>
        HttpResponse.json({ ...notDueRoutine, next_due_at: new Date(Date.now() - 3600000).toISOString() }),
      ),
    )
    renderDetail()
    await waitFor(() => expect(screen.getByText('Mark as done')).toBeInTheDocument())
    expect(screen.queryByText('Do it now')).not.toBeInTheDocument()
  })

  it('does not show advance button when inactive', async () => {
    server.use(http.get(`${BASE}/routines/1/`, () => HttpResponse.json({ ...notDueRoutine, is_active: false })))
    renderDetail()
    await waitFor(() => expect(screen.getByText('Take vitamins')).toBeInTheDocument())
    expect(screen.queryByText('Do it now')).not.toBeInTheDocument()
  })

  it('shows confirmation modal when advance button clicked', async () => {
    const { user } = renderDetail()
    await waitFor(() => expect(screen.getByText('Do it now')).toBeInTheDocument())
    await user.click(screen.getByText('Do it now'))
    expect(screen.getByText('Log this routine ahead of schedule?')).toBeInTheDocument()
  })

  it('logs routine after advance confirmation', async () => {
    let logCalled = false
    server.use(
      http.post(`${BASE}/routines/1/log/`, () => {
        logCalled = true
        return HttpResponse.json({ id: 1 }, { status: 201 })
      }),
    )
    const { user } = renderDetail()
    await waitFor(() => expect(screen.getByText('Do it now')).toBeInTheDocument())
    await user.click(screen.getByText('Do it now'))
    await user.click(screen.getAllByText('Do it now')[1])
    await waitFor(() => expect(logCalled).toBe(true))
  })

  it('cancels advance confirmation without logging', async () => {
    let logCalled = false
    server.use(
      http.post(`${BASE}/routines/1/log/`, () => {
        logCalled = true
        return HttpResponse.json({ id: 1 }, { status: 201 })
      }),
    )
    const { user } = renderDetail()
    await waitFor(() => expect(screen.getByText('Do it now')).toBeInTheDocument())
    await user.click(screen.getByText('Do it now'))
    await user.click(screen.getByText('Cancel'))
    expect(logCalled).toBe(false)
    expect(screen.queryByText('Log this routine ahead of schedule?')).not.toBeInTheDocument()
  })

  it('shows error when advance log fails', async () => {
    server.use(http.post(`${BASE}/routines/1/log/`, () => new HttpResponse(null, { status: 500 })))
    const { user } = renderDetail()
    await waitFor(() => expect(screen.getByText('Do it now')).toBeInTheDocument())
    await user.click(screen.getByText('Do it now'))
    await user.click(screen.getAllByText('Do it now')[1])
    await waitFor(() => expect(screen.getByText(/Something went wrong/)).toBeInTheDocument())
  })

  it('does not deactivate offline: says so, nothing queued (#258)', async () => {
    await clear()
    server.use(mockNetworkError('patch', '/routines/1/'))
    const { user } = renderDetail()
    await waitFor(() => expect(screen.getByText('Take vitamins')).toBeInTheDocument())
    await user.click(await menuItem(user, 'Deactivate'))
    expect(await screen.findByText('Action not available offline')).toBeInTheDocument()
    expect(await list()).toHaveLength(0)
    await clear()
  })

  it('does not delete offline: says so, nothing queued (#258)', async () => {
    await clear()
    server.use(mockNetworkError('delete', '/routines/1/'))
    const { user } = renderDetail()
    await waitFor(() => expect(screen.getByText('Take vitamins')).toBeInTheDocument())
    await user.click(await menuItem(user, 'Delete routine'))
    // ConfirmModal exposes its confirm button with the routine.detail.delete label
    const confirmButtons = screen.getAllByText('Delete')
    await user.click(confirmButtons[confirmButtons.length - 1])
    expect(await screen.findByText('Action not available offline')).toBeInTheDocument()
    expect(await list()).toHaveLength(0)
    await clear()
  })

  it('shows the owner username when the routine is shared with the current user', async () => {
    const sharedRoutine = { ...routine, is_owner: false, owner_display_name: 'alice' }
    server.use(http.get(`${BASE}/routines/1/`, () => HttpResponse.json(sharedRoutine)))
    renderDetail()
    await screen.findByText('Take vitamins')
    expect(screen.getByText('Owner')).toBeInTheDocument()
    expect(screen.getByText('alice')).toBeInTheDocument()
  })

  it('hides Edit/Delete/toggle-active for shared users (owner-only writes)', async () => {
    // Backend ``IsOwner`` permission rejects update/destroy from non-owners
    // with 403 "Only the owner can modify this resource." We avoid letting
    // the user click into a guaranteed failure: the three owner-only
    // actions disappear when ``is_owner === false``.
    const sharedRoutine = { ...routine, is_owner: false, owner_display_name: 'alice' }
    server.use(http.get(`${BASE}/routines/1/`, () => HttpResponse.json(sharedRoutine)))
    const { user } = renderDetail()
    await screen.findByText('Take vitamins')
    expect(screen.queryByRole('button', { name: /^edit$/i })).not.toBeInTheDocument()
    // «More» holds only the history — read access is allowed for shared users.
    await user.click(screen.getByRole('button', { name: 'More actions' }))
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['View history'])
  })

  it('keeps Edit/Delete/toggle-active visible for owners', async () => {
    // Pinned alongside the previous test: dropping the wrapping condition
    // would make the previous one pass while breaking this one.
    server.use(http.get(`${BASE}/routines/1/`, () => HttpResponse.json({ ...routine, is_owner: true })))
    const { user } = renderDetail()
    await screen.findByText('Take vitamins')
    // T182: Edit is a `<button>` (not a `<Link>`) so it can show the offline toast.
    expect(screen.getByRole('button', { name: /^edit$/i })).toBeInTheDocument()
    // ``is_active: true`` so the item reads "Deactivate".
    await user.click(screen.getByRole('button', { name: 'More actions' }))
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'View history',
      'Deactivate',
      'Delete routine',
    ])
  })

  it('renders the shared-with chips when the owner has shared the routine', async () => {
    const ownedShared = {
      ...routine,
      is_owner: true,
      shared_with_details: [{ id: 20, first_name: 'Bob', last_name: 'Smith', email: 'bob@example.com' }],
    }
    server.use(http.get(`${BASE}/routines/1/`, () => HttpResponse.json(ownedShared)))
    renderDetail()
    const block = await screen.findByTestId('shared-with-info')
    expect(within(block).getByText('Shared with')).toBeInTheDocument()
    // Post-T197: chips render the display label (fullName).
    expect(within(block).getByText('Bob Smith')).toBeInTheDocument()
  })

  it('shared user sees owner alone in "Owner" section and other recipients in "Shared with"', async () => {
    // Owner is singular — the "Propietario" section must contain ONLY
    // the owner chip. Other recipients (excluding the viewer) move to a
    // sibling "Shared with" section. Viewer is filtered out by id.
    const sharedRoutine = {
      ...routine,
      is_owner: false,
      owner_display_name: 'alice',
      shared_with_details: [
        // id=1 matches the viewer (default test user) → filtered out.
        { id: 1, first_name: '', last_name: '', email: 'testuser@example.com' },
        { id: 31, first_name: 'Carol', last_name: '', email: 'carol@example.com' },
      ],
    }
    server.use(http.get(`${BASE}/routines/1/`, () => HttpResponse.json(sharedRoutine)))
    renderDetail()
    const ownerSection = await screen.findByTestId('owner-info')
    expect(ownerSection).toHaveTextContent('Owner')
    expect(ownerSection).toHaveTextContent('alice')
    expect(ownerSection).not.toHaveTextContent('Carol')
    const sharedSection = screen.getByTestId('shared-with-info')
    expect(sharedSection).toHaveTextContent('Shared with')
    expect(sharedSection).toHaveTextContent('Carol')
    expect(sharedSection).not.toHaveTextContent('alice')
  })

  it('shared user sees no "Shared with" section when they are the only recipient', async () => {
    const sharedRoutine = {
      ...routine,
      is_owner: false,
      owner_display_name: 'alice',
      // id=1 matches the viewer → no "other" recipients left.
      shared_with_details: [{ id: 1, first_name: '', last_name: '', email: 'testuser@example.com' }],
    }
    server.use(http.get(`${BASE}/routines/1/`, () => HttpResponse.json(sharedRoutine)))
    renderDetail()
    await screen.findByTestId('owner-info')
    expect(screen.queryByTestId('shared-with-info')).not.toBeInTheDocument()
  })
})

describe('RoutineDetailPage — stock-depleted disables action buttons', () => {
  // The backend rejects POST /api/routines/{id}/log/ with 422
  // `insufficient_stock` when the linked stock can't satisfy `stock_usage`.
  // The UI must not let the user click into a guaranteed failure: both the
  // "Mark as done" (when due) and "Do it now" (advance, when not due)
  // buttons stay rendered (so the user understands the routine has an
  // action) but disabled and tooltipped, matching the dashboard card.

  it('marks the "Mark as done" button as aria-disabled when the linked stock is depleted', async () => {
    const depletedRoutine = {
      ...routine,
      is_due: true,
      is_overdue: true,
      stock: 9,
      stock_name: 'Descaler tablets',
      stock_quantity: 0,
      stock_quantity_available: 0,
      stock_usage: 1,
    }
    server.use(http.get(`${BASE}/routines/1/`, () => HttpResponse.json(depletedRoutine)))
    renderDetail()
    // The button is *not* `disabled` (so click can fire and surface the
    // toast); the no-stock state is communicated via `aria-disabled` and
    // the title attribute. Matches the dashboard card pattern. Exact name so
    // it targets the primary button, not the 🕐 pick-time button whose
    // aria-label ("Mark as done at a specific time") also contains the phrase.
    const button = await screen.findByRole('button', { name: 'Mark as done' })
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button.getAttribute('title')).toMatch(/no stock/i)
  })

  it('marks the "Do it now" button as aria-disabled when not due and stock is depleted', async () => {
    const depletedRoutine = {
      ...routine,
      is_due: false,
      is_overdue: false,
      next_due_at: NOT_DUE_AT,
      is_active: true,
      stock: 9,
      stock_name: 'Descaler tablets',
      stock_quantity: 0,
      stock_quantity_available: 0,
      stock_usage: 1,
    }
    server.use(http.get(`${BASE}/routines/1/`, () => HttpResponse.json(depletedRoutine)))
    renderDetail()
    const button = await screen.findByRole('button', { name: /Do it now/i })
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button.getAttribute('title')).toMatch(/no stock/i)
  })

  it('clicking "Mark as done" with no stock fires the no-stock toast and does not log', async () => {
    // The stock-depleted branch on the click handler is the visible
    // counterpart of `aria-disabled`: instead of silently swallowing
    // the click, we surface the localised explainer. Defends against
    // the user wondering "why doesn't the button work?".
    const logCalls = []
    server.use(
      http.post(`${BASE}/routines/1/log/`, () => {
        logCalls.push(true)
        return new HttpResponse(null, { status: 201 })
      }),
      http.get(`${BASE}/routines/1/`, () =>
        HttpResponse.json({
          ...routine,
          is_due: true,
          is_overdue: true,
          stock: 9,
          stock_name: 'Descaler tablets',
          stock_quantity: 0,
          stock_quantity_available: 0,
          stock_usage: 1,
        }),
      ),
    )
    navigator.vibrate = vi.fn()
    const { user } = renderDetail()
    const button = await screen.findByRole('button', { name: 'Mark as done' })
    await user.click(button)
    expect(await screen.findByText(/no stock available/i)).toBeInTheDocument()
    expect(logCalls).toHaveLength(0)
    expect(navigator.vibrate).toHaveBeenCalledWith(REFUSED_PATTERN)
    delete navigator.vibrate
  })

  it('clicking "Do it now" with no stock fires the no-stock toast and does not advance', async () => {
    server.use(
      http.get(`${BASE}/routines/1/`, () =>
        HttpResponse.json({
          ...routine,
          is_due: false,
          is_overdue: false,
          next_due_at: NOT_DUE_AT,
          is_active: true,
          stock: 9,
          stock_name: 'Descaler tablets',
          stock_quantity: 0,
          stock_quantity_available: 0,
          stock_usage: 1,
        }),
      ),
    )
    const { user } = renderDetail()
    const button = await screen.findByRole('button', { name: /Do it now/i })
    await user.click(button)
    expect(await screen.findByText(/no stock available/i)).toBeInTheDocument()
    // The advance confirmation modal would render this header on success.
    expect(screen.queryByText(/Log this routine ahead of schedule/i)).not.toBeInTheDocument()
  })

  it('due later today: amber border and Mark as done, by the clock in the owner timezone', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-18T10:00:00Z'))
    try {
      server.use(
        http.get(`${BASE}/routines/1/`, () =>
          HttpResponse.json({
            ...routine,
            is_due: false,
            is_overdue: false,
            user_timezone: 'UTC',
            next_due_at: '2026-12-18T18:00:00Z',
          }),
        ),
      )
      const { container } = renderDetail()
      expect(await screen.findByText('Mark as done')).toBeInTheDocument()
      expect(container.querySelector('[class*="cardBorderWarning"]')).toBeInTheDocument()
      expect(container.querySelector('[class*="cardBorderDanger"]')).not.toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the "not due" border when stock is depleted (T106 reverses the T173 follow-up)', async () => {
    // The border says when, like the card's dot; the stock row carries the
    // depletion (see "colour meaning" below).
    const depletedRoutine = {
      ...routine,
      is_due: false,
      is_overdue: false,
      next_due_at: NOT_DUE_AT,
      stock: 9,
      stock_name: 'Descaler tablets',
      stock_quantity: 0,
      stock_quantity_available: 0,
      stock_usage: 1,
    }
    server.use(http.get(`${BASE}/routines/1/`, () => HttpResponse.json(depletedRoutine)))
    const { container } = renderDetail()
    await screen.findByText(/Take vitamins/)
    expect(container.querySelector('[class*="cardBorderSuccess"]')).toBeInTheDocument()
    expect(container.querySelector('[class*="cardBorderDanger"]')).not.toBeInTheDocument()
  })

  it('forces the stock dot to danger when the routine query says depleted, even if cached stock still reports "low"', async () => {
    // Reproduces the post Mark-done lag: the routine query refetched fast
    // (its `stock_quantity_available` dropped to 0) but the `['stock']`
    // cache hasn't been refreshed yet so it still carries the previous
    // severity. Without the routine-driven escalation the dot would stay
    // orange ("low") next to the red "Out of stock · <stock>" row.
    const depletedRoutine = {
      ...routine,
      is_due: true,
      is_overdue: true,
      stock: 9,
      stock_name: 'Descaler tablets',
      stock_quantity: 0,
      stock_quantity_available: 0,
      stock_usage: 1,
    }
    server.use(
      http.get(`${BASE}/routines/1/`, () => HttpResponse.json(depletedRoutine)),
      // Stale stock list still carries severity='low' (orange).
      http.get(`${BASE}/stock/`, () =>
        HttpResponse.json([{ ...stockForLotSelection, id: 9, quantity: 1, stock_severity: 'low' }]),
      ),
    )
    renderDetail()
    const dot = await screen.findByTestId('stock-severity-dot')
    expect(dot.className).toContain('dotDanger')
    expect(dot.className).not.toContain('dotWarning')
  })

  describe('Notifications meta row (T189)', () => {
    async function renderWithRoutine(extra) {
      server.use(http.get(`${BASE}/routines/1/`, () => HttpResponse.json({ ...routine, ...extra })))
      renderDetail()
      // Wait for the page to mount; the meta row sits next to the title.
      await waitFor(() => expect(screen.getByText('Take vitamins')).toBeInTheDocument())
      return screen.getByTestId('notifications-row-value')
    }

    it('renders "Daily" when reminder_mode is daily', async () => {
      const value = await renderWithRoutine({
        reminder_mode: 'daily',
        reminder_interval_minutes: 120,
        respect_quiet_hours: true,
      })
      expect(value).toHaveTextContent('Daily')
      // Sanity: the interval label must NOT leak into the daily output.
      expect(value).not.toHaveTextContent('Every')
    })

    it('renders interval + "respects quiet hours" for intensive mode with respect=true', async () => {
      const value = await renderWithRoutine({
        reminder_mode: 'intensive',
        reminder_interval_minutes: 120,
        respect_quiet_hours: true,
      })
      expect(value).toHaveTextContent('Every 2 hours, respects quiet hours')
    })

    it('renders interval + "ignores quiet hours" for intensive mode with respect=false', async () => {
      const value = await renderWithRoutine({
        reminder_mode: 'intensive',
        reminder_interval_minutes: 60,
        respect_quiet_hours: false,
      })
      expect(value).toHaveTextContent('Every hour, ignores quiet hours')
    })

    it('picks the 480 min interval label for 8h cadence', async () => {
      const value = await renderWithRoutine({
        reminder_mode: 'intensive',
        reminder_interval_minutes: 480,
        respect_quiet_hours: true,
      })
      expect(value).toHaveTextContent('Every 8 hours, respects quiet hours')
    })
  })
})

describe('RoutineDetailPage — back-date completion (pick-time button)', () => {
  beforeEach(() => {
    server.use(
      http.get(`${BASE}/routines/1/`, () => HttpResponse.json(routine)),
      http.get(`${BASE}/routines/1/entries/`, () => HttpResponse.json([])),
    )
  })

  it('logs with the chosen client_created_at when using the pick-time button (due)', async () => {
    let logBody = null
    server.use(
      http.post(`${BASE}/routines/1/log/`, async ({ request }) => {
        logBody = await request.json()
        return HttpResponse.json({ id: 1 }, { status: 201 })
      }),
    )
    const { user } = renderDetail()
    await waitFor(() => expect(screen.getByText('Mark as done')).toBeInTheDocument())

    await user.click(screen.getByTestId('pick-time-due'))
    const input = await screen.findByTestId('log-date-input')
    fireEvent.change(input, { target: { value: '2026-07-24T09:00' } })
    await user.click(screen.getByTestId('log-date-confirm'))

    await waitFor(() => expect(logBody).not.toBeNull())
    // The audit created_at is server-assigned; only client_created_at carries
    // the user's chosen (back-dated) instant.
    expect(new Date(logBody.client_created_at).getTime()).toBe(new Date('2026-07-24T09:00').getTime())
  })

  it('carries the chosen time through lot selection (requires_lot_selection)', async () => {
    let logBody = null
    server.use(
      http.get(`${BASE}/routines/1/`, () => HttpResponse.json({ ...routine, requires_lot_selection: true })),
      stockListHandler,
      http.post(`${BASE}/routines/1/log/`, async ({ request }) => {
        logBody = await request.json()
        return HttpResponse.json({ id: 1 }, { status: 201 })
      }),
    )
    const { user, queryClient } = renderDetail()
    await waitFor(() => expect(screen.getByText('Mark as done')).toBeInTheDocument())
    await waitFor(() => expect(queryClient.getQueryData(['stock'])).toBeTruthy())

    await user.click(screen.getByTestId('pick-time-due'))
    fireEvent.change(await screen.findByTestId('log-date-input'), { target: { value: '2026-07-24T09:00' } })
    await user.click(screen.getByTestId('log-date-confirm'))

    // Date modal closed → lot selection modal takes over, still holding the time.
    await waitFor(() => expect(screen.getByText('Select items to consume')).toBeInTheDocument())
    await user.click(screen.getByText('LOT-A'))
    await user.click(screen.getByText('Confirm'))

    await waitFor(() => expect(logBody).not.toBeNull())
    expect(logBody.lot_selections).toEqual([{ lot_id: 1, quantity: 1 }])
    expect(new Date(logBody.client_created_at).getTime()).toBe(new Date('2026-07-24T09:00').getTime())
  })

  it('shows the no-stock toast and no modal when clicking pick-time on depleted stock', async () => {
    const logCalls = []
    server.use(
      http.post(`${BASE}/routines/1/log/`, () => {
        logCalls.push(true)
        return new HttpResponse(null, { status: 201 })
      }),
      http.get(`${BASE}/routines/1/`, () =>
        HttpResponse.json({
          ...routine,
          is_due: true,
          is_overdue: true,
          stock: 9,
          stock_name: 'Descaler tablets',
          stock_quantity: 0,
          stock_quantity_available: 0,
          stock_usage: 1,
        }),
      ),
    )
    const { user } = renderDetail()
    const pick = await screen.findByTestId('pick-time-due')
    await user.click(pick)
    expect(await screen.findByText(/no stock available/i)).toBeInTheDocument()
    expect(screen.queryByTestId('log-date-input')).not.toBeInTheDocument()
    expect(logCalls).toHaveLength(0)
  })

  it('opens the date picker directly from the advance pick-time button (no advance confirm)', async () => {
    server.use(
      http.get(`${BASE}/routines/1/`, () =>
        HttpResponse.json({
          ...routine,
          is_due: false,
          is_overdue: false,
          next_due_at: NOT_DUE_AT,
          hours_until_due: 48,
        }),
      ),
    )
    const { user } = renderDetail()
    await waitFor(() => expect(screen.getByText('Do it now')).toBeInTheDocument())

    await user.click(screen.getByTestId('pick-time-advance'))
    expect(await screen.findByTestId('log-date-input')).toBeInTheDocument()
    // The explicit date choice replaces the "ahead of schedule" confirmation.
    expect(screen.queryByText('Log this routine ahead of schedule?')).not.toBeInTheDocument()
  })

  it('closes the date picker without logging when cancelled', async () => {
    const logCalls = []
    server.use(
      http.post(`${BASE}/routines/1/log/`, () => {
        logCalls.push(true)
        return HttpResponse.json({ id: 1 }, { status: 201 })
      }),
    )
    const { user } = renderDetail()
    await waitFor(() => expect(screen.getByText('Mark as done')).toBeInTheDocument())

    await user.click(screen.getByTestId('pick-time-due'))
    expect(await screen.findByTestId('log-date-input')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByTestId('log-date-input')).not.toBeInTheDocument()
    expect(logCalls).toHaveLength(0)
  })
})

describe('RoutineDetailPage — stock detail link', () => {
  beforeEach(() => {
    server.use(
      http.get(`${BASE}/routines/1/`, () => HttpResponse.json(routine)),
      http.get(`${BASE}/routines/1/entries/`, () => HttpResponse.json([])),
    )
  })

  it('renders a chevron link to the stock detail when the linked stock is accessible', async () => {
    server.use(stockListHandler)
    const { queryClient } = renderDetail()
    await waitFor(() => expect(screen.getByText('Mark as done')).toBeInTheDocument())
    await waitFor(() => expect(queryClient.getQueryData(['stock'])).toBeTruthy())

    const link = await screen.findByTestId('stock-detail-link')
    // routine.stock === 1 → /inventory/1.
    expect(link).toHaveAttribute('href', '/inventory/1')
  })

  it('hides the stock chevron link when the linked stock is not accessible (not in cache)', async () => {
    // Empty stock list → findCachedStock returns undefined → no link, even
    // though stock_name still renders from the routine payload.
    server.use(http.get(`${BASE}/stock/`, () => HttpResponse.json([])))
    const { queryClient } = renderDetail()
    await waitFor(() => expect(screen.getByText('Mark as done')).toBeInTheDocument())
    await waitFor(() => expect(queryClient.getQueryData(['stock'])).toEqual([]))

    expect(screen.getByTestId('stock-row-value')).toBeInTheDocument()
    expect(screen.queryByTestId('stock-detail-link')).not.toBeInTheDocument()
  })

  it('hides the stock chevron link when the routine has no linked stock', async () => {
    server.use(
      http.get(`${BASE}/routines/1/`, () => HttpResponse.json({ ...routine, stock: null, stock_name: null })),
      stockListHandler,
    )
    renderDetail()
    await waitFor(() => expect(screen.getByText('Mark as done')).toBeInTheDocument())
    expect(screen.queryByTestId('stock-detail-link')).not.toBeInTheDocument()
  })
})

describe('RoutineDetailPage — colour meaning (T106)', () => {
  // Same rule as the dashboard card: the border says when, the stock row
  // says whether the stock covers a completion.
  const notDueDepleted = {
    ...routine,
    is_due: false,
    is_overdue: false,
    next_due_at: NOT_DUE_AT,
    stock: 9,
    stock_name: 'Descaler tablets',
    stock_quantity: 0,
    stock_quantity_available: 0,
    stock_usage: 1,
  }

  it('puts the depletion reason on the stock row, in red', async () => {
    server.use(http.get(`${BASE}/routines/1/`, () => HttpResponse.json(notDueDepleted)))
    renderDetail()
    const value = await screen.findByTestId('stock-row-value')
    expect(value).toHaveTextContent('Out of stock · Descaler tablets')
    expect(value.className).toContain('stockReason')
    expect(value).not.toHaveTextContent('0 × Descaler tablets')
  })
})

describe('RoutineDetailPage — stock row while a completion is queued (T106)', () => {
  it('keeps the pending look (clock, struck-through quantity) instead of the depletion reason', async () => {
    // The queued log is what emptied the stock: until it syncs, the row
    // shows the pending decrement, not "Out of stock".
    await enqueue({
      id: 'k-log-1',
      method: 'POST',
      endpoint: '/routines/1/log/',
      body: {},
      resourceKey: 'routine:1',
      createdAt: '2026-11-05T08:00:00Z',
      status: 'pending',
    })
    server.use(
      http.get(`${BASE}/routines/1/`, () =>
        HttpResponse.json({
          ...routine,
          stock: 9,
          stock_name: 'Descaler tablets',
          stock_quantity: 0,
          stock_quantity_available: 0,
          stock_usage: 1,
        }),
      ),
    )
    renderDetail()
    const value = await screen.findByTestId('stock-row-value')
    await waitFor(() => expect(value.className).toContain('metaValuePending'))

    expect(value).toHaveTextContent('0 × Descaler tablets')
    expect(value).not.toHaveTextContent('Out of stock')
    expect(value.className).not.toContain('stockReason')
  })
})

describe('RoutineDetailPage — when confirming asks for a lot (T126)', () => {
  const lot = (id, lotNumber, expiry, quantity = 1) => ({
    id,
    lot_number: lotNumber,
    expiry_date: expiry,
    quantity,
    created_at: `2026-01-0${id}T00:00:00Z`,
  })
  const pastDay = new Date(Date.now() - 48 * 3600000).toISOString().slice(0, 10)

  // Stateful: once the POST lands the routine reports its new entry, so the
  // refetch after the mutation does not replay the pre-log routine.
  const setup = ({ lots, requiresLotSelection }) => {
    const posts = []
    server.use(
      http.get(`${BASE}/routines/1/`, () =>
        HttpResponse.json({
          ...routine,
          requires_lot_selection: requiresLotSelection,
          last_entry_at: posts.length ? new Date().toISOString() : routine.last_entry_at,
        }),
      ),
      http.get(`${BASE}/stock/`, () =>
        HttpResponse.json(lots ? [{ id: 1, name: 'Vitamin D', quantity: 10, lots }] : []),
      ),
      http.post(`${BASE}/routines/1/log/`, async ({ request }) => {
        posts.push(await request.json())
        return HttpResponse.json({ id: 77 }, { status: 201 })
      }),
    )
    return posts
  }

  const confirm = async ({ cached = true } = {}) => {
    const view = renderDetail()
    await waitFor(() => expect(screen.getByText('Mark as done')).toBeInTheDocument())
    await waitFor(() => expect(view.queryClient.getQueryData(['stock'])).toEqual(cached ? expect.any(Array) : []))
    await view.user.click(screen.getByText('Mark as done'))
    return view
  }

  it('logs straight away, without the picker, when the stock has one consumable lot', async () => {
    const posts = setup({ lots: [lot(1, 'LOT-A', '2099-01-01', 3)], requiresLotSelection: false })
    await confirm()
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0].lot_selections).toBeUndefined()
    expect(screen.queryByText('Select items to consume')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByText('Mark as done')).toBeEnabled())
  })

  it('opens the picker when the stock has two consumable lots', async () => {
    const posts = setup({
      lots: [lot(1, 'LOT-A', '2099-01-01'), lot(2, 'LOT-B', '2099-06-01')],
      requiresLotSelection: true,
    })
    await confirm()
    await waitFor(() => expect(screen.getByText('Select items to consume')).toBeInTheDocument())
    expect(posts).toEqual([])
  })

  it('does not ask when the only other lot has expired', async () => {
    const posts = setup({
      lots: [lot(1, 'OLD', pastDay), lot(2, 'LOT-B', '2099-06-01')],
      requiresLotSelection: false,
    })
    await confirm()
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0].lot_selections).toBeUndefined()
    expect(screen.queryByText('Select items to consume')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByText('Mark as done')).toBeEnabled())
  })

  it('refuses with the insufficient-stock message when every cached lot has expired', async () => {
    const posts = setup({ lots: [lot(1, 'OLD', pastDay, 2)], requiresLotSelection: false })
    await confirm()
    await waitFor(() => expect(screen.getByText('Not enough stock (1 needed, 0 available).')).toBeInTheDocument())
    expect(posts).toEqual([])
  })

  it('without the stock in cache, logs when the server says there is no choice', async () => {
    const posts = setup({ lots: null, requiresLotSelection: false })
    await confirm({ cached: false })
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0].lot_selections).toBeUndefined()
    await waitFor(() => expect(screen.getByText('Mark as done')).toBeEnabled())
  })

  it('without the stock in cache, refuses when the server says there is a choice', async () => {
    const posts = setup({ lots: null, requiresLotSelection: true })
    await confirm({ cached: false })
    await waitFor(() => expect(screen.getByText(/Something went wrong/)).toBeInTheDocument())
    expect(posts).toEqual([])
    expect(screen.queryByText('Select items to consume')).not.toBeInTheDocument()
  })
})

describe('RoutineDetailPage — a routine on a bottle', () => {
  it('names the bottle without a count and is not blocked by an empty stock', async () => {
    const onBottle = {
      ...routine,
      stock_name: 'Emadine',
      stock_kind: 'container',
      stock_quantity: 0,
      stock_quantity_available: 0,
    }
    server.use(
      http.get(`${BASE}/routines/1/`, () => HttpResponse.json(onBottle)),
      http.get(`${BASE}/routines/1/entries/`, () => HttpResponse.json([])),
    )
    renderDetail()
    const value = await screen.findByTestId('stock-row-value')
    expect(value).toHaveTextContent('Emadine')
    expect(value).not.toHaveTextContent('×')
    expect(value).not.toHaveTextContent('Out of stock')
  })
})
