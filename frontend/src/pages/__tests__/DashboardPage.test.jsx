import { act, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, vi } from 'vitest'
import { mockNetworkError } from '../../test/mocks/handlers'
import { server } from '../../test/mocks/server'
import { renderWithProviders } from '../../test/helpers'
import { clear, list } from '../../offline/queue'
import DashboardPage, { HIGHLIGHT_MS } from '../DashboardPage'

const reachableRef = { current: true }
vi.mock('../../hooks/useServerReachable', () => ({
  useServerReachable: () => reachableRef.current,
}))

const BASE = 'http://localhost/api'

// Stock returned by GET /stock/ for the lot-selection modal tests.
// The lot list is derived from the cached stock, so every test that
// needs the modal must seed the list cache.
const stockForLotSelection = {
  id: 10,
  name: 'Filters',
  quantity: 5,
  lots: [
    { id: 1, lot_number: 'LOT-A', expiry_date: '2099-01-01', quantity: 2, created_at: '2026-01-01T00:00:00Z' },
    { id: 2, lot_number: 'LOT-B', expiry_date: '2099-06-01', quantity: 5, created_at: '2026-01-02T00:00:00Z' },
  ],
}
const stockListHandler = http.get(`${BASE}/stock/`, () => HttpResponse.json([stockForLotSelection]))

describe('DashboardPage', () => {
  it('shows loading state initially', () => {
    renderWithProviders(<DashboardPage />)
    expect(screen.getByTestId('spinner')).toBeInTheDocument()
  })

  it('shows error state on API failure', async () => {
    server.use(http.get(`${BASE}/dashboard/`, () => new HttpResponse(null, { status: 500 })))
    renderWithProviders(<DashboardPage />)
    expect(await screen.findByRole('heading', { level: 1, name: /Could not load data/ })).toBeInTheDocument()
  })

  it('renders Today and Upcoming sections', async () => {
    const routine = (id, name, hours) => ({
      id,
      name,
      next_due_at: new Date(Date.now() + hours * 3600000).toISOString(),
      created_at: '2025-01-01T00:00:00Z',
      is_due: hours <= 0,
      is_overdue: hours < 0,
      hours_until_due: hours,
      stock_name: null,
      stock_quantity: null,
    })
    server.use(
      http.get(`${BASE}/dashboard/`, () =>
        HttpResponse.json({ due: [routine(1, 'Vitamins', -1)], upcoming: [routine(2, 'Water cactus', 48)] }),
      ),
    )
    renderWithProviders(<DashboardPage />)
    expect(await screen.findByRole('heading', { name: 'Today' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Upcoming' })).toBeInTheDocument()
  })

  it('shows empty message when no routines due but the user has routines', async () => {
    // The dashboard distinguishes "all caught up today" (at least one
    // routine exists) from "no routines yet". Here we simulate the former.
    server.use(http.get(`${BASE}/routines/`, () => HttpResponse.json([{ id: 1, name: 'Vitamins', next_due_at: null }])))
    renderWithProviders(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('All caught up!')).toBeInTheDocument())
  })

  it('renders the page title and the new-routine link in the top bar', async () => {
    renderWithProviders(<DashboardPage />)
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Routines' })).toBeInTheDocument())
    expect(screen.getByRole('link', { name: '+ New routine' })).toBeInTheDocument()
  })

  it('renders the new-routine control as an aria-disabled button when offline', async () => {
    reachableRef.current = false
    try {
      renderWithProviders(<DashboardPage />)
      await waitFor(() => expect(screen.getByRole('heading', { name: 'Routines' })).toBeInTheDocument())
      const btn = screen.getByRole('button', { name: '+ New routine' })
      // Not `disabled` — the click fires the offline toast instead.
      expect(btn).toHaveAttribute('aria-disabled', 'true')
      expect(btn).toHaveAttribute('title', 'This section is not available offline.')
      expect(screen.queryByRole('link', { name: '+ New routine' })).not.toBeInTheDocument()
    } finally {
      reachableRef.current = true
    }
  })

  it('explains with a toast that the new-routine page is unavailable when clicked offline', async () => {
    reachableRef.current = false
    try {
      const { user } = renderWithProviders(<DashboardPage />)
      await waitFor(() => expect(screen.getByRole('heading', { name: 'Routines' })).toBeInTheDocument())
      await user.click(screen.getByRole('button', { name: '+ New routine' }))
      // The button's title carries the same sentence; only the toast renders it as text.
      expect(await screen.findByText('This section is not available offline.')).toBeInTheDocument()
    } finally {
      reachableRef.current = true
    }
  })

  it('renders routine cards when API returns data', async () => {
    server.use(
      http.get(`${BASE}/dashboard/`, () =>
        HttpResponse.json({
          due: [
            {
              id: 1,
              name: 'Vitamins',
              next_due_at: new Date(Date.now() - 3600000).toISOString(),
              created_at: '2025-01-01T00:00:00Z',
              is_due: true,
              is_overdue: true,
              hours_until_due: -1,
              stock_name: null,
              stock_quantity: null,
            },
          ],
          upcoming: [
            {
              id: 2,
              name: 'Water filter',
              next_due_at: new Date(Date.now() + 86400000).toISOString(),
              created_at: '2025-01-01T00:00:00Z',
              is_due: false,
              hours_until_due: 24,
              stock_name: null,
              stock_quantity: null,
            },
          ],
        }),
      ),
    )
    renderWithProviders(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('Vitamins')).toBeInTheDocument())
    expect(screen.getByText('Water filter')).toBeInTheDocument()
  })

  it('shows error when mark done fails', async () => {
    const dueRoutine = {
      id: 1,
      name: 'Vitamins',
      next_due_at: new Date(Date.now() - 3600000).toISOString(),
      created_at: '2025-01-01T00:00:00Z',
      is_due: true,
      is_overdue: true,
      hours_until_due: -1,
      stock_name: null,
      stock_quantity: null,
    }
    server.use(
      http.get(`${BASE}/dashboard/`, () => HttpResponse.json({ due: [dueRoutine], upcoming: [] })),
      http.post(`${BASE}/routines/1/log/`, () => new HttpResponse(null, { status: 500 })),
    )

    const { user } = renderWithProviders(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('Vitamins')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: /done/i }))

    await waitFor(() => expect(screen.getByText(/Something went wrong/)).toBeInTheDocument())
  })

  it('shows lot selection modal when routine requires_lot_selection', async () => {
    const dueRoutine = {
      id: 1,
      name: 'Vitamins',
      next_due_at: new Date(Date.now() - 3600000).toISOString(),
      created_at: '2025-01-01T00:00:00Z',
      is_due: true,
      is_overdue: true,
      hours_until_due: -1,
      stock_name: 'Filters',
      stock_quantity: 5,
      stock: 10,
      stock_usage: 1,
      requires_lot_selection: true,
    }
    server.use(
      http.get(`${BASE}/dashboard/`, () => HttpResponse.json({ due: [dueRoutine], upcoming: [] })),
      stockListHandler,
    )

    const { user, queryClient } = renderWithProviders(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('Vitamins')).toBeInTheDocument())
    // Ensure the stock cache warmed by useStockList is populated before the click.
    await waitFor(() => expect(queryClient.getQueryData(['stock'])).toBeTruthy())

    await user.click(screen.getByRole('button', { name: /done/i }))

    await waitFor(() => expect(screen.getByText('Select items to consume')).toBeInTheDocument())
  })

  it('confirms lot selection and calls log with lot_selections', async () => {
    const dueRoutine = {
      id: 1,
      name: 'Vitamins',
      next_due_at: new Date(Date.now() - 3600000).toISOString(),
      created_at: '2025-01-01T00:00:00Z',
      is_due: true,
      is_overdue: true,
      hours_until_due: -1,
      stock_name: 'Filters',
      stock_quantity: 5,
      stock: 10,
      stock_usage: 1,
      requires_lot_selection: true,
    }
    let logBody = null
    server.use(
      http.get(`${BASE}/dashboard/`, () => HttpResponse.json({ due: [dueRoutine], upcoming: [] })),
      stockListHandler,
      http.post(`${BASE}/routines/1/log/`, async ({ request }) => {
        logBody = await request.json()
        return HttpResponse.json({ id: 1 }, { status: 201 })
      }),
    )

    const { user, queryClient } = renderWithProviders(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('Vitamins')).toBeInTheDocument())
    await waitFor(() => expect(queryClient.getQueryData(['stock'])).toBeTruthy())

    await user.click(screen.getByRole('button', { name: /done/i }))
    await waitFor(() => expect(screen.getByText('Select items to consume')).toBeInTheDocument())

    // Select one lot and confirm
    await user.click(screen.getByText('LOT-A'))
    await user.click(screen.getByText('Confirm'))

    await waitFor(() => expect(logBody).not.toBeNull())
    expect(logBody.lot_selections).toEqual([{ lot_id: 1, quantity: 1 }])
  })

  it('multi mode: pre-distributes and confirms with stepper', async () => {
    const dueRoutine = {
      id: 1,
      name: 'Vitamins',
      next_due_at: new Date(Date.now() - 3600000).toISOString(),
      created_at: '2025-01-01T00:00:00Z',
      is_due: true,
      is_overdue: true,
      hours_until_due: -1,
      stock_name: 'Filters',
      stock_quantity: 5,
      stock: 10,
      stock_usage: 3,
      requires_lot_selection: true,
    }
    let logBody = null
    server.use(
      http.get(`${BASE}/dashboard/`, () => HttpResponse.json({ due: [dueRoutine], upcoming: [] })),
      stockListHandler,
      http.post(`${BASE}/routines/1/log/`, async ({ request }) => {
        logBody = await request.json()
        return HttpResponse.json({ id: 1 }, { status: 201 })
      }),
    )

    const { user, queryClient } = renderWithProviders(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('Vitamins')).toBeInTheDocument())
    await waitFor(() => expect(queryClient.getQueryData(['stock'])).toBeTruthy())

    await user.click(screen.getByRole('button', { name: /done/i }))
    await waitFor(() => expect(screen.getByText(/Distribute 3 units across lots/)).toBeInTheDocument())

    // FEFO pre-distributes: LOT-A=2, LOT-B=1 → total=3/3
    expect(screen.getByText(/3\/3/)).toBeInTheDocument()

    // Confirm with pre-distributed values
    await user.click(screen.getByText('Confirm'))

    await waitFor(() => expect(logBody).not.toBeNull())
    expect(logBody.lot_selections).toEqual([
      { lot_id: 1, quantity: 2 },
      { lot_id: 2, quantity: 1 },
    ])
  })

  it('cancels lot selection modal without logging', async () => {
    const dueRoutine = {
      id: 1,
      name: 'Vitamins',
      next_due_at: new Date(Date.now() - 3600000).toISOString(),
      created_at: '2025-01-01T00:00:00Z',
      is_due: true,
      is_overdue: true,
      hours_until_due: -1,
      stock_name: 'Filters',
      stock_quantity: 5,
      stock: 10,
      stock_usage: 1,
      requires_lot_selection: true,
    }
    let logCalled = false
    server.use(
      http.get(`${BASE}/dashboard/`, () => HttpResponse.json({ due: [dueRoutine], upcoming: [] })),
      stockListHandler,
      http.post(`${BASE}/routines/1/log/`, () => {
        logCalled = true
        return HttpResponse.json({ id: 1 }, { status: 201 })
      }),
    )

    const { user, queryClient } = renderWithProviders(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('Vitamins')).toBeInTheDocument())
    await waitFor(() => expect(queryClient.getQueryData(['stock'])).toBeTruthy())

    await user.click(screen.getByRole('button', { name: /done/i }))
    await waitFor(() => expect(screen.getByText('Select items to consume')).toBeInTheDocument())

    await user.click(screen.getByText('Cancel'))

    expect(logCalled).toBe(false)
    expect(screen.queryByText('Select items to consume')).not.toBeInTheDocument()
  })

  it('marks a routine done and refreshes', async () => {
    const dueRoutine = {
      id: 1,
      name: 'Vitamins',
      next_due_at: new Date(Date.now() - 3600000).toISOString(),
      created_at: '2025-01-01T00:00:00Z',
      is_due: true,
      is_overdue: true,
      hours_until_due: -1,
      stock_name: null,
      stock_quantity: null,
    }
    let logCalled = false
    server.use(
      http.get(`${BASE}/dashboard/`, () => HttpResponse.json({ due: logCalled ? [] : [dueRoutine], upcoming: [] })),
      // The full routines list has the routine the user just logged — so
      // the post-log empty state resolves to "all caught up", not
      // "no routines yet".
      http.get(`${BASE}/routines/`, () => HttpResponse.json([dueRoutine])),
      http.post(`${BASE}/routines/1/log/`, () => {
        logCalled = true
        return HttpResponse.json({ id: 1 }, { status: 201 })
      }),
    )

    const { user } = renderWithProviders(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('Vitamins')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: /done/i }))

    await waitFor(() => expect(screen.getByText('All caught up!')).toBeInTheDocument())
  })

  // ── Sharing ────────────────────────────────────────────────────────────────
  // Dashboard cards no longer expose share actions — sharing is edited from
  // the routine form. The card only surfaces a passive `shared-badge` when
  // the owner has shared the routine, and an owner label when the viewer is
  // the recipient.

  it('surfaces a passive shared-badge on owner cards when the routine is shared', async () => {
    server.use(
      http.get(`${BASE}/dashboard/`, () =>
        HttpResponse.json({
          due: [
            {
              id: 1,
              name: 'Vitamins',
              next_due_at: new Date(Date.now() - 3600000).toISOString(),
              created_at: '2025-01-01T00:00:00Z',
              is_due: true,
              is_overdue: true,
              hours_until_due: -1,
              stock_name: null,
              stock_quantity: null,
              shared_with: [10],
              shared_with_details: [{ id: 10, username: 'alice' }],
              is_owner: true,
              owner_display_name: 'testuser',
            },
          ],
          upcoming: [],
        }),
      ),
    )
    renderWithProviders(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('Vitamins')).toBeInTheDocument())
    expect(screen.getByTestId('shared-badge')).toBeInTheDocument()
    // No interactive share affordance remains on the card.
    expect(screen.queryByRole('button', { name: /share/i })).not.toBeInTheDocument()
  })

  it('shows error when the stock cache has no lots available for selection', async () => {
    // Simulates the "cache empty / never fetched" branch by returning an
    // empty stock list — the lot picker derives lots from the cached stock.
    const dueRoutine = {
      id: 1,
      name: 'Vitamins',
      next_due_at: new Date(Date.now() - 3600000).toISOString(),
      created_at: '2025-01-01T00:00:00Z',
      is_due: true,
      is_overdue: true,
      hours_until_due: -1,
      stock_name: 'Filters',
      stock_quantity: 5,
      stock: 10,
      stock_usage: 1,
      requires_lot_selection: true,
    }
    server.use(
      http.get(`${BASE}/dashboard/`, () => HttpResponse.json({ due: [dueRoutine], upcoming: [] })),
      http.get(`${BASE}/stock/`, () => HttpResponse.json([])),
    )
    const { user } = renderWithProviders(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('Vitamins')).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: /done/i }))
    await waitFor(() => expect(screen.getByText(/Something went wrong/)).toBeInTheDocument())
  })

  it('shows error when lot confirm log fails on dashboard', async () => {
    const dueRoutine = {
      id: 1,
      name: 'Vitamins',
      next_due_at: new Date(Date.now() - 3600000).toISOString(),
      created_at: '2025-01-01T00:00:00Z',
      is_due: true,
      is_overdue: true,
      hours_until_due: -1,
      stock_name: 'Filters',
      stock_quantity: 5,
      stock: 10,
      stock_usage: 1,
      requires_lot_selection: true,
    }
    server.use(
      http.get(`${BASE}/dashboard/`, () => HttpResponse.json({ due: [dueRoutine], upcoming: [] })),
      stockListHandler,
      http.post(`${BASE}/routines/1/log/`, () => new HttpResponse(null, { status: 500 })),
    )
    const { user, queryClient } = renderWithProviders(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('Vitamins')).toBeInTheDocument())
    await waitFor(() => expect(queryClient.getQueryData(['stock'])).toBeTruthy())

    await user.click(screen.getByRole('button', { name: /done/i }))
    await waitFor(() => expect(screen.getByText('Select items to consume')).toBeInTheDocument())

    await user.click(screen.getByText('LOT-A'))
    await user.click(screen.getByText('Confirm'))

    await waitFor(() => expect(screen.getByText(/Something went wrong/)).toBeInTheDocument())
  })

  it('queues the log offline when the POST hits a network error', async () => {
    // T065: the per-action "Saved / will sync later" toast was removed;
    // instead the mutation lands in the offline queue and the optimistic
    // update removes the routine from the dashboard.
    await clear()
    const dueRoutine = {
      id: 1,
      name: 'Vitamins',
      next_due_at: new Date(Date.now() - 3600000).toISOString(),
      created_at: '2025-01-01T00:00:00Z',
      is_due: true,
      is_overdue: true,
      hours_until_due: -1,
      entry_count: 3,
      stock_name: null,
      stock_quantity: null,
    }
    server.use(
      http.get(`${BASE}/dashboard/`, () => HttpResponse.json({ due: [dueRoutine], upcoming: [] })),
      mockNetworkError('post', '/routines/1/log/'),
    )
    const { user } = renderWithProviders(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('Vitamins')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: /done/i }))

    await waitFor(async () => expect(await list()).toHaveLength(1))
    // A discard puts back what the routine had, its entry count too (the phase of the next log).
    const [entry] = await list()
    expect(entry.rollbackArgs.previous).toEqual({
      next_due_at: dueRoutine.next_due_at,
      last_entry_at: null,
      hours_until_due: -1,
      entry_count: 3,
    })
    await clear()
  })

  it('surfaces the owner via the recipient-variant shared badge when the user is not the owner', async () => {
    server.use(
      http.get(`${BASE}/dashboard/`, () =>
        HttpResponse.json({
          due: [],
          upcoming: [
            {
              id: 2,
              name: 'Shared routine',
              next_due_at: new Date(Date.now() + 86400000).toISOString(),
              created_at: '2025-01-01T00:00:00Z',
              is_due: false,
              hours_until_due: 24,
              stock_name: null,
              stock_quantity: null,
              shared_with: [1],
              shared_with_details: [{ id: 1, username: 'testuser' }],
              is_owner: false,
              owner_display_name: 'alice',
            },
          ],
        }),
      ),
    )
    renderWithProviders(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('Shared routine')).toBeInTheDocument())
    const badge = screen.getByTestId('shared-badge')
    expect(badge.getAttribute('data-variant')).toBe('recipient')
    expect(badge.getAttribute('aria-label')).toContain('alice')
  })
})

// ── Completing from the dashboard (T102) ───────────────────────────────────
// The check on the card's action layer (same action as the swipe) plays the
// exit, then logs. Due and upcoming routines both complete.

describe('DashboardPage — completing routines', () => {
  const hour = 3600 * 1000
  const upcomingRoutine = {
    id: 2,
    name: 'Water filter',
    next_due_at: new Date(Date.now() + 50 * hour).toISOString(),
    last_entry_at: null,
    created_at: '2025-01-01T00:00:00Z',
    is_due: false,
    is_overdue: false,
    hours_until_due: 50,
    interval_hours: 48,
    stock_name: null,
    stock_quantity: null,
  }
  const dueRoutine = {
    id: 1,
    name: 'Vitamins',
    next_due_at: new Date(Date.now() - hour).toISOString(),
    created_at: '2025-01-01T00:00:00Z',
    is_due: true,
    is_overdue: true,
    hours_until_due: -1,
    interval_hours: 24,
    stock_name: null,
    stock_quantity: null,
  }
  const lotRoutine = {
    ...dueRoutine,
    stock_name: 'Filters',
    stock_quantity: 5,
    stock: 10,
    stock_usage: 1,
    requires_lot_selection: true,
  }

  // What the server returns once a routine has been logged.
  const redated = (routine) => ({
    ...routine,
    is_due: false,
    is_overdue: false,
    last_entry_at: new Date().toISOString(),
    next_due_at: new Date(Date.now() + routine.interval_hours * hour).toISOString(),
    hours_until_due: routine.interval_hours,
  })
  const section = (title) => screen.getByRole('heading', { name: title }).closest('section')
  const cardIn = (title, name) => within(section(title)).getByText(name).closest('[data-testid="routine-card"]')
  const checkOf = (card) => within(card).getByRole('button', { name: 'Mark as done' })

  // The page keeps fetching (routines, stock) after a test's last assertion;
  // let every request settle inside `waitFor` so no update lands after the
  // test ended ("not wrapped in act"). Notifications are synchronous in tests
  // (src/test/setup.js).
  let activeClient
  const renderDashboard = () => {
    const view = renderWithProviders(<DashboardPage />)
    activeClient = view.queryClient
    return view
  }

  afterEach(async () => {
    await waitFor(() => expect(activeClient.isFetching() + activeClient.isMutating()).toBe(0))
    await clear()
  })

  it('completes an upcoming routine, which stays in Upcoming with its new date', async () => {
    let logged = false
    server.use(
      // After the log the server answers with the re-dated routine, as the
      // backend does; the refetch triggered by onSuccess must not undo it.
      http.get(`${BASE}/dashboard/`, () =>
        HttpResponse.json({ due: [], upcoming: [logged ? redated(upcomingRoutine) : upcomingRoutine] }),
      ),
      http.post(`${BASE}/routines/2/log/`, () => {
        logged = true
        return HttpResponse.json({ id: 77 }, { status: 201 })
      }),
    )
    const { user, queryClient } = renderDashboard()
    await waitFor(() => expect(screen.getByText('Water filter')).toBeInTheDocument())

    await user.click(checkOf(cardIn('Upcoming', 'Water filter')))

    await waitFor(() => expect(logged).toBe(true))
    const moved = queryClient.getQueryData(['dashboard']).upcoming.find((r) => r.id === 2)
    expect(new Date(moved.next_due_at).getTime()).toBeGreaterThan(Date.now() + 47 * hour)
    // The card that played its exit is back at rest in its new place.
    expect(cardIn('Upcoming', 'Water filter')).toHaveAttribute('data-phase', 'rest')
  })

  it('shows the Marked as done toast with Undo when the completion is saved online', async () => {
    server.use(
      http.get(`${BASE}/dashboard/`, () => HttpResponse.json({ due: [dueRoutine], upcoming: [] })),
      http.post(`${BASE}/routines/1/log/`, () => HttpResponse.json({ id: 77 }, { status: 201 })),
    )
    const { user } = renderDashboard()
    await waitFor(() => expect(screen.getByText('Vitamins')).toBeInTheDocument())

    await user.click(checkOf(cardIn('Today', 'Vitamins')))

    const toast = await screen.findByText('Marked as done')
    expect(within(toast.closest('[role="status"]')).getByRole('button', { name: 'Undo' })).toBeInTheDocument()
  })

  it('Undo on the Marked as done toast deletes the entry and brings the routine back to Today', async () => {
    let logged = false
    const deleted = []
    server.use(
      http.get(`${BASE}/dashboard/`, () =>
        HttpResponse.json(logged ? { due: [], upcoming: [redated(dueRoutine)] } : { due: [dueRoutine], upcoming: [] }),
      ),
      http.post(`${BASE}/routines/1/log/`, () => {
        logged = true
        return HttpResponse.json({ id: 77 }, { status: 201 })
      }),
      http.delete(`${BASE}/entries/:id/`, ({ params }) => {
        deleted.push(params.id)
        logged = false
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const { user } = renderDashboard()
    await waitFor(() => expect(screen.getByText('Vitamins')).toBeInTheDocument())
    await user.click(checkOf(cardIn('Today', 'Vitamins')))
    await waitFor(() => expect(cardIn('Upcoming', 'Vitamins')).toBeInTheDocument())

    const toast = await screen.findByText('Marked as done')
    await user.click(within(toast.closest('[role="status"]')).getByRole('button', { name: 'Undo' }))

    await waitFor(() => expect(cardIn('Today', 'Vitamins')).toBeInTheDocument())
    expect(deleted).toEqual(['77'])
  })

  it('an Undo the server refuses says why and leaves the routine done', async () => {
    server.use(
      http.get(`${BASE}/dashboard/`, () => HttpResponse.json({ due: [dueRoutine], upcoming: [] })),
      http.post(`${BASE}/routines/1/log/`, () => HttpResponse.json({ id: 77 }, { status: 201 })),
      http.delete(`${BASE}/entries/77/`, () => HttpResponse.json({ detail: 'Gone' }, { status: 404 })),
    )
    const { user } = renderDashboard()
    await waitFor(() => expect(screen.getByText('Vitamins')).toBeInTheDocument())
    await user.click(checkOf(cardIn('Today', 'Vitamins')))

    const toast = await screen.findByText('Marked as done')
    await user.click(within(toast.closest('[role="status"]')).getByRole('button', { name: 'Undo' }))

    expect(await screen.findByTestId('toast-error')).toBeInTheDocument()
  })

  it('shows the offline toast without Undo when the completion is queued', async () => {
    server.use(
      http.get(`${BASE}/dashboard/`, () => HttpResponse.json({ due: [dueRoutine], upcoming: [] })),
      mockNetworkError('post', '/routines/1/log/'),
    )
    const { user } = renderDashboard()
    await waitFor(() => expect(screen.getByText('Vitamins')).toBeInTheDocument())

    await user.click(checkOf(cardIn('Today', 'Vitamins')))

    const toast = await screen.findByText("Done — will be saved when you're back online")
    expect(within(toast.closest('[role="status"]')).queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
    expect(screen.queryByText('Marked as done')).not.toBeInTheDocument()
    // The queued entry reaches the card as its pending-sync badge (read from
    // IndexedDB asynchronously, so it is awaited before the test ends).
    expect(await screen.findByTestId('sync-status-badge')).toHaveAttribute('data-state', 'pending')
  })

  it('brings a lot-selection card back to rest and logs nothing until the picker confirms', async () => {
    let logCalled = false
    server.use(
      http.get(`${BASE}/dashboard/`, () => HttpResponse.json({ due: [lotRoutine], upcoming: [] })),
      stockListHandler,
      http.post(`${BASE}/routines/1/log/`, () => {
        logCalled = true
        return HttpResponse.json({ id: 1 }, { status: 201 })
      }),
    )
    const { user, queryClient } = renderDashboard()
    await waitFor(() => expect(screen.getByText('Vitamins')).toBeInTheDocument())
    await waitFor(() => expect(queryClient.getQueryData(['stock'])).toBeTruthy())

    await user.click(checkOf(cardIn('Today', 'Vitamins')))

    await waitFor(() => expect(screen.getByText('Select items to consume')).toBeInTheDocument())
    expect(cardIn('Today', 'Vitamins')).toHaveAttribute('data-phase', 'rest')
    expect(logCalled).toBe(false)
  })

  it('shows the error and brings the card back to rest when the server rejects', async () => {
    server.use(
      http.get(`${BASE}/dashboard/`, () => HttpResponse.json({ due: [], upcoming: [upcomingRoutine] })),
      http.post(`${BASE}/routines/2/log/`, () => new HttpResponse(null, { status: 500 })),
    )
    const { user } = renderDashboard()
    await waitFor(() => expect(screen.getByText('Water filter')).toBeInTheDocument())

    await user.click(checkOf(cardIn('Upcoming', 'Water filter')))

    await waitFor(() => expect(screen.getByText(/Something went wrong/)).toBeInTheDocument())
    expect(cardIn('Upcoming', 'Water filter')).toHaveAttribute('data-phase', 'rest')
  })

  it('highlights the completed routine in Upcoming and then clears the highlight', async () => {
    let logged = false
    server.use(
      http.get(`${BASE}/dashboard/`, () =>
        HttpResponse.json(logged ? { due: [], upcoming: [redated(dueRoutine)] } : { due: [dueRoutine], upcoming: [] }),
      ),
      http.post(`${BASE}/routines/1/log/`, () => {
        logged = true
        return HttpResponse.json({ id: 77 }, { status: 201 })
      }),
    )
    const { user } = renderDashboard()
    await waitFor(() => expect(screen.getByText('Vitamins')).toBeInTheDocument())

    await user.click(checkOf(cardIn('Today', 'Vitamins')))

    await waitFor(() => expect(cardIn('Upcoming', 'Vitamins')).toHaveAttribute('data-highlighted', 'true'))
    await waitFor(() => expect(cardIn('Upcoming', 'Vitamins')).not.toHaveAttribute('data-highlighted'), {
      timeout: HIGHLIGHT_MS + 1000,
    })
  })

  it('blocks a stock-depleted upcoming routine', async () => {
    const blocked = {
      ...upcomingRoutine,
      stock_name: 'Ibuprofen',
      stock_quantity: 0,
      stock_quantity_available: 0,
      stock_usage: 1,
    }
    server.use(http.get(`${BASE}/dashboard/`, () => HttpResponse.json({ due: [], upcoming: [blocked] })))
    renderDashboard()
    await waitFor(() => expect(screen.getByText('Water filter')).toBeInTheDocument())

    const check = checkOf(cardIn('Upcoming', 'Water filter'))
    expect(check).toHaveAttribute('aria-disabled', 'true')
    expect(check).toHaveAttribute('title', 'No stock available')
  })
})

describe('DashboardPage — when confirming asks for a lot (T126)', () => {
  const hour = 3600000
  const lot = (id, lotNumber, expiry, quantity = 1) => ({
    id,
    lot_number: lotNumber,
    expiry_date: expiry,
    quantity,
    created_at: `2026-01-0${id}T00:00:00Z`,
  })
  const pastDay = new Date(Date.now() - 48 * hour).toISOString().slice(0, 10)
  const routineWith = (requiresLotSelection) => ({
    id: 1,
    name: 'Vitamins',
    next_due_at: new Date(Date.now() - hour).toISOString(),
    created_at: '2025-01-01T00:00:00Z',
    is_due: true,
    is_overdue: true,
    hours_until_due: -1,
    interval_hours: 24,
    stock_name: 'Filters',
    stock_quantity: 5,
    stock_quantity_available: 5,
    stock: 10,
    stock_usage: 1,
    requires_lot_selection: requiresLotSelection,
  })

  // Stateful: once the POST lands the routine is served as upcoming, so the
  // refetch after the mutation does not replay the pre-log dashboard.
  const setup = ({ lots, requiresLotSelection }) => {
    const routine = routineWith(requiresLotSelection)
    const posts = []
    server.use(
      http.get(`${BASE}/dashboard/`, () => {
        if (posts.length === 0) return HttpResponse.json({ due: [routine], upcoming: [] })
        const done = { ...routine, is_due: false, is_overdue: false, hours_until_due: 24 }
        done.next_due_at = new Date(Date.now() + 24 * hour).toISOString()
        return HttpResponse.json({ due: [], upcoming: [done] })
      }),
      http.get(`${BASE}/stock/`, () => HttpResponse.json(lots ? [{ id: 10, name: 'Filters', quantity: 5, lots }] : [])),
      http.post(`${BASE}/routines/1/log/`, async ({ request }) => {
        posts.push(await request.json())
        return HttpResponse.json({ id: 77 }, { status: 201 })
      }),
    )
    return posts
  }

  const confirm = async ({ cached = true } = {}) => {
    const view = renderWithProviders(<DashboardPage />)
    await waitFor(() => expect(screen.getByText('Vitamins')).toBeInTheDocument())
    await waitFor(() => expect(view.queryClient.getQueryData(['stock'])).toEqual(cached ? expect.any(Array) : []))
    await view.user.click(screen.getByRole('button', { name: /done/i }))
    return view
  }

  it('logs straight away, without the picker, when the stock has one consumable lot', async () => {
    const posts = setup({ lots: [lot(1, 'LOT-A', '2099-01-01', 3)], requiresLotSelection: false })
    await confirm()
    await waitFor(() => expect(screen.getByText('Marked as done')).toBeInTheDocument())
    expect(posts).toHaveLength(1)
    expect(posts[0].lot_selections).toBeUndefined()
    expect(screen.queryByText('Select items to consume')).not.toBeInTheDocument()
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
    await waitFor(() => expect(screen.getByText('Marked as done')).toBeInTheDocument())
  })

  it('refuses with the insufficient-stock message when every cached lot has expired', async () => {
    const posts = setup({ lots: [lot(1, 'OLD', pastDay, 2)], requiresLotSelection: false })
    await confirm()
    await waitFor(() => expect(screen.getByText('Not enough stock (1 needed, 0 available).')).toBeInTheDocument())
    expect(posts).toEqual([])
    expect(screen.getByText('Vitamins')).toBeInTheDocument()
  })

  it('without the stock in cache, logs when the server says there is no choice', async () => {
    const posts = setup({ lots: null, requiresLotSelection: false })
    await confirm({ cached: false })
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0].lot_selections).toBeUndefined()
    await waitFor(() => expect(screen.getByText('Marked as done')).toBeInTheDocument())
  })

  it('without the stock in cache, refuses when the server says there is a choice', async () => {
    const posts = setup({ lots: null, requiresLotSelection: true })
    await confirm({ cached: false })
    await waitFor(() => expect(screen.getByText(/Something went wrong/)).toBeInTheDocument())
    expect(posts).toEqual([])
    expect(screen.queryByText('Select items to consume')).not.toBeInTheDocument()
  })
})

describe('DashboardPage — empty state action (T156)', () => {
  const noRoutines = () =>
    server.use(
      http.get(`${BASE}/dashboard/`, () => HttpResponse.json({ due: [], upcoming: [] })),
      http.get(`${BASE}/routines/`, () => HttpResponse.json([])),
    )

  afterEach(() => {
    reachableRef.current = true
  })

  it('with no routines at all, offers to create one', async () => {
    noRoutines()
    renderWithProviders(<DashboardPage />)
    expect(await screen.findByRole('link', { name: 'Create routine' })).toHaveAttribute('href', '/routines/new')
  })

  it('offline, the action says why it cannot be used', async () => {
    noRoutines()
    reachableRef.current = false
    const { user } = renderWithProviders(<DashboardPage />)
    const action = await screen.findByRole('button', { name: 'Create routine' })
    expect(action).toHaveAttribute('aria-disabled', 'true')
    await user.click(action)
    expect(await screen.findByText('This section is not available offline.')).toBeInTheDocument()
  })

  // #184: no heading over a section with nothing in it.
  it('with no routines at all, the invitation stands alone, without section headings', async () => {
    noRoutines()
    renderWithProviders(<DashboardPage />)
    await screen.findByText('No routines yet')
    expect(screen.queryByRole('heading', { name: 'Today' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Upcoming' })).not.toBeInTheDocument()
  })

  it('«all caught up» asks for nothing', async () => {
    server.use(
      http.get(`${BASE}/dashboard/`, () => HttpResponse.json({ due: [], upcoming: [] })),
      http.get(`${BASE}/routines/`, () => HttpResponse.json([{ id: 1, name: 'Vitamins', next_due_at: null }])),
    )
    renderWithProviders(<DashboardPage />)
    await screen.findByText('All caught up!')
    expect(screen.queryByRole('link', { name: 'Create routine' })).not.toBeInTheDocument()
  })

  it('«all caught up» with nothing upcoming shows no empty «Upcoming»', async () => {
    server.use(
      http.get(`${BASE}/dashboard/`, () => HttpResponse.json({ due: [], upcoming: [] })),
      http.get(`${BASE}/routines/`, () => HttpResponse.json([{ id: 1, name: 'Vitamins', next_due_at: null }])),
    )
    renderWithProviders(<DashboardPage />)
    await screen.findByText('All caught up!')
    expect(screen.getByRole('heading', { name: 'Today' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Upcoming' })).not.toBeInTheDocument()
  })
})

describe('DashboardPage — a routine on a bottle', () => {
  const bottleRoutine = {
    id: 5,
    name: 'Eye drops',
    next_due_at: new Date(Date.now() - 3600000).toISOString(),
    created_at: '2025-01-01T00:00:00Z',
    interval_hours: 8,
    is_due: true,
    is_overdue: true,
    hours_until_due: -1,
    stock: 7,
    stock_name: 'Emadine',
    stock_kind: 'container',
    stock_usage: 1,
    stock_quantity: 0,
    stock_quantity_available: 0,
  }
  const bottleStock = {
    id: 7,
    name: 'Emadine',
    kind: 'container',
    quantity: 0,
    quantity_available: 0,
    lots: [],
    open_containers: [{ id: 11, label: 'Home', level: 3, opened_on: '2026-12-01', discard_by: null }],
  }

  let activeClient
  const renderDashboard = () => {
    const view = renderWithProviders(<DashboardPage />)
    activeClient = view.queryClient
    return view
  }

  beforeEach(() => {
    reachableRef.current = true
    server.use(
      http.get(`${BASE}/dashboard/`, () => HttpResponse.json({ due: [bottleRoutine], upcoming: [] })),
      http.get(`${BASE}/stock/`, () => HttpResponse.json([bottleStock])),
      http.get(`${BASE}/stock/7/`, () => HttpResponse.json(bottleStock)),
    )
  })

  afterEach(async () => {
    await waitFor(() => expect(activeClient.isFetching() + activeClient.isMutating()).toBe(0))
    await clear()
  })

  const checkOf = () =>
    within(screen.getByText('Eye drops').closest('[data-testid="routine-card"]')).getByRole('button', {
      name: 'Mark as done',
    })

  it('is never refused for lack of units, and its card shows the bottle by name', async () => {
    renderDashboard()
    await waitFor(() => expect(screen.getByText('Eye drops')).toBeInTheDocument())
    const card = screen.getByText('Eye drops').closest('[data-testid="routine-card"]')
    expect(within(card).getByTestId('stock-line')).toHaveTextContent('Emadine')
    expect(within(card).getByTestId('stock-line')).not.toHaveTextContent('×')
    expect(checkOf()).not.toHaveAttribute('aria-disabled')
  })

  it('the done toast offers "How much is left?" beside Undo, which opens the bottles sheet', async () => {
    server.use(http.post(`${BASE}/routines/5/log/`, () => HttpResponse.json({ id: 78 }, { status: 201 })))
    const { user } = renderDashboard()
    await waitFor(() => expect(screen.getByText('Eye drops')).toBeInTheDocument())
    await user.click(checkOf())
    const toast = (await screen.findByText('Marked as done')).closest('[role="status"]')
    expect(within(toast).getByRole('button', { name: 'Undo' })).toBeInTheDocument()
    await user.click(within(toast).getByRole('button', { name: 'How much is left?' }))
    expect(await screen.findByRole('dialog', { name: 'How much Emadine is left?' })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('queued offline, the toast still offers "How much is left?"', async () => {
    server.use(mockNetworkError('post', '/routines/5/log/'))
    const { user } = renderDashboard()
    await waitFor(() => expect(screen.getByText('Eye drops')).toBeInTheDocument())
    await user.click(checkOf())
    const toast = (await screen.findByText("Done — will be saved when you're back online")).closest('[role="status"]')
    expect(within(toast).getByRole('button', { name: 'How much is left?' })).toBeInTheDocument()
    expect(within(toast).queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
    await screen.findByTestId('sync-status-badge')
  })
})

// The server's `is_due` / `is_overdue` and its two lists are frozen when the response is fetched:
// offline the dashboard keeps showing that response, so it places and colours each routine by
// the clock (a routine shown green under Upcoming with "Overdue by 1h", 2026-12-18).
describe('DashboardPage — status by the clock', () => {
  const routine = (fields) => ({
    created_at: '2025-01-01T00:00:00Z',
    last_entry_at: '2026-12-17T00:30:00Z',
    interval_hours: 24,
    user_timezone: 'UTC',
    stock_name: null,
    stock_quantity: null,
    ...fields,
  })
  const section = (title) => screen.getByRole('heading', { name: title }).closest('section')
  const card = (name) => screen.getByText(name).closest('[data-testid="routine-card"]')

  afterEach(() => vi.useRealTimers())

  it('puts a routine the cached response calls upcoming under Today, red, once it is overdue', async () => {
    server.use(
      http.get(`${BASE}/dashboard/`, () =>
        HttpResponse.json({
          due: [],
          upcoming: [
            routine({
              id: 1,
              name: 'Sensor change',
              next_due_at: new Date(Date.now() - 3600000).toISOString(),
              is_due: false,
              is_overdue: false,
              hours_until_due: 1,
            }),
          ],
        }),
      ),
    )
    renderWithProviders(<DashboardPage />)
    await screen.findByText('Sensor change')
    expect(within(section('Today')).getByText('Sensor change')).toBeInTheDocument()
    expect(card('Sensor change')).toHaveAttribute('data-status', 'overdue')
    expect(screen.queryByText('All caught up!')).not.toBeInTheDocument()
  })

  it('orders Upcoming by due date, also a routine the cached response kept in Today', async () => {
    const days = (n) => new Date(Date.now() + n * 86400000).toISOString()
    const later = { is_due: false, is_overdue: false }
    server.use(
      http.get(`${BASE}/dashboard/`, () =>
        HttpResponse.json({
          due: [routine({ id: 1, name: 'In three days', next_due_at: days(3), is_due: true, is_overdue: true })],
          upcoming: [
            routine({ id: 2, name: 'In two days', next_due_at: days(2), ...later }),
            routine({ id: 3, name: 'In five days', next_due_at: days(5), ...later }),
          ],
        }),
      ),
    )
    renderWithProviders(<DashboardPage />)
    await screen.findByText('In three days')
    const names = within(section('Upcoming'))
      .getAllByText(/^In (two|three|five) days$/)
      .map((n) => n.textContent)
    expect(names).toEqual(['In two days', 'In three days', 'In five days'])
    expect(screen.getByText('All caught up!')).toBeInTheDocument()
  })

  it('moves a routine to Today, then to overdue, as the clock passes its day and its time', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(new Date('2026-12-18T10:00:00Z'))
    server.use(
      http.get(`${BASE}/dashboard/`, () =>
        HttpResponse.json({
          due: [],
          upcoming: [
            routine({
              id: 1,
              name: 'Sensor change',
              next_due_at: '2026-12-19T00:30:00Z',
              is_due: false,
              is_overdue: false,
              hours_until_due: 14.5,
            }),
          ],
        }),
      ),
    )
    renderWithProviders(<DashboardPage />)
    await screen.findByText('Sensor change')
    expect(within(section('Upcoming')).getByText('Sensor change')).toBeInTheDocument()
    expect(card('Sensor change')).toHaveAttribute('data-status', 'ok')

    // Past midnight UTC, the owner's day: due today, not overdue yet.
    vi.setSystemTime(new Date('2026-12-19T00:10:00Z'))
    act(() => vi.advanceTimersByTime(60_000))
    expect(within(section('Today')).getByText('Sensor change')).toBeInTheDocument()
    expect(card('Sensor change')).toHaveAttribute('data-status', 'due')

    vi.setSystemTime(new Date('2026-12-19T00:40:00Z'))
    act(() => vi.advanceTimersByTime(60_000))
    expect(card('Sensor change')).toHaveAttribute('data-status', 'overdue')
  })
})

// T264: nothing saved on the device and no server: say so instead of an error or an empty list.
describe('DashboardPage with the server unreachable and no data', () => {
  afterEach(() => {
    reachableRef.current = true
  })

  it('shows the offline placeholder', async () => {
    reachableRef.current = false
    server.use(mockNetworkError('get', '/dashboard/'))
    renderWithProviders(<DashboardPage />)
    await screen.findByTestId('offline-locked-placeholder')
    // The other queries of the page settle too.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(screen.getByTestId('offline-locked-placeholder')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 1, name: /Could not load data/ })).not.toBeInTheDocument()
  })
})
