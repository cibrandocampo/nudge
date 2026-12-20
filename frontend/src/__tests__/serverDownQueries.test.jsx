import 'fake-indexeddb/auto'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, render, renderHook, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { mockNetworkError } from '../test/mocks/handlers'
import { server } from '../test/mocks/server'
import { __resetForTests as resetReachability, setReachable } from '../offline/reachability'
import { NudgeQueryClient } from '../query/queryClient'
import { useDashboard } from '../hooks/useDashboard'
import { useEntries } from '../hooks/useEntries'
import { useRoutines } from '../hooks/useRoutines'
import { useStockList } from '../hooks/useStock'
import { useConsumeStock } from '../hooks/mutations/useConsumeStock'
import { useLogRoutine } from '../hooks/mutations/useLogRoutine'

// #244: the network is up and the server is not. A queued action's invalidation, or a page opened
// again, used to refetch; the service worker answered with its cached copy (X-From-Cache: offline)
// and that older copy replaced the optimistic state. While offline/reachability.js says the server
// is unreachable, TanStack Query is offline: those refetches wait for the server.
const BASE = 'http://localhost/api'
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)))

function makeClient() {
  // The app's client (query/queryClient.js): its network mode depends on what a query holds.
  return new NudgeQueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
}

function setup(hookFn, qc = makeClient()) {
  const wrapper = ({ children }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  return { qc, result: renderHook(hookFn, { wrapper }).result }
}

// The first GET is live; with the server down the service worker answers the next ones from its
// cache. `live()` brings the server back with a new body.
function liveThenCached(path, body) {
  let gets = 0
  let liveBody = null
  server.use(
    http.get(`${BASE}${path}`, () => {
      gets += 1
      if (liveBody) return HttpResponse.json(liveBody)
      return HttpResponse.json(body, gets === 1 ? {} : { headers: { 'X-From-Cache': 'offline' } })
    }),
  )
  return {
    gets: () => gets,
    live: (next) => {
      liveBody = next
    },
  }
}

afterEach(() => resetReachability())

describe('the server unreachable: a queued change is not undone by a cached copy', () => {
  it('a queued log keeps the routine out of Today, and the server state arrives on reconnect', async () => {
    const stale = {
      due: [{ id: 5, name: 'Pills', interval_hours: 24, next_due_at: '2026-01-01T00:00:00.000Z', is_due: true }],
      upcoming: [],
    }
    const dashboard = liveThenCached('/dashboard/', stale)
    server.use(mockNetworkError('post', '/routines/5/log/'))
    const { qc, result } = setup(() => ({ dashboard: useDashboard(), log: useLogRoutine() }))
    await waitFor(() => expect(result.current.dashboard.data).toEqual(stale))

    await act(async () => {
      await result.current.log.mutateAsync({ routineId: 5, routineName: 'Pills' })
    })
    await settle()

    expect(dashboard.gets()).toBe(1)
    expect(qc.getQueryData(['dashboard']).due).toEqual([])
    expect(qc.getQueryData(['dashboard']).upcoming.map((r) => r.id)).toEqual([5])

    const synced = { due: [], upcoming: [{ ...stale.due[0], next_due_at: '2026-01-02T00:00:00.000Z', is_due: false }] }
    dashboard.live(synced)
    act(() => setReachable(true))
    await waitFor(() => expect(qc.getQueryData(['dashboard'])).toEqual(synced))
  })

  it('a paginated list: a queued consumption stays', async () => {
    const stock = liveThenCached('/stock/', {
      results: [{ id: 3, name: 'Filters', quantity: 5, lots: [{ id: 30, quantity: 5, expiry_date: null }] }],
    })
    server.use(mockNetworkError('post', '/stock/3/consume/'))
    const { qc, result } = setup(() => ({ list: useStockList(), consume: useConsumeStock() }))
    await waitFor(() => expect(result.current.list.data?.[0]?.quantity).toBe(5))

    await act(async () => {
      await result.current.consume.mutateAsync({ stockId: 3, quantity: 1, stockName: 'Filters' })
    })
    await settle()

    expect(stock.gets()).toBe(1)
    expect(qc.getQueryData(['stock'])[0].quantity).toBe(4)
  })

  it('a paginated list: a queued log stays', async () => {
    const before = '2026-01-01T00:00:00.000Z'
    const routines = liveThenCached('/routines/', {
      results: [{ id: 5, name: 'Pills', interval_hours: 24, next_due_at: before, is_due: true }],
    })
    server.use(
      http.get(`${BASE}/dashboard/`, () => HttpResponse.json({ due: [], upcoming: [] })),
      mockNetworkError('post', '/routines/5/log/'),
    )
    const { qc, result } = setup(() => ({ list: useRoutines(), log: useLogRoutine() }))
    await waitFor(() => expect(result.current.list.data).toHaveLength(1))

    await act(async () => {
      await result.current.log.mutateAsync({ routineId: 5, routineName: 'Pills' })
    })
    await settle()

    expect(routines.gets()).toBe(1)
    expect(qc.getQueryData(['routines'])[0].next_due_at).not.toBe(before)
  })
  it('an infinite query: an edited page stays', async () => {
    const entries = liveThenCached('/entries/', { results: [{ id: 1, notes: 'old' }], next: null })
    const { qc, result } = setup(() => useEntries())
    await waitFor(() => expect(result.current.data?.pages[0].items).toHaveLength(1))

    // A queued note edit patches the pages, the server is found unreachable, then the entries are
    // invalidated.
    act(() => {
      qc.setQueryData(['entries', {}], (data) => ({
        ...data,
        pages: data.pages.map((p) => ({ ...p, items: p.items.map((e) => ({ ...e, notes: 'new' })) })),
      }))
      setReachable(false)
    })
    await act(() => qc.invalidateQueries({ queryKey: ['entries'] }))
    await settle()

    expect(entries.gets()).toBe(1)
    expect(qc.getQueryData(['entries', {}]).pages[0].items[0].notes).toBe('new')
  })

  it('a page opened again does not refetch until the server answers', async () => {
    const stock = liveThenCached('/stock/', { results: [{ id: 3, name: 'Old' }] })
    const qc = makeClient()
    function Inventory() {
      useStockList()
      return null
    }
    const page = render(
      <QueryClientProvider client={qc}>
        <Inventory />
      </QueryClientProvider>,
    )
    await waitFor(() => expect(qc.getQueryData(['stock'])).toHaveLength(1))
    await settle()
    page.unmount()

    act(() => setReachable(false))
    // A change made offline, then the user opens the inventory again (the data is stale: staleTime 0).
    act(() => qc.setQueryData(['stock'], [{ id: 3, name: 'New' }]))
    const again = render(
      <QueryClientProvider client={qc}>
        <Inventory />
      </QueryClientProvider>,
    )
    await settle()

    expect(stock.gets()).toBe(1)
    expect(qc.getQueryData(['stock'])[0].name).toBe('New')
    again.unmount()
  })

  it('a screen never loaded still shows the service worker copy', async () => {
    act(() => setReachable(false))
    server.use(
      http.get(`${BASE}/stock/`, () =>
        HttpResponse.json({ results: [{ id: 3, name: 'Copy' }] }, { headers: { 'X-From-Cache': 'offline' } }),
      ),
    )
    const { result } = setup(() => useStockList())

    await waitFor(() => expect(result.current.data?.[0]?.name).toBe('Copy'))
  })

  it('with the server reachable a response still replaces the data', async () => {
    server.use(http.get(`${BASE}/stock/`, () => HttpResponse.json({ results: [{ id: 3, name: 'Old' }] })))
    const { qc, result } = setup(() => useStockList())
    await waitFor(() => expect(result.current.data?.[0]?.name).toBe('Old'))
    server.use(http.get(`${BASE}/stock/`, () => HttpResponse.json({ results: [{ id: 3, name: 'Renamed' }] })))

    await act(() => qc.invalidateQueries({ queryKey: ['stock'] }))

    expect(qc.getQueryData(['stock'])[0].name).toBe('Renamed')
  })
})
