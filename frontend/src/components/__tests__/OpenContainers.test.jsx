import 'fake-indexeddb/auto'
import { QueryClient } from '@tanstack/react-query'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { server } from '../../test/mocks/server'
import { mockNetworkError } from '../../test/mocks/handlers'
import { renderWithProviders } from '../../test/helpers'
import { clear } from '../../offline/queue'
import { __resetForTests as resetReachability, setReachable } from '../../offline/reachability'
import OpenContainers from '../OpenContainers'
import { useStock } from '../../hooks/useStock'

const BASE = 'http://localhost/api'

function daysFromNow(n) {
  const d = new Date()
  d.setDate(d.getDate() + n)
  return d.toISOString().slice(0, 10)
}

const bottle = (id, extra = {}) => ({
  id,
  label: '',
  level: 3,
  opened_on: '2026-12-01',
  discard_by: null,
  lot_number: '',
  expiry_date: null,
  updated_at: '2026-12-01T10:00:00Z',
  ...extra,
})

const baseStock = (extra = {}) => ({
  id: 7,
  name: 'Eye drops',
  kind: 'container',
  quantity: 1,
  quantity_available: 1,
  lots: [{ id: 50, quantity: 1, expiry_date: daysFromNow(200), lot_number: 'A1' }],
  open_containers: [bottle(11, { label: 'Home' })],
  remaining_quarters: 7,
  ...extra,
})

// As a page uses it: the stock comes from its cache, so every change made in
// the list (optimistic or the server's answer) shows on screen.
function Live({ id }) {
  const { data } = useStock(id)
  return data ? <OpenContainers stock={data} /> : null
}

function renderList(stock = baseStock()) {
  server.use(http.get(`${BASE}/stock/${stock.id}/`, () => HttpResponse.json(stock)))
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } },
  })
  queryClient.setQueryData(['stock', stock.id], stock)
  return renderWithProviders(<Live id={stock.id} />, { queryClient })
}

beforeEach(async () => {
  await clear()
  localStorage.setItem('access_token', 'test-token')
})

afterEach(async () => {
  await clear()
  localStorage.clear()
  resetReachability()
})

describe('OpenContainers', () => {
  it('lists each open bottle by label, with its opening day and gauge', () => {
    renderList(baseStock({ open_containers: [bottle(11, { label: 'Home' }), bottle(12, { level: 0 })] }))
    const rows = screen.getAllByTestId('open-container')
    expect(rows).toHaveLength(2)
    expect(within(rows[0]).getByText('Home')).toBeInTheDocument()
    expect(within(rows[0]).getByText(/^Opened /)).toBeInTheDocument()
    expect(within(rows[0]).getByRole('slider', { name: 'How much is left in Home' })).toBeInTheDocument()
    // Without a label, the opening day names the bottle.
    expect(within(rows[1]).getByRole('slider', { name: /How much is left in Opened / })).toBeInTheDocument()
  })

  it('tints the discard-by date like a lot expiry', () => {
    renderList(
      baseStock({
        open_containers: [
          bottle(11, { discard_by: daysFromNow(-1) }),
          bottle(12, { discard_by: daysFromNow(10) }),
          bottle(13, { discard_by: daysFromNow(90) }),
        ],
      }),
    )
    const rows = screen.getAllByTestId('open-container')
    expect(rows.map((row) => row.dataset.severity)).toEqual(['reached', 'soon', 'none'])
    expect(within(rows[0]).getByText(/^Discard by /)).toBeInTheDocument()
  })

  it('says so when nothing is open and nothing is sealed', () => {
    renderList(baseStock({ open_containers: [], quantity: 0, quantity_available: 0, lots: [] }))
    expect(screen.getByText('No bottle open.')).toBeInTheDocument()
    expect(screen.getByText('No sealed bottle left.')).toBeInTheDocument()
    expect(screen.queryByTestId('open-container-button')).not.toBeInTheDocument()
  })

  it('sets a level from the gauge, with the time it was taken and no precondition', async () => {
    let request
    server.use(
      http.patch(`${BASE}/stock/7/containers/11/`, async ({ request: req }) => {
        request = { body: await req.json(), since: req.headers.get('If-Unmodified-Since') }
        return HttpResponse.json(baseStock({ open_containers: [bottle(11, { label: 'Home', level: 2 })] }))
      }),
    )
    const { user } = renderList()
    screen.getByRole('slider').focus()
    await user.keyboard('{ArrowLeft}')
    await waitFor(() => expect(request?.body.level).toBe(2))
    expect(request.since).toBeNull()
    expect(Date.parse(request.body.client_created_at)).toBeLessThanOrEqual(Date.now())
  })

  it('says so when a later reading of the bottle was taken', async () => {
    server.use(
      http.patch(`${BASE}/stock/7/containers/11/`, () =>
        HttpResponse.json({ code: 'level_outdated' }, { status: 409 }),
      ),
    )
    const { user } = renderList()
    screen.getByRole('slider').focus()
    await user.keyboard('{ArrowLeft}')
    expect(await screen.findByTestId('toast-error')).toHaveTextContent(
      'Not saved: a newer level was set for this bottle.',
    )
  })

  it('opens a bottle with a label and offers Undo', async () => {
    let body
    let undone = false
    server.use(
      http.post(`${BASE}/stock/7/containers/`, async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ ...baseStock(), consumption_id: 99, container_id: 12 }, { status: 201 })
      }),
      http.delete(`${BASE}/stock-consumptions/99/`, () => {
        undone = true
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const { user } = renderList()
    await user.click(screen.getByTestId('open-container-button'))
    await user.type(screen.getByRole('textbox', { name: /Name/ }), 'Bag')
    await user.click(screen.getByRole('button', { name: 'Open' }))
    await waitFor(() => expect(body?.label).toBe('Bag'))
    expect(await screen.findByText('Bottle of Eye drops opened')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(undone).toBe(true))
  })

  it('opening offline queues it and says when it will happen', async () => {
    server.use(mockNetworkError('post', '/stock/7/containers/'))
    const { user } = renderList()
    await user.click(screen.getByTestId('open-container-button'))
    await user.click(screen.getByRole('button', { name: 'Open' }))
    expect(await screen.findByText(/will be opened when you are back online/)).toBeInTheDocument()
  })

  it('asks which lot when there is a choice', async () => {
    let body
    server.use(
      http.post(`${BASE}/stock/7/containers/`, async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ ...baseStock(), consumption_id: 99 }, { status: 201 })
      }),
    )
    const stock = baseStock({
      quantity: 2,
      quantity_available: 2,
      lots: [
        { id: 50, quantity: 1, expiry_date: daysFromNow(30), lot_number: 'A1' },
        { id: 51, quantity: 1, expiry_date: daysFromNow(300), lot_number: 'B2' },
      ],
    })
    const { user } = renderList(stock)
    await user.click(screen.getByTestId('open-container-button'))
    await user.click(screen.getByRole('button', { name: 'Open' }))
    expect(await screen.findByText('Which bottle?')).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: /B2/ }))
    await user.click(screen.getByRole('button', { name: 'Open' }))
    await waitFor(() => expect(body?.lot_selections).toEqual([{ lot_id: 51, quantity: 1 }]))
  })

  it('shows an error when opening is refused, and the lot picker can be cancelled', async () => {
    server.use(
      http.post(`${BASE}/stock/7/containers/`, () =>
        HttpResponse.json({ code: 'insufficient_stock', required: 1, available: 0 }, { status: 422 }),
      ),
    )
    const stock = baseStock({
      quantity: 2,
      quantity_available: 2,
      lots: [
        { id: 50, quantity: 1, expiry_date: daysFromNow(30), lot_number: 'A1' },
        { id: 51, quantity: 1, expiry_date: daysFromNow(300), lot_number: 'B2' },
      ],
    })
    const { user } = renderList(stock)
    await user.click(screen.getByTestId('open-container-button'))
    await user.click(screen.getByRole('button', { name: 'Open' }))
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(screen.queryByText('Which bottle?')).not.toBeInTheDocument()

    await user.click(screen.getByTestId('open-container-button'))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('textbox', { name: /Name/ })).not.toBeInTheDocument()
  })

  it('a refused opening shows the reason', async () => {
    server.use(
      http.post(`${BASE}/stock/7/containers/`, () =>
        HttpResponse.json({ code: 'insufficient_stock', required: 1, available: 0 }, { status: 422 }),
      ),
    )
    const { user } = renderList()
    await user.click(screen.getByTestId('open-container-button'))
    await user.click(screen.getByRole('button', { name: 'Open' }))
    expect(await screen.findByTestId('toast-error')).toBeInTheDocument()
  })

  it('with nothing open, offers to open one, counting from `quantity` when that is all it has', () => {
    renderList({ id: 7, name: 'Syrup', kind: 'container', quantity: 2, lots: [] })
    expect(screen.getByText('No bottle open.')).toBeInTheDocument()
    expect(screen.getByTestId('open-container-button')).toHaveTextContent('Open a bottle')
    expect(screen.getByTestId('open-container-button')).toHaveTextContent('2 sealed')
  })

  it('Escape closes the naming form', async () => {
    const { user } = renderList()
    await user.click(screen.getByTestId('open-container-button'))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('textbox', { name: /Name/ })).not.toBeInTheDocument()
  })

  it('a stock that knows no count has nothing sealed', () => {
    renderList({ id: 7, name: 'Syrup', kind: 'container', lots: [] })
    expect(screen.getByText('No sealed bottle left.')).toBeInTheDocument()
  })

  it('an answer without a consumption id gets no Undo', async () => {
    server.use(http.post(`${BASE}/stock/7/containers/`, () => HttpResponse.json(baseStock(), { status: 201 })))
    const { user } = renderList()
    await user.click(screen.getByTestId('open-container-button'))
    await user.click(screen.getByRole('button', { name: 'Open' }))
    expect(await screen.findByText('Bottle of Eye drops opened')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
  })

  it('the lot picker stays while the opening is in flight', async () => {
    server.use(http.post(`${BASE}/stock/7/containers/`, () => new Promise(() => {})))
    const stock = baseStock({
      quantity: 2,
      quantity_available: 2,
      lots: [
        { id: 50, quantity: 1, expiry_date: daysFromNow(30), lot_number: 'A1' },
        { id: 51, quantity: 1, expiry_date: daysFromNow(300), lot_number: 'B2' },
      ],
    })
    const { user } = renderList(stock)
    await user.click(screen.getByTestId('open-container-button'))
    await user.click(screen.getByRole('button', { name: 'Open' }))
    await user.click(await screen.findByRole('radio', { name: /A1/ }))
    await user.click(screen.getByRole('button', { name: 'Open' }))
    await user.keyboard('{Escape}')
    expect(screen.getByText('Which bottle?')).toBeInTheDocument()
  })
})

describe('OpenContainers — finishing a bottle from its gauge', () => {
  // A bottle on Reserve: one step down is Empty. The gauge waits two seconds
  // there before the bottle is finished.
  const onReserve = (extra = {}) => baseStock({ open_containers: [bottle(11, { label: 'Home', level: 0 })], ...extra })
  const gauge = () => screen.getByRole('slider', { name: 'How much is left in Home' })
  const emptyFromGauge = async () => {
    fireEvent.keyDown(gauge(), { key: 'ArrowLeft' })
    await act(() => vi.advanceTimersByTimeAsync(2000))
  }

  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }))
  afterEach(() => vi.useRealTimers())

  it('finishes it with a toast whose Undo reopens it', async () => {
    let emptied = false
    let reopened = false
    server.use(
      http.post(`${BASE}/stock/7/containers/11/empty/`, () => {
        emptied = true
        return HttpResponse.json(onReserve({ open_containers: [] }))
      }),
      http.post(`${BASE}/stock/7/containers/11/reopen/`, () => {
        reopened = true
        return HttpResponse.json(onReserve())
      }),
    )
    const { user } = renderList(onReserve())
    await emptyFromGauge()
    expect(await screen.findByText('Bottle of Eye drops finished')).toBeInTheDocument()
    expect(emptied).toBe(true)
    expect(screen.queryByTestId('open-container')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(reopened).toBe(true))
    expect(gauge()).toHaveAttribute('aria-valuetext', 'Reserve')
  })

  it('asks nothing more, even with sealed bottles left: "Open a bottle" is right there', async () => {
    server.use(
      http.post(`${BASE}/stock/7/containers/11/empty/`, () =>
        HttpResponse.json(onReserve({ open_containers: [], quantity: 3, quantity_available: 3 })),
      ),
    )
    renderList(onReserve({ quantity: 3, quantity_available: 3 }))
    await emptyFromGauge()
    await screen.findByText('Bottle of Eye drops finished')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByTestId('open-container-button')).toHaveTextContent('3 sealed')
    expect(screen.queryByRole('button', { name: /is empty|^Empty$/ })).not.toBeInTheDocument()
  })

  it('queued offline, it says when it will happen and offers no Undo', async () => {
    server.use(mockNetworkError('post', '/stock/7/containers/11/empty/'))
    renderList(onReserve())
    await emptyFromGauge()
    expect(await screen.findByText(/will be finished when you are back online/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
  })

  it('a refused "empty" shows an error and the bottle stays', async () => {
    server.use(http.post(`${BASE}/stock/7/containers/11/empty/`, () => HttpResponse.json({}, { status: 404 })))
    renderList(onReserve())
    await emptyFromGauge()
    expect(await screen.findByTestId('toast-error')).toBeInTheDocument()
    await waitFor(() => expect(gauge()).toHaveAttribute('aria-valuetext', 'Reserve'))
  })

  it('a refused Undo shows an error', async () => {
    server.use(
      http.post(`${BASE}/stock/7/containers/11/empty/`, () => HttpResponse.json(onReserve({ open_containers: [] }))),
      http.post(`${BASE}/stock/7/containers/11/reopen/`, () => HttpResponse.json({}, { status: 404 })),
    )
    const { user } = renderList(onReserve())
    await emptyFromGauge()
    await user.click(await screen.findByRole('button', { name: 'Undo' }))
    expect(await screen.findByTestId('toast-error')).toBeInTheDocument()
  })

  it('a pending bottle cannot be set or emptied yet', async () => {
    renderList(baseStock({ open_containers: [bottle('pending-1', { pending: true, level: 0 })] }))
    const slider = screen.getByRole('slider', { name: /How much is left/ })
    expect(slider).toHaveAttribute('aria-disabled', 'true')
    expect(slider).toHaveAttribute('aria-valuemin', '0')
    fireEvent.keyDown(slider, { key: 'ArrowLeft' })
    expect(slider).toHaveAttribute('aria-valuetext', 'Reserve')
  })
})

describe('OpenContainers — renaming a bottle', () => {
  it('renames a bottle from the pencil beside its name', async () => {
    let body
    server.use(
      http.patch(`${BASE}/stock/7/containers/11/`, async ({ request }) => {
        body = await request.json()
        return HttpResponse.json(baseStock({ open_containers: [bottle(11, { label: 'Bag' })] }))
      }),
    )
    const { user } = renderList()
    await user.click(screen.getByRole('button', { name: 'Rename Home' }))
    const dialog = screen.getByRole('dialog', { name: 'Rename the bottle' })
    const input = within(dialog).getByRole('textbox', { name: /Name/ })
    expect(input).toHaveValue('Home')
    await user.clear(input)
    await user.type(input, '  Bag  ')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(await screen.findByText('Bag')).toBeInTheDocument()
    expect(body).toEqual({ label: 'Bag' })
  })

  it('an empty name falls back to the opening day', async () => {
    server.use(
      http.patch(`${BASE}/stock/7/containers/11/`, () =>
        HttpResponse.json(baseStock({ open_containers: [bottle(11, { label: '' })] })),
      ),
    )
    const { user } = renderList()
    await user.click(screen.getByRole('button', { name: 'Rename Home' }))
    await user.clear(screen.getByRole('textbox', { name: /Name/ }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('button', { name: /^Rename Opened / })).toBeInTheDocument()
  })

  it('the name is limited to 40 characters', async () => {
    const { user } = renderList()
    await user.click(screen.getByRole('button', { name: 'Rename Home' }))
    expect(screen.getByRole('textbox', { name: /Name/ })).toHaveAttribute('maxLength', '40')
  })

  it('a bottle still being opened cannot be renamed yet', () => {
    renderList(baseStock({ open_containers: [bottle('pending-1', { pending: true, label: 'Bag' })] }))
    expect(screen.getByRole('button', { name: 'Rename Bag' })).toBeDisabled()
  })

  it('cancel keeps the name', async () => {
    const { user } = renderList()
    await user.click(screen.getByRole('button', { name: 'Rename Home' }))
    await user.type(screen.getByRole('textbox', { name: /Name/ }), 'x')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByText('Home')).toBeInTheDocument()
  })

  it('the close button leaves the name unchanged', async () => {
    let patched = false
    server.use(
      http.patch(`${BASE}/stock/7/containers/11/`, () => {
        patched = true
        return HttpResponse.json(baseStock())
      }),
    )
    const { user } = renderList()
    await user.click(screen.getByRole('button', { name: 'Rename Home' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByText('Home')).toBeInTheDocument()
    expect(patched).toBe(false)
  })

  it('with the server unreachable it says renaming needs it and opens nothing', async () => {
    setReachable(false)
    const { user } = renderList()
    const pencil = screen.getByRole('button', { name: 'Rename Home' })
    expect(pencil).toHaveAttribute('aria-disabled', 'true')
    await user.click(pencil)
    expect(await screen.findByTestId('toast-error')).toHaveTextContent('Action not available offline')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('a rename the server cannot take says so and keeps the old name', async () => {
    server.use(mockNetworkError('patch', '/stock/7/containers/11/'))
    const { user } = renderList()
    await user.click(screen.getByRole('button', { name: 'Rename Home' }))
    const input = screen.getByRole('textbox', { name: /Name/ })
    await user.clear(input)
    await user.type(input, 'Bag')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByTestId('toast-error')).toHaveTextContent('Action not available offline')
    expect(screen.getByText('Home')).toBeInTheDocument()
  })
})
