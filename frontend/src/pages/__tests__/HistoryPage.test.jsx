import { act, screen, waitFor, fireEvent, within } from '@testing-library/react'
import { QueryClient } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import { list } from '../../offline/queue'
import { server } from '../../test/mocks/server'
import { renderWithProviders } from '../../test/helpers'
import OfflineRouteGuard from '../../components/OfflineRouteGuard'
import { setReachable } from '../../offline/reachability'
import HistoryPage from '../HistoryPage'

const BASE = 'http://localhost/api'

const mockEntries = [
  {
    id: 1,
    routine: 1,
    routine_name: 'Take vitamins',
    stock_name: 'Vitamin D',
    created_at: '2026-03-01T09:00:00Z',
    client_created_at: null,
    notes: 'morning dose',
    consumed_lots: [{ lot_number: 'LOT-V1', expiry_date: '2027-01-01', quantity: 1 }],
  },
  {
    id: 2,
    routine: 2,
    routine_name: 'Water filter',
    stock_name: null,
    created_at: '2026-03-01T15:00:00Z',
    client_created_at: null,
    notes: '',
    consumed_lots: [],
  },
]

const mockConsumptions = [
  {
    id: 1,
    stock: 1,
    stock_name: 'Insulin pens',
    quantity: 1,
    consumed_lots: [{ lot_number: null, expiry_date: '2026-06-01', quantity: 1 }],
    notes: '',
    created_at: '2026-03-01T10:00:00Z',
    client_created_at: null,
  },
]

const mockStocks = [
  {
    id: 1,
    name: 'Insulin pens',
    quantity: 5,
    lots: [],
    stock_severity: 'ok',
    expiry_severity: 'ok',
  },
]

function setupHandlers({ entries = mockEntries, consumptions = mockConsumptions, stocks = mockStocks } = {}) {
  server.use(
    http.get(`${BASE}/entries/`, () => HttpResponse.json({ results: entries, next: null })),
    http.get(`${BASE}/stock-consumptions/`, () => HttpResponse.json({ results: consumptions, next: null })),
    http.get(`${BASE}/stock/`, () => HttpResponse.json({ results: stocks })),
    http.get(`${BASE}/routines/`, () =>
      HttpResponse.json([
        { id: 1, name: 'Take vitamins' },
        { id: 2, name: 'Water filter' },
      ]),
    ),
  )
}

/** Get entry names from .entryName spans (avoids matching <option> elements). */
function getEntryNames(container) {
  return [...container.querySelectorAll('.entryName')].map((el) => el.textContent)
}

describe('HistoryPage', () => {
  it('shows loading state initially', () => {
    renderWithProviders(<HistoryPage />)
    expect(screen.getByTestId('spinner')).toBeInTheDocument()
  })

  it('shows error state on API failure', async () => {
    server.use(http.get(`${BASE}/entries/`, () => new HttpResponse(null, { status: 500 })))
    renderWithProviders(<HistoryPage />)
    await waitFor(() => expect(screen.getByText(/Could not load data/)).toBeInTheDocument())
  })

  it('with no filter applied the empty state offers nothing to clear', async () => {
    renderWithProviders(<HistoryPage />)
    await screen.findByText('No entries found.')
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument()
  })

  it('a filtered empty list can clear its filters', async () => {
    const { user } = renderWithProviders(<HistoryPage />, { initialEntries: ['/history?type=routines&routine=1'] })
    await screen.findByText('No entries found.')
    await user.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(screen.getByLabelText('Type')).toHaveValue('all')
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument()
  })

  it('shows empty state when no entries', async () => {
    renderWithProviders(<HistoryPage />)
    await waitFor(() => expect(screen.getByText('No entries found.')).toBeInTheDocument())
  })

  it('renders entries grouped by date', async () => {
    setupHandlers({ consumptions: [] })
    const { container } = renderWithProviders(<HistoryPage />)
    await waitFor(() => expect(getEntryNames(container)).toContain('Take vitamins'))
    expect(getEntryNames(container)).toContain('Water filter')
    // Each day is a heading under the page's h1 (#169).
    expect(screen.getAllByRole('heading', { level: 2 }).length).toBeGreaterThan(0)
  })

  it('renders routine filter dropdown when routines type is selected', async () => {
    setupHandlers()
    const { user } = renderWithProviders(<HistoryPage />)
    const typeSelect = await screen.findByDisplayValue('All')
    await user.selectOptions(typeSelect, 'routines')
    await waitFor(() => expect(screen.getByDisplayValue('All routines')).toBeInTheDocument())
  })

  it('shows load more button when there is a next page', async () => {
    server.use(
      http.get(`${BASE}/entries/`, () =>
        HttpResponse.json({
          results: [
            { id: 1, routine_name: 'Vitamins', created_at: '2025-02-20T09:00:00Z', notes: '', consumed_lots: [] },
          ],
          next: '/api/entries/?page=2',
        }),
      ),
    )
    renderWithProviders(<HistoryPage />)
    await waitFor(() => expect(screen.getByText('Load more')).toBeInTheDocument())
  })

  it('loads more entries when button clicked', async () => {
    server.use(
      http.get(`${BASE}/entries/`, ({ request }) => {
        const url = new URL(request.url)
        const p = url.searchParams.get('page') || '1'
        if (p === '1') {
          return HttpResponse.json({
            results: [
              { id: 1, routine_name: 'Vitamins', created_at: '2025-02-20T09:00:00Z', notes: '', consumed_lots: [] },
            ],
            next: '/api/entries/?page=2',
          })
        }
        return HttpResponse.json({
          results: [
            {
              id: 2,
              routine_name: 'Replaced filter',
              created_at: '2025-02-19T09:00:00Z',
              notes: '',
              consumed_lots: [],
            },
          ],
          next: null,
        })
      }),
    )
    const { user, container } = renderWithProviders(<HistoryPage />)
    await waitFor(() => expect(screen.getByText('Load more')).toBeInTheDocument())
    await user.click(screen.getByText('Load more'))
    await waitFor(() => expect(getEntryNames(container)).toContain('Replaced filter'))
  })

  it('shows loading label on the pagination button while the next page is in flight', async () => {
    let resolveSecond
    server.use(
      http.get(`${BASE}/entries/`, ({ request }) => {
        const p = new URL(request.url).searchParams.get('page') || '1'
        if (p === '1') {
          return HttpResponse.json({
            results: [
              { id: 1, routine_name: 'Vitamins', created_at: '2025-02-20T09:00:00Z', notes: '', consumed_lots: [] },
            ],
            next: '/api/entries/?page=2',
          })
        }
        return new Promise((r) => {
          resolveSecond = r
        })
      }),
    )
    const { user } = renderWithProviders(<HistoryPage />)
    await waitFor(() => expect(screen.getByText('Load more')).toBeInTheDocument())
    await user.click(screen.getByText('Load more'))
    await waitFor(() => expect(screen.getByText('Loading…')).toBeInTheDocument())
    resolveSecond(HttpResponse.json({ results: [], next: null }))
  })

  /** Two pages of consumptions: «Insulin pens» on the first, «Test strips» on the second. */
  function pagedConsumptions() {
    return http.get(`${BASE}/stock-consumptions/`, ({ request }) => {
      const p = new URL(request.url).searchParams.get('page')
      if (p === '1') {
        return HttpResponse.json({ results: mockConsumptions, next: '/api/stock-consumptions/?page=2' })
      }
      return HttpResponse.json({
        results: [{ ...mockConsumptions[0], id: 2, stock_name: 'Test strips', created_at: '2026-02-01T10:00:00Z' }],
        next: null,
      })
    })
  }

  it('«Consumptions» loads the next page of consumptions past the first (#216)', async () => {
    setupHandlers()
    server.use(pagedConsumptions())
    const { user, container } = renderWithProviders(<HistoryPage />)
    await user.selectOptions(await screen.findByDisplayValue('All'), 'consumptions')
    await waitFor(() => expect(getEntryNames(container)).toEqual(['Insulin pens']))

    await user.click(screen.getByText('Load more'))
    await waitFor(() => expect(getEntryNames(container)).toEqual(['Insulin pens', 'Test strips']))
    expect(screen.queryByText('Load more')).not.toBeInTheDocument()
  })

  it('«All» pages both lists with one tap and never slots rows in above shown ones (#216)', async () => {
    const entry = (id, routine_name, created_at) => ({ ...mockEntries[0], id, routine_name, created_at })
    setupHandlers()
    server.use(
      // Consumptions: «Insulin pens» (03-01), then «Test strips» (02-01) on page 2.
      pagedConsumptions(),
      // Entries: page 1 reaches back to 01-20, past the consumptions loaded so far.
      http.get(`${BASE}/entries/`, ({ request }) => {
        if (new URL(request.url).searchParams.get('page') === '1') {
          return HttpResponse.json({
            results: [entry(1, 'Vitamins', '2026-03-02T09:00:00Z'), entry(2, 'Old routine', '2026-01-20T09:00:00Z')],
            next: '/api/entries/?page=2',
          })
        }
        return HttpResponse.json({ results: [entry(3, 'Filter', '2026-01-10T09:00:00Z')], next: null })
      }),
    )
    const { user, container } = renderWithProviders(<HistoryPage />)
    // «Old routine» waits: consumptions older than 03-01 are not loaded yet.
    await waitFor(() => expect(getEntryNames(container)).toEqual(['Vitamins', 'Insulin pens']))

    await user.click(screen.getByText('Load more'))
    await waitFor(() =>
      expect(getEntryNames(container)).toEqual(['Vitamins', 'Insulin pens', 'Test strips', 'Old routine', 'Filter']),
    )
    expect(screen.queryByText('Load more')).not.toBeInTheDocument()
  })

  it('a consumptions list cached as a plain array before #216 does not break the page', async () => {
    setupHandlers()
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    // The key and shape the page used before #216, as the persister restores it.
    const from = new Date()
    from.setDate(from.getDate() - 15)
    const dateFrom = from.toISOString().slice(0, 10)
    const dateTo = new Date().toISOString().slice(0, 10)
    queryClient.setQueryData(
      ['stock-consumptions', { stock: undefined, dateFrom, dateTo, direct: true, enabled: true }],
      mockConsumptions,
    )
    const { container } = renderWithProviders(<HistoryPage />, { queryClient })
    await waitFor(() => expect(getEntryNames(container)).toContain('Insulin pens'))
  })

  it('renders History title', async () => {
    renderWithProviders(<HistoryPage />)
    expect(screen.getByText('History')).toBeInTheDocument()
  })
})

describe('HistoryPage — date range', () => {
  it('applies a date range via the picker', async () => {
    setupHandlers()
    const { user, container } = renderWithProviders(<HistoryPage />)
    await waitFor(() => expect(getEntryNames(container).length).toBeGreaterThan(0))

    // Open date range picker by clicking the trigger button (shows "Last 15 days" default)
    const toggleBtn = screen.getByText('Last 15 days')
    await user.click(toggleBtn)

    // Select "Last 30 days" preset
    await user.click(screen.getByText('Last 30 days'))

    // After applying, the entries should re-render (with same mock data)
    await waitFor(() => expect(getEntryNames(container).length).toBeGreaterThan(0))
  })
})

describe('HistoryPage — type filter', () => {
  it('default shows both routines and consumptions', async () => {
    setupHandlers()
    const { container } = renderWithProviders(<HistoryPage />)
    await waitFor(() => {
      const names = getEntryNames(container)
      expect(names).toContain('Take vitamins')
      expect(names).toContain('Insulin pens')
    })
  })

  it('filter by routines only hides consumptions', async () => {
    setupHandlers()
    const { user, container } = renderWithProviders(<HistoryPage />)
    await waitFor(() => expect(getEntryNames(container)).toContain('Take vitamins'))

    const typeSelect = screen.getByDisplayValue('All')
    await user.selectOptions(typeSelect, 'routines')

    await waitFor(() => {
      const names = getEntryNames(container)
      expect(names).toContain('Take vitamins')
      expect(names).not.toContain('Insulin pens')
    })
  })

  it('filter by consumptions only hides routine entries', async () => {
    setupHandlers()
    const { user, container } = renderWithProviders(<HistoryPage />)
    await waitFor(() => expect(getEntryNames(container)).toContain('Take vitamins'))

    const typeSelect = screen.getByDisplayValue('All')
    await user.selectOptions(typeSelect, 'consumptions')

    await waitFor(() => {
      const names = getEntryNames(container)
      expect(names).toContain('Insulin pens')
      expect(names).not.toContain('Take vitamins')
    })
  })

  it('stock filter appears only when consumptions type is selected', async () => {
    setupHandlers()
    const { user } = renderWithProviders(<HistoryPage />)
    await waitFor(() => expect(screen.queryByDisplayValue('All items')).not.toBeInTheDocument())
    const typeSelect = screen.getByDisplayValue('All')
    await user.selectOptions(typeSelect, 'consumptions')
    await waitFor(() => expect(screen.getByDisplayValue('All items')).toBeInTheDocument())
  })

  it('stock filter hidden when routines only selected', async () => {
    setupHandlers()
    const { user, container } = renderWithProviders(<HistoryPage />)
    await waitFor(() => expect(getEntryNames(container)).toContain('Take vitamins'))

    const typeSelect = screen.getByDisplayValue('All')
    await user.selectOptions(typeSelect, 'routines')

    await waitFor(() => {
      expect(screen.queryByText('All items')).not.toBeInTheDocument()
    })
  })
})

describe('HistoryPage — consumption entries display', () => {
  it('consumption entries expose data-entry-type="consumption"', async () => {
    setupHandlers({ entries: [] })
    const { container } = renderWithProviders(<HistoryPage />)
    await waitFor(() => expect(getEntryNames(container)).toContain('Insulin pens'))
    expect(container.querySelectorAll('[data-entry-type="consumption"]').length).toBeGreaterThan(0)
  })

  it('routine entries expose data-entry-type="routine"', async () => {
    setupHandlers({ consumptions: [] })
    const { container } = renderWithProviders(<HistoryPage />)
    await waitFor(() => expect(getEntryNames(container)).toContain('Take vitamins'))
    expect(container.querySelectorAll('[data-entry-type="routine"]').length).toBeGreaterThan(0)
  })

  it('routine entries show consumed stock as "N × name (lot)"', async () => {
    setupHandlers({ consumptions: [] })
    const { container } = renderWithProviders(<HistoryPage />)
    await waitFor(() => expect(getEntryNames(container)).toContain('Take vitamins'))
    // Take vitamins consumed 1 unit of Vitamin D from LOT-V1. The stock name
    // sits in its own element so it can carry the value styling, so assert
    // across the badge's children rather than on a single text node.
    expect(screen.getByTestId('entry-stock-badge')).toHaveTextContent('1 × Vitamin D')
    expect(screen.getByText('LOT-V1')).toBeInTheDocument()
  })

  it('merged list sorted by created_at descending', async () => {
    setupHandlers()
    const { container } = renderWithProviders(<HistoryPage />)
    // All on same date (2026-03-01): Water filter 15:00 > Insulin pens 10:00 > Take vitamins 09:00
    await waitFor(() => expect(getEntryNames(container).length).toBe(3))
    const names = getEntryNames(container)
    expect(names.indexOf('Water filter')).toBeLessThan(names.indexOf('Insulin pens'))
    expect(names.indexOf('Insulin pens')).toBeLessThan(names.indexOf('Take vitamins'))
  })

  it('merged list uses client_created_at over created_at when present', async () => {
    // Take vitamins: created_at 09:00 but client_created_at 16:00 → should rank first
    // Insulin pens:  created_at 10:00, client_created_at null  → uses 10:00
    // Water filter:  created_at 15:00, client_created_at null  → uses 15:00
    // Expected order: Take vitamins (16:00) > Water filter (15:00) > Insulin pens (10:00)
    server.use(
      http.get(`${BASE}/entries/`, () =>
        HttpResponse.json({
          results: [
            { ...mockEntries[0], client_created_at: '2026-03-01T16:00:00Z' },
            { ...mockEntries[1], client_created_at: null },
          ],
          next: null,
        }),
      ),
      http.get(`${BASE}/stock-consumptions/`, () => HttpResponse.json({ results: mockConsumptions, next: null })),
      http.get(`${BASE}/stock/`, () => HttpResponse.json({ results: mockStocks })),
      http.get(`${BASE}/routines/`, () => HttpResponse.json([])),
    )
    const { container } = renderWithProviders(<HistoryPage />)
    await waitFor(() => expect(getEntryNames(container).length).toBe(3))
    const names = getEntryNames(container)
    expect(names.indexOf('Take vitamins')).toBeLessThan(names.indexOf('Water filter'))
    expect(names.indexOf('Water filter')).toBeLessThan(names.indexOf('Insulin pens'))
  })
})

describe('HistoryPage — notes editing', () => {
  it('shows add-note button for entries without notes', async () => {
    setupHandlers()
    renderWithProviders(<HistoryPage />)
    await waitFor(() => {
      const addNoteButtons = screen.getAllByRole('button', { name: 'Add note' })
      expect(addNoteButtons.length).toBeGreaterThan(0)
    })
  })

  it('shows existing notes text', async () => {
    setupHandlers()
    renderWithProviders(<HistoryPage />)
    await waitFor(() => expect(screen.getByText('morning dose')).toBeInTheDocument())
  })

  it('edits a routine entry note and saves it from the button', async () => {
    let patchCalled = false
    server.use(
      http.patch(`${BASE}/entries/:id/`, async ({ request }) => {
        const body = await request.json()
        patchCalled = true
        return HttpResponse.json({
          id: 1,
          routine: 1,
          routine_name: 'Take vitamins',
          created_at: '2026-03-01T09:00:00Z',
          notes: body.notes,
          consumed_lots: [],
        })
      }),
    )
    setupHandlers()
    const { user } = renderWithProviders(<HistoryPage />)
    await waitFor(() => expect(screen.getByText('morning dose')).toBeInTheDocument())

    // Click notes to enter edit mode
    // The note is plain text now; editing starts from the pencil beside it.
    await user.click(screen.getByTestId('edit-note'))

    // Should now have an input
    const input = screen.getByDisplayValue('morning dose')
    await user.clear(input)
    await user.type(input, 'updated note')
    // Saving is explicit now: the check button, not blur.
    await user.click(screen.getByTestId('save-note'))

    await waitFor(() => expect(patchCalled).toBe(true))
    await waitFor(() => expect(screen.getByText('Saved')).toBeInTheDocument())
  })

  it('saves note on Enter key press', async () => {
    let patchCalled = false
    server.use(
      http.patch(`${BASE}/entries/:id/`, async ({ request }) => {
        const body = await request.json()
        patchCalled = true
        return HttpResponse.json({
          id: 1,
          routine: 1,
          routine_name: 'Take vitamins',
          created_at: '2026-03-01T09:00:00Z',
          notes: body.notes,
          consumed_lots: [],
        })
      }),
    )
    setupHandlers()
    const { user } = renderWithProviders(<HistoryPage />)
    await waitFor(() => expect(screen.getByText('morning dose')).toBeInTheDocument())

    // The note is plain text now; editing starts from the pencil beside it.
    await user.click(screen.getByTestId('edit-note'))
    const input = screen.getByDisplayValue('morning dose')
    await user.clear(input)
    await user.type(input, 'enter note{Enter}')

    await waitFor(() => expect(patchCalled).toBe(true))
  })

  it('edit notes on consumption entry', async () => {
    let patchCalled = false
    server.use(
      http.patch(`${BASE}/stock-consumptions/:id/`, async ({ request }) => {
        const body = await request.json()
        patchCalled = true
        return HttpResponse.json({
          id: 1,
          stock: 1,
          stock_name: 'Insulin pens',
          quantity: 1,
          consumed_lots: [],
          notes: body.notes,
          created_at: '2026-03-01T10:00:00Z',
        })
      }),
    )
    // Use only consumption entries (no routine entries) to avoid ambiguity
    setupHandlers({ entries: [] })
    const { user, container } = renderWithProviders(<HistoryPage />)
    await waitFor(() => expect(getEntryNames(container)).toContain('Insulin pens'))

    // Consumption has empty notes, click the add-note button
    const addBtn = screen.getByRole('button', { name: 'Add note' })
    await user.click(addBtn)

    const input = screen.getByPlaceholderText('Add a note…')
    await user.type(input, 'my consumption note')
    // Saving is explicit now: the check button, not blur.
    await user.click(screen.getByTestId('save-note'))

    await waitFor(() => expect(patchCalled).toBe(true))
  })
})

describe('HistoryPage — consumption fetch edge cases', () => {
  it('handles consumptions API failure gracefully', async () => {
    server.use(
      http.get(`${BASE}/entries/`, () => HttpResponse.json({ results: mockEntries, next: null })),
      http.get(`${BASE}/stock-consumptions/`, () => new HttpResponse(null, { status: 500 })),
      http.get(`${BASE}/stock/`, () => HttpResponse.json({ results: mockStocks })),
      http.get(`${BASE}/routines/`, () => HttpResponse.json([{ id: 1, name: 'Take vitamins' }])),
    )
    const { container } = renderWithProviders(<HistoryPage />)
    // Should still show routine entries even if consumptions fail
    await waitFor(() => expect(getEntryNames(container)).toContain('Take vitamins'))
  })

  it('handles consumptions response without results wrapper', async () => {
    server.use(
      http.get(`${BASE}/entries/`, () => HttpResponse.json({ results: [], next: null })),
      http.get(`${BASE}/stock-consumptions/`, () => HttpResponse.json(mockConsumptions)),
      http.get(`${BASE}/stock/`, () => HttpResponse.json({ results: mockStocks })),
      http.get(`${BASE}/routines/`, () => HttpResponse.json([])),
    )
    const { container } = renderWithProviders(<HistoryPage />)
    await waitFor(() => expect(getEntryNames(container)).toContain('Insulin pens'))
  })
})

describe('HistoryPage — note editing edge cases', () => {
  it('cancels note editing on Escape key', async () => {
    setupHandlers()
    const { user } = renderWithProviders(<HistoryPage />)
    await waitFor(() => expect(screen.getByText('morning dose')).toBeInTheDocument())

    // The note is plain text now; editing starts from the pencil beside it.
    await user.click(screen.getByTestId('edit-note'))
    const input = screen.getByDisplayValue('morning dose')
    await user.keyboard('{Escape}')

    // Should exit edit mode — input should be gone
    expect(screen.queryByDisplayValue('morning dose')).not.toBeInTheDocument()
    // Notes text should still show
    expect(screen.getByText('morning dose')).toBeInTheDocument()
  })

  it('does not save the note offline: says so and keeps the typed text (#258, #260)', async () => {
    // Editing is online-only: the note is not queued, the optimistic edit is undone.
    server.use(http.patch(`${BASE}/entries/:id/`, () => HttpResponse.error()))
    setupHandlers()
    // Behind the guard, as in the app: with the server down it covers the page.
    act(() => setReachable(true))
    const { user } = renderWithProviders(
      <OfflineRouteGuard>
        <HistoryPage />
      </OfflineRouteGuard>,
    )
    await waitFor(() => expect(screen.getByText('morning dose')).toBeInTheDocument())

    // The note is plain text now; editing starts from the pencil beside it.
    await user.click(screen.getByTestId('edit-note'))
    const input = screen.getByDisplayValue('morning dose')
    await user.clear(input)
    await user.type(input, 'offline note')
    // Saving is explicit now: the check button, not blur.
    await user.click(screen.getByTestId('save-note'))

    expect(await screen.findByText('Action not available offline')).toBeInTheDocument()
    expect(screen.getByTestId('offline-locked-placeholder')).toBeInTheDocument()
    expect(await list()).toHaveLength(0)

    // The server is back: the typed text is still in the editor, to save again (#260).
    act(() => setReachable(true))
    expect(screen.getByTestId('note-input')).toBeVisible()
    expect(screen.getByTestId('note-input')).toHaveValue('offline note')
  })

  it('keeps the typed note after a failed save, and saves it on the next try (#260)', async () => {
    const saved = []
    server.use(
      http.patch(`${BASE}/entries/:id/`, async ({ request }) => {
        const { notes } = await request.json()
        saved.push(notes)
        if (saved.length === 1) return new HttpResponse(null, { status: 500 })
        return HttpResponse.json({ ...mockEntries[0], notes })
      }),
    )
    setupHandlers()
    const { user } = renderWithProviders(<HistoryPage />)
    await user.click(await screen.findByTestId('edit-note'))
    const input = screen.getByTestId('note-input')
    await user.clear(input)
    await user.type(input, 'fail note')
    await user.click(screen.getByTestId('save-note'))

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByTestId('note-input')).toHaveValue('fail note')

    await user.click(screen.getByTestId('save-note'))
    await waitFor(() => expect(screen.queryByTestId('note-input')).not.toBeInTheDocument())
    expect(screen.getByText('fail note')).toBeInTheDocument()
    expect(saved).toEqual(['fail note', 'fail note'])
  })

  it('the editor cannot be dismissed while the save is on its way (#260)', async () => {
    let fail
    server.use(
      http.patch(`${BASE}/entries/:id/`, async () => {
        await new Promise((resolve) => (fail = resolve))
        return new HttpResponse(null, { status: 500 })
      }),
    )
    setupHandlers()
    const { user } = renderWithProviders(<HistoryPage />)
    await user.click(await screen.findByTestId('edit-note'))
    await user.clear(screen.getByTestId('note-input'))
    await user.type(screen.getByTestId('note-input'), 'slow note')
    await user.click(screen.getByTestId('save-note'))
    await waitFor(() => expect(fail).toBeDefined())
    expect(screen.getByTestId('save-note')).toBeDisabled()
    // Nor by opening the note of another entry.
    for (const add of screen.getAllByTestId('add-note')) expect(add).toBeDisabled()

    await user.keyboard('{Escape}')
    await user.click(screen.getByText('History'))
    fail()

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByTestId('note-input')).toHaveValue('slow note')
    await waitFor(() => expect(screen.getByTestId('save-note')).toBeEnabled())
  })

  it('keeps the typed note when someone else changed it, and the next save goes through (#260)', async () => {
    const theirs = { ...mockEntries[0], notes: 'their note', updated_at: '2026-03-02T10:00:00Z' }
    const seen = []
    let current = { ...mockEntries[0], updated_at: '2026-03-01T09:00:00Z' }
    setupHandlers()
    server.use(
      http.get(`${BASE}/entries/`, () => HttpResponse.json({ results: [current], next: null })),
      http.patch(`${BASE}/entries/:id/`, async ({ request }) => {
        seen.push(request.headers.get('If-Unmodified-Since'))
        if (seen.length === 1) {
          current = theirs
          return HttpResponse.json({ error: 'conflict', current: theirs }, { status: 412 })
        }
        current = { ...theirs, notes: (await request.json()).notes }
        return HttpResponse.json(current)
      }),
    )
    const { user } = renderWithProviders(<HistoryPage />)
    await user.click(await screen.findByTestId('edit-note'))
    await user.clear(screen.getByTestId('note-input'))
    await user.type(screen.getByTestId('note-input'), 'my note')
    await user.click(screen.getByTestId('save-note'))

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByTestId('note-input')).toHaveValue('my note')

    await user.click(screen.getByTestId('save-note'))
    expect(await screen.findByText('my note')).toBeInTheDocument()
    expect(screen.queryByTestId('note-input')).not.toBeInTheDocument()
    expect(seen[1]).not.toBe(seen[0])
  })

  it('filters stock consumptions by stock', async () => {
    setupHandlers()
    const { user } = renderWithProviders(<HistoryPage />)
    const typeSelect = await screen.findByDisplayValue('All')
    await user.selectOptions(typeSelect, 'consumptions')

    const stockCombobox = await screen.findByDisplayValue('All items')
    await user.click(stockCombobox)
    await waitFor(() => expect(screen.getByRole('option', { name: 'Insulin pens' })).toBeInTheDocument())
    await user.click(screen.getByRole('option', { name: 'Insulin pens' }))

    await waitFor(() => expect(screen.getByText('History')).toBeInTheDocument())
  })

  it('filters routine entries by routine', async () => {
    setupHandlers()
    const { user, container } = renderWithProviders(<HistoryPage />)
    await waitFor(() => expect(getEntryNames(container)).toContain('Take vitamins'))

    const typeSelect = screen.getByDisplayValue('All')
    await user.selectOptions(typeSelect, 'routines')

    const routineCombobox = await screen.findByDisplayValue('All routines')
    await user.click(routineCombobox)
    await waitFor(() => expect(screen.getByRole('option', { name: 'Take vitamins' })).toBeInTheDocument())
    await user.click(screen.getByRole('option', { name: 'Take vitamins' }))

    await waitFor(() => expect(screen.getByText('History')).toBeInTheDocument())
  })
})

describe('HistoryPage — sharing', () => {
  it('shows the author display name on routine entries owned by someone else', async () => {
    const entriesWithUser = [
      {
        ...mockEntries[0],
        completed_by_id: 99,
        completed_by_display_name: 'Alice',
      },
    ]
    server.use(
      http.get(`${BASE}/entries/`, () => HttpResponse.json({ results: entriesWithUser, next: null })),
      http.get(`${BASE}/stock-consumptions/`, () => HttpResponse.json({ results: [], next: null })),
      http.get(`${BASE}/stock/`, () => HttpResponse.json({ results: [] })),
      http.get(`${BASE}/routines/`, () => HttpResponse.json([])),
    )
    renderWithProviders(<HistoryPage />)
    await waitFor(() => expect(screen.getByText('Take vitamins')).toBeInTheDocument())
    expect(screen.getByLabelText(/by Alice/)).toBeInTheDocument()
    expect(screen.getByText('Alice')).toBeInTheDocument()
  })

  it('shows the consumer display name on stock consumptions owned by someone else', async () => {
    const consumptionsWithUser = [
      {
        ...mockConsumptions[0],
        consumed_by_id: 99,
        consumed_by_display_name: 'Bob',
      },
    ]
    server.use(
      http.get(`${BASE}/entries/`, () => HttpResponse.json({ results: [], next: null })),
      http.get(`${BASE}/stock-consumptions/`, () => HttpResponse.json({ results: consumptionsWithUser, next: null })),
      http.get(`${BASE}/stock/`, () => HttpResponse.json({ results: [] })),
      http.get(`${BASE}/routines/`, () => HttpResponse.json([])),
    )
    renderWithProviders(<HistoryPage />)
    await waitFor(() => expect(screen.getByText('Insulin pens')).toBeInTheDocument())
    expect(screen.getByLabelText(/by Bob/)).toBeInTheDocument()
    expect(screen.getByText('Bob')).toBeInTheDocument()
  })
})

describe('HistoryPage — initial filters from URL query', () => {
  it('defaults the type filter to "routines" when ?routine= is present and no type is given', async () => {
    setupHandlers()
    renderWithProviders(<HistoryPage />, { initialEntries: ['/?routine=1'] })
    // The stock filter is hidden while type is "routines".
    await waitFor(() => expect(screen.getByDisplayValue('Routines')).toBeInTheDocument())
    expect(screen.queryByText('All items')).not.toBeInTheDocument()
    // And the routine select is pre-populated with the URL value.
    await waitFor(() => expect(screen.getByDisplayValue('Take vitamins')).toBeInTheDocument())
  })

  it('defaults the type filter to "consumptions" when ?stock= is present and no type is given', async () => {
    setupHandlers()
    renderWithProviders(<HistoryPage />, { initialEntries: ['/?stock=1'] })
    // The routine filter is hidden while type is "consumptions".
    await waitFor(() => expect(screen.getByDisplayValue('Stock')).toBeInTheDocument())
    expect(screen.queryByText('All routines')).not.toBeInTheDocument()
    // And the stock select is pre-populated with the URL value.
    await waitFor(() => expect(screen.getByDisplayValue('Insulin pens')).toBeInTheDocument())
  })

  it('honours an explicit ?type= when it is one of the allowed values', async () => {
    setupHandlers()
    renderWithProviders(<HistoryPage />, { initialEntries: ['/?type=routines'] })
    await waitFor(() => expect(screen.getByDisplayValue('Routines')).toBeInTheDocument())
    expect(screen.queryByText('All items')).not.toBeInTheDocument()
  })
})

describe('HistoryPage — API format variants', () => {
  it('handles routines paginated response format', async () => {
    server.use(
      http.get(`${BASE}/entries/`, () => HttpResponse.json({ results: [], next: null })),
      http.get(`${BASE}/stock-consumptions/`, () => HttpResponse.json({ results: [], next: null })),
      http.get(`${BASE}/stock/`, () => HttpResponse.json([])),
      http.get(`${BASE}/routines/`, () => HttpResponse.json({ results: [{ id: 1, name: 'Take vitamins' }], count: 1 })),
    )
    const { user } = renderWithProviders(<HistoryPage />, { initialEntries: ['/?type=routines'] })
    // Open the combobox to confirm the paginated routines response is parsed correctly
    const routineCombobox = await screen.findByDisplayValue('All routines')
    await user.click(routineCombobox)
    await waitFor(() => expect(screen.getByRole('option', { name: 'Take vitamins' })).toBeInTheDocument())
  })

  it('handles stocks plain array response format', async () => {
    server.use(
      http.get(`${BASE}/entries/`, () => HttpResponse.json({ results: [], next: null })),
      http.get(`${BASE}/stock-consumptions/`, () => HttpResponse.json({ results: [], next: null })),
      http.get(`${BASE}/stock/`, () => HttpResponse.json([{ id: 1, name: 'Filters', quantity: 5 }])),
      http.get(`${BASE}/routines/`, () => HttpResponse.json([])),
    )
    const { user } = renderWithProviders(<HistoryPage />, { initialEntries: ['/?type=consumptions'] })
    // Open the combobox to confirm the plain array stocks response is parsed correctly
    const stockCombobox = await screen.findByDisplayValue('All items')
    await user.click(stockCombobox)
    await waitFor(() => expect(screen.getByRole('option', { name: 'Filters' })).toBeInTheDocument())
  })
})

describe('HistoryPage — consumptions a routine made (T249)', () => {
  const routineConsumption = {
    ...mockConsumptions[0],
    id: 2,
    routine_entry: 1,
    routine_name: 'Take vitamins',
    created_at: '2026-03-01T11:00:00Z',
  }

  /** Records the query string of every consumptions request. */
  function recordConsumptionRequests(consumptions) {
    const searches = []
    server.use(
      http.get(`${BASE}/stock-consumptions/`, ({ request }) => {
        searches.push(new URL(request.url).searchParams)
        return HttpResponse.json({ results: consumptions, next: null })
      }),
    )
    return searches
  }

  function consumptionCards(container) {
    return [...container.querySelectorAll('[data-entry-type="consumption"]')]
  }

  it('shows the routine as the origin, read-only, next to a direct one that keeps its note button', async () => {
    // «Consumptions» keeps the server's order (newest first): the routine one is first.
    setupHandlers({ consumptions: [routineConsumption, mockConsumptions[0]] })
    const { user, container } = renderWithProviders(<HistoryPage />)
    await user.selectOptions(await screen.findByDisplayValue('All'), 'consumptions')

    await waitFor(() => expect(consumptionCards(container)).toHaveLength(2))
    const [fromRoutine, direct] = consumptionCards(container)
    expect(within(fromRoutine).getByTestId('entry-origin')).toHaveTextContent('From routine: Take vitamins')
    expect(within(fromRoutine).queryByTestId('add-note')).not.toBeInTheDocument()
    expect(within(direct).queryByTestId('entry-origin')).not.toBeInTheDocument()
    expect(within(direct).getByTestId('add-note')).toBeInTheDocument()
  })

  it('«All» asks only the direct consumptions: the routine entries are already listed', async () => {
    setupHandlers()
    const searches = recordConsumptionRequests(mockConsumptions)
    const { container } = renderWithProviders(<HistoryPage />)

    await waitFor(() => expect(getEntryNames(container)).toContain('Insulin pens'))
    expect(searches.at(-1).get('direct')).toBe('true')
  })

  it('«Consumptions» asks every consumption, the routine ones included', async () => {
    setupHandlers()
    const searches = recordConsumptionRequests(mockConsumptions)
    const { user } = renderWithProviders(<HistoryPage />)
    await user.selectOptions(await screen.findByDisplayValue('All'), 'consumptions')

    await waitFor(() => expect(searches.at(-1).has('direct')).toBe(false))
  })
})
