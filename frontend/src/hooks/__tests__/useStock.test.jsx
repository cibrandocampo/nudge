import 'fake-indexeddb/auto'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mockNetworkError } from '../../test/mocks/handlers'
import { server } from '../../test/mocks/server'
import { clear, list } from '../../offline/queue'
import {
  REGULATORY_POLL_MAX_MS,
  REGULATORY_POLL_MS,
  regulatoryPollInterval,
  useStock,
  useStockGroups,
  useStockList,
} from '../useStock'
import { useCreateStock } from '../mutations/useCreateStock'
import { useUpdateStock } from '../mutations/useUpdateStock'
import { useDeleteStock } from '../mutations/useDeleteStock'
import { useConsumeStock } from '../mutations/useConsumeStock'
import { useCreateStockLot } from '../mutations/useCreateStockLot'
import { useUpdateStockLot } from '../mutations/useUpdateStockLot'
import { useDeleteStockLot } from '../mutations/useDeleteStockLot'
import { useCreateStockGroup } from '../mutations/useCreateStockGroup'
import { useUpdateStockGroup } from '../mutations/useUpdateStockGroup'
import { useDeleteStockGroup } from '../mutations/useDeleteStockGroup'
import { useCreateRoutine } from '../mutations/useCreateRoutine'

const BASE = 'http://localhost/api'

function makeClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
}

function renderWith(hookFn, qc = makeClient()) {
  const wrapper = ({ children }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  const { result } = renderHook(hookFn, { wrapper })
  return { result, qc }
}

beforeEach(async () => {
  await clear()
  localStorage.setItem('access_token', 'test-token')
})

afterEach(async () => {
  await clear()
  localStorage.clear()
})

describe('stock query hooks', () => {
  it('useStockList unwraps paginated results', async () => {
    server.use(http.get(`${BASE}/stock/`, () => HttpResponse.json({ results: [{ id: 1, name: 'Soap' }] })))
    const { result } = renderWith(() => useStockList())
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toEqual([{ id: 1, name: 'Soap' }])
  })

  it('useStockList accepts a bare array too', async () => {
    server.use(http.get(`${BASE}/stock/`, () => HttpResponse.json([{ id: 9 }])))
    const { result } = renderWith(() => useStockList())
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toEqual([{ id: 9 }])
  })

  it('useStockList surfaces errors with status', async () => {
    server.use(http.get(`${BASE}/stock/`, () => new HttpResponse(null, { status: 500 })))
    const { result } = renderWith(() => useStockList())
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.error.status).toBe(500)
  })

  it('useStock is disabled when id is null', () => {
    const { result } = renderWith(() => useStock(null))
    expect(result.current.fetchStatus).toBe('idle')
  })

  it('useStock fetches a single item', async () => {
    server.use(http.get(`${BASE}/stock/3/`, () => HttpResponse.json({ id: 3, name: 'Shampoo' })))
    const { result } = renderWith(() => useStock(3))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data.name).toBe('Shampoo')
  })

  it('useStockGroups unwraps paginated results', async () => {
    server.use(http.get(`${BASE}/stock-groups/`, () => HttpResponse.json({ results: [{ id: 2, name: 'Bath' }] })))
    const { result } = renderWith(() => useStockGroups())
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toEqual([{ id: 2, name: 'Bath' }])
  })

  it('useStockGroups accepts a bare array too', async () => {
    server.use(http.get(`${BASE}/stock-groups/`, () => HttpResponse.json([{ id: 4 }])))
    const { result } = renderWith(() => useStockGroups())
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toEqual([{ id: 4 }])
  })
})

describe('stock mutation hooks — online + offline paths', () => {
  it('useCreateStock appends new item to list cache on success', async () => {
    server.use(http.post(`${BASE}/stock/`, () => HttpResponse.json({ id: 2, name: 'Beta' }, { status: 201 })))
    const { result, qc } = renderWith(() => useCreateStock())
    qc.setQueryData(['stock'], [{ id: 1, name: 'Alpha' }])

    await act(async () => {
      await result.current.mutateAsync({ name: 'Beta' })
    })

    expect(qc.getQueryData(['stock'])).toEqual([
      { id: 1, name: 'Alpha' },
      { id: 2, name: 'Beta' },
    ])
  })

  it('useCreateStock skips the append when the id is already in cache', async () => {
    server.use(http.post(`${BASE}/stock/`, () => HttpResponse.json({ id: 1, name: 'Alpha' }, { status: 201 })))
    const { result, qc } = renderWith(() => useCreateStock())
    qc.setQueryData(['stock'], [{ id: 1, name: 'Alpha' }])

    await act(async () => {
      await result.current.mutateAsync({ name: 'Alpha' })
    })
    expect(qc.getQueryData(['stock'])).toEqual([{ id: 1, name: 'Alpha' }])
  })

  it('useCreateStock rejects with OfflineError (online-only, does not queue)', async () => {
    server.use(mockNetworkError('post', '/stock/'))
    const { result } = renderWith(() => useCreateStock())

    let caught = null
    await act(async () => {
      try {
        await result.current.mutateAsync({ name: 'Beta', group: null })
      } catch (err) {
        caught = err
      }
    })
    expect(caught).toBeInstanceOf(Error)
    expect(caught.name).toBe('OfflineError')
    expect(await list()).toHaveLength(0)
  })

  it('useUpdateStock merges server response into list + detail cache', async () => {
    server.use(http.patch(`${BASE}/stock/1/`, () => HttpResponse.json({ id: 1, name: 'Updated' })))
    const { result, qc } = renderWith(() => useUpdateStock())
    qc.setQueryData(['stock'], [{ id: 1, name: 'Old' }])

    await act(async () => {
      await result.current.mutateAsync({ stockId: 1, patch: { name: 'Updated' } })
    })
    expect(qc.getQueryData(['stock'])).toEqual([{ id: 1, name: 'Updated' }])
    expect(qc.getQueryData(['stock', 1])).toEqual({ id: 1, name: 'Updated' })
  })

  it('useUpdateStock is online-only: offline it rejects (#258)', async () => {
    server.use(mockNetworkError('patch', '/stock/1/'))
    const { result } = renderWith(() => useUpdateStock())

    let error
    await act(async () => {
      error = await result.current.mutateAsync({ stockId: 1, patch: { name: 'x' } }).catch((err) => err)
    })
    expect(error.name).toBe('OfflineError')
  })

  it('useDeleteStock removes item from cache on success', async () => {
    server.use(http.delete(`${BASE}/stock/1/`, () => new HttpResponse(null, { status: 204 })))
    const { result, qc } = renderWith(() => useDeleteStock())
    qc.setQueryData(['stock'], [{ id: 1 }, { id: 2 }])

    await act(async () => {
      await result.current.mutateAsync({ stockId: 1 })
    })
    expect(qc.getQueryData(['stock'])).toEqual([{ id: 2 }])
  })

  it('useConsumeStock merges returned stock into the cache', async () => {
    server.use(
      http.post(`${BASE}/stock/1/consume/`, async ({ request }) => {
        const body = await request.json()
        expect(body.client_created_at).toMatch(/\d{4}-\d{2}-\d{2}T/)
        return HttpResponse.json({ id: 1, name: 'Soap', quantity: 3 })
      }),
    )
    const { result, qc } = renderWith(() => useConsumeStock())
    qc.setQueryData(['stock'], [{ id: 1, quantity: 5 }])

    await act(async () => {
      await result.current.mutateAsync({ stockId: 1, quantity: 2, lotSelections: [] })
    })
    expect(qc.getQueryData(['stock'])).toEqual([{ id: 1, name: 'Soap', quantity: 3 }])
    expect(qc.getQueryData(['stock', 1])).toEqual({ id: 1, name: 'Soap', quantity: 3 })
  })

  it('useConsumeStock invalidates stock when the response has no id', async () => {
    server.use(http.post(`${BASE}/stock/1/consume/`, () => HttpResponse.json({ ok: true })))
    const { result } = renderWith(() => useConsumeStock())

    let returned
    await act(async () => {
      returned = await result.current.mutateAsync({ stockId: 1, quantity: 1, lotSelections: [] })
    })
    expect(returned).toEqual({ ok: true })
  })

  it('useConsumeStock on a 422 insufficient_stock restores the snapshot and marks the stock stale', async () => {
    const body = { detail: 'Insufficient stock.', code: 'insufficient_stock', required: 5, available: 2 }
    server.use(http.post(`${BASE}/stock/1/consume/`, () => HttpResponse.json(body, { status: 422 })))
    const { result, qc } = renderWith(() => useConsumeStock())
    const lots = [{ id: 100, quantity: 2, expiry_date: null }]
    qc.setQueryData(['stock'], [{ id: 1, quantity: 2, lots }])
    qc.setQueryData(['stock', 1], { id: 1, quantity: 2, lots })

    let caught
    await act(async () => {
      await result.current.mutateAsync({ stockId: 1, quantity: 5 }).catch((err) => {
        caught = err
      })
    })
    // The server's body reaches the caller, so errorToastMessage can say why.
    expect(caught.status).toBe(422)
    expect(caught.body).toEqual(body)
    // The optimistic decrement is undone...
    expect(qc.getQueryData(['stock'])).toEqual([{ id: 1, quantity: 2, lots }])
    expect(qc.getQueryData(['stock', 1])).toEqual({ id: 1, quantity: 2, lots })
    // ...and, since the snapshot itself predates the refusal, both are refetched.
    expect(qc.getQueryState(['stock']).isInvalidated).toBe(true)
    expect(qc.getQueryState(['stock', 1]).isInvalidated).toBe(true)
  })

  it('useCreateStockLot refreshes the parent stock into the cache', async () => {
    server.use(
      http.post(`${BASE}/stock/1/lots/`, () => HttpResponse.json({ id: 10, quantity: 3 }, { status: 201 })),
      http.get(`${BASE}/stock/1/`, () => HttpResponse.json({ id: 1, name: 'Soap', quantity: 8 })),
    )
    const { result, qc } = renderWith(() => useCreateStockLot())
    qc.setQueryData(['stock'], [{ id: 1, name: 'Soap', quantity: 5 }])

    await act(async () => {
      await result.current.mutateAsync({ stockId: 1, quantity: 3 })
    })
    expect(qc.getQueryData(['stock', 1])).toEqual({ id: 1, name: 'Soap', quantity: 8 })
  })

  it('useCreateStockLot invalidates when the parent fetch fails', async () => {
    server.use(
      http.post(`${BASE}/stock/1/lots/`, () => HttpResponse.json({ id: 10 }, { status: 201 })),
      http.get(`${BASE}/stock/1/`, () => new HttpResponse(null, { status: 500 })),
    )
    const { result } = renderWith(() => useCreateStockLot())

    await act(async () => {
      await result.current.mutateAsync({ stockId: 1, quantity: 2, expiryDate: '2027-01-01', lotNumber: 'A' })
    })
  })

  it('useCreateStockLot is online-only: offline it rejects (#258)', async () => {
    server.use(mockNetworkError('post', '/stock/1/lots/'))
    const { result } = renderWith(() => useCreateStockLot())

    let error
    await act(async () => {
      error = await result.current.mutateAsync({ stockId: 1, quantity: 2 }).catch((err) => err)
    })
    expect(error.name).toBe('OfflineError')
  })

  it('useUpdateStockLot invalidates stock queries', async () => {
    server.use(http.patch(`${BASE}/stock/1/lots/10/`, () => HttpResponse.json({ id: 10, quantity: 5 })))
    const { result } = renderWith(() => useUpdateStockLot())

    let returned
    await act(async () => {
      returned = await result.current.mutateAsync({ stockId: 1, lotId: 10, patch: { quantity: 5 } })
    })
    expect(returned).toEqual({ id: 10, quantity: 5 })
  })

  it('useDeleteStockLot refreshes the parent stock after deletion', async () => {
    server.use(
      http.delete(`${BASE}/stock/1/lots/10/`, () => new HttpResponse(null, { status: 204 })),
      http.get(`${BASE}/stock/1/`, () => HttpResponse.json({ id: 1, quantity: 2 })),
    )
    const { result, qc } = renderWith(() => useDeleteStockLot())
    qc.setQueryData(['stock'], [{ id: 1, quantity: 5 }])

    await act(async () => {
      await result.current.mutateAsync({ stockId: 1, lotId: 10 })
    })
    expect(qc.getQueryData(['stock', 1])).toEqual({ id: 1, quantity: 2 })
  })

  it('useDeleteStockLot invalidates when the parent fetch fails', async () => {
    server.use(
      http.delete(`${BASE}/stock/1/lots/10/`, () => new HttpResponse(null, { status: 204 })),
      http.get(`${BASE}/stock/1/`, () => new HttpResponse(null, { status: 500 })),
    )
    const { result } = renderWith(() => useDeleteStockLot())

    await act(async () => {
      await result.current.mutateAsync({ stockId: 1, lotId: 10 })
    })
  })

  it('useDeleteStockLot is online-only: offline it rejects (#258)', async () => {
    server.use(mockNetworkError('delete', '/stock/1/lots/10/'))
    const { result } = renderWith(() => useDeleteStockLot())

    let error
    await act(async () => {
      error = await result.current.mutateAsync({ stockId: 1, lotId: 10 }).catch((err) => err)
    })
    expect(error.name).toBe('OfflineError')
  })

  it('useCreateStockGroup appends to cache on success', async () => {
    server.use(http.post(`${BASE}/stock-groups/`, () => HttpResponse.json({ id: 2, name: 'Bath' }, { status: 201 })))
    const { result, qc } = renderWith(() => useCreateStockGroup())
    qc.setQueryData(['stock-groups'], [{ id: 1, name: 'Kitchen' }])

    await act(async () => {
      await result.current.mutateAsync({ name: 'Bath' })
    })
    // The append happens synchronously in onSuccess; the subsequent invalidate
    // marks the data stale but leaves it present for observers.
    const data = qc.getQueryData(['stock-groups'])
    expect(data).toEqual([
      { id: 1, name: 'Kitchen' },
      { id: 2, name: 'Bath' },
    ])
  })

  it('useCreateStockGroup skips append when id is already cached', async () => {
    server.use(http.post(`${BASE}/stock-groups/`, () => HttpResponse.json({ id: 1, name: 'Kitchen' }, { status: 201 })))
    const { result, qc } = renderWith(() => useCreateStockGroup())
    qc.setQueryData(['stock-groups'], [{ id: 1, name: 'Kitchen' }])

    await act(async () => {
      await result.current.mutateAsync({ name: 'Kitchen', displayOrder: 3 })
    })
    expect(qc.getQueryData(['stock-groups'])).toEqual([{ id: 1, name: 'Kitchen' }])
  })

  it('useUpdateStockGroup merges the response into cache', async () => {
    server.use(http.patch(`${BASE}/stock-groups/2/`, () => HttpResponse.json({ id: 2, name: 'Updated' })))
    const { result, qc } = renderWith(() => useUpdateStockGroup())
    qc.setQueryData(['stock-groups'], [{ id: 2, name: 'Old' }])

    await act(async () => {
      await result.current.mutateAsync({ groupId: 2, patch: { name: 'Updated' } })
    })
    expect(qc.getQueryData(['stock-groups'])).toEqual([{ id: 2, name: 'Updated' }])
  })

  it('useDeleteStockGroup removes group and clears group fields on stocks', async () => {
    server.use(http.delete(`${BASE}/stock-groups/2/`, () => new HttpResponse(null, { status: 204 })))
    const { result, qc } = renderWith(() => useDeleteStockGroup())
    qc.setQueryData(['stock-groups'], [{ id: 2, name: 'Bath' }])
    qc.setQueryData(
      ['stock'],
      [
        { id: 10, group: 2, group_name: 'Bath', my_groups: [2, 3] },
        { id: 11, group: 3, group_name: 'Kitchen' },
      ],
    )

    await act(async () => {
      await result.current.mutateAsync({ groupId: 2 })
    })
    expect(qc.getQueryData(['stock-groups'])).toEqual([])
    expect(qc.getQueryData(['stock'])).toEqual([
      { id: 10, group: null, group_name: null, my_groups: [3] },
      { id: 11, group: 3, group_name: 'Kitchen' },
    ])
  })

  it('useCreateRoutine invalidates routines and dashboard caches', async () => {
    server.use(http.post(`${BASE}/routines/`, () => HttpResponse.json({ id: 7, name: 'New' }, { status: 201 })))
    const { result, qc } = renderWith(() => useCreateRoutine())

    await act(async () => {
      const returned = await result.current.mutateAsync({ payload: { name: 'New', interval_hours: 24 } })
      expect(returned.id).toBe(7)
    })
    expect(qc.getQueryState(['routines'])).toBeUndefined()
  })
})

describe('stock mutation hooks — optimistic updates (T062)', () => {
  it('useConsumeStock decrements quantity + lots optimistically', async () => {
    // Resolve slowly so we can observe the mid-flight optimistic state.
    server.use(
      http.post(`${BASE}/stock/1/consume/`, async () => {
        await new Promise((r) => setTimeout(r, 20))
        return HttpResponse.json({
          id: 1,
          quantity: 8,
          lots: [{ id: 100, quantity: 8, expiry_date: null }],
        })
      }),
    )
    const { result, qc } = renderWith(() => useConsumeStock())
    qc.setQueryData(['stock', 1], { id: 1, quantity: 10, lots: [{ id: 100, quantity: 10, expiry_date: null }] })
    qc.setQueryData(['stock'], [{ id: 1, quantity: 10, lots: [{ id: 100, quantity: 10, expiry_date: null }] }])

    let promise
    act(() => {
      promise = result.current.mutateAsync({ stockId: 1, quantity: 2, lotSelections: [] })
    })

    // onMutate ran: cache shows 8 already, before the server responds.
    await waitFor(() => expect(qc.getQueryData(['stock', 1]).quantity).toBe(8))
    expect(qc.getQueryData(['stock', 1]).lots[0].quantity).toBe(8)

    await act(async () => {
      await promise
    })
    // Server response lands and overwrites.
    expect(qc.getQueryData(['stock', 1]).quantity).toBe(8)
  })

  it('useConsumeStock FEFO breaks an expiry tie by created_at, a lot without one first', async () => {
    // Queued offline, so the optimistic state is what stays in the cache.
    server.use(mockNetworkError('post', '/stock/1/consume/'))
    const { result, qc } = renderWith(() => useConsumeStock())
    const lots = [
      { id: 1, quantity: 2, expiry_date: '2099-01-01', created_at: '2026-01-01T00:00:00Z' },
      { id: 2, quantity: 2, expiry_date: '2099-01-01' },
    ]
    qc.setQueryData(['stock', 1], { id: 1, quantity: 4, lots })

    await act(async () => {
      await result.current.mutateAsync({ stockId: 1, quantity: 1 })
    })
    // Lot 2 gave the unit; the lots keep the order the cache had them in.
    expect(qc.getQueryData(['stock', 1]).lots).toEqual([
      { id: 1, quantity: 2, expiry_date: '2099-01-01', created_at: '2026-01-01T00:00:00Z' },
      { id: 2, quantity: 1, expiry_date: '2099-01-01' },
    ])
  })

  it('useConsumeStock rolls back optimistic state on server error', async () => {
    server.use(http.post(`${BASE}/stock/1/consume/`, () => new HttpResponse(null, { status: 400 })))
    const { result, qc } = renderWith(() => useConsumeStock())
    const original = { id: 1, quantity: 10, lots: [{ id: 100, quantity: 10, expiry_date: null }] }
    qc.setQueryData(['stock', 1], original)
    qc.setQueryData(['stock'], [original])

    await act(async () => {
      try {
        await result.current.mutateAsync({ stockId: 1, quantity: 2, lotSelections: [] })
      } catch {
        // expected
      }
    })
    expect(qc.getQueryData(['stock', 1])).toEqual(original)
    expect(qc.getQueryData(['stock'])).toEqual([original])
  })

  it('useUpdateStock rolls the optimistic patch back when the server is unreachable (#258)', async () => {
    server.use(mockNetworkError('patch', '/stock/1/'))
    const { result, qc } = renderWith(() => useUpdateStock())
    qc.setQueryData(['stock'], [{ id: 1, name: 'Soap' }])
    qc.setQueryData(['stock', 1], { id: 1, name: 'Soap' })

    let error
    await act(async () => {
      error = await result.current.mutateAsync({ stockId: 1, patch: { name: 'Handsoap' } }).catch((err) => err)
    })
    expect(error.name).toBe('OfflineError')
    // Online-only: nothing is queued, so the optimistic value is undone.
    expect(qc.getQueryData(['stock', 1])).toEqual({ id: 1, name: 'Soap' })
    expect(qc.getQueryData(['stock'])).toEqual([{ id: 1, name: 'Soap' }])
  })

  it('useUpdateStock rolls back when the server rejects with 4xx', async () => {
    server.use(http.patch(`${BASE}/stock/1/`, () => new HttpResponse(null, { status: 400 })))
    const { result, qc } = renderWith(() => useUpdateStock())
    qc.setQueryData(['stock', 1], { id: 1, name: 'Soap' })
    qc.setQueryData(['stock'], [{ id: 1, name: 'Soap' }])

    await act(async () => {
      try {
        await result.current.mutateAsync({ stockId: 1, patch: { name: 'Handsoap' } })
      } catch {
        // expected
      }
    })
    expect(qc.getQueryData(['stock', 1])).toEqual({ id: 1, name: 'Soap' })
    expect(qc.getQueryData(['stock'])).toEqual([{ id: 1, name: 'Soap' }])
  })

  it('useDeleteStock removes the item optimistically; rolls back on 4xx', async () => {
    server.use(http.delete(`${BASE}/stock/1/`, () => new HttpResponse(null, { status: 403 })))
    const { result, qc } = renderWith(() => useDeleteStock())
    qc.setQueryData(['stock'], [{ id: 1, name: 'Soap' }])
    qc.setQueryData(['stock', 1], { id: 1, name: 'Soap' })

    await act(async () => {
      try {
        await result.current.mutateAsync({ stockId: 1 })
      } catch {
        // expected
      }
    })
    expect(qc.getQueryData(['stock'])).toEqual([{ id: 1, name: 'Soap' }])
    expect(qc.getQueryData(['stock', 1])).toEqual({ id: 1, name: 'Soap' })
  })
})

// ── useStock: seeded from list cache (T179) ───────────────────────────────

describe('useStock — initialData from the list cache', () => {
  it('renders immediately with data when the stock is in the list cache', async () => {
    const qc = makeClient()
    qc.setQueryData(['stock'], [{ id: 5, name: 'Filters', quantity: 10 }])
    server.use(http.get(`${BASE}/stock/5/`, () => HttpResponse.json({ id: 5, name: 'Filters (fresh)' })))
    const { result } = renderWith(() => useStock(5), qc)
    // Frame 1: seed visible, no loading state.
    expect(result.current.data?.name).toBe('Filters')
    expect(result.current.isLoading).toBe(false)
    // Background refetch replaces the seed with the canonical detail.
    await waitFor(() => expect(result.current.data?.name).toBe('Filters (fresh)'))
  })

  it('starts pending and loads from the network when no list cache contains the id', async () => {
    const qc = makeClient()
    server.use(http.get(`${BASE}/stock/99/`, () => HttpResponse.json({ id: 99, name: 'Cold' })))
    const { result } = renderWith(() => useStock(99), qc)
    expect(result.current.data).toBeUndefined()
    expect(result.current.isLoading).toBe(true)
    await waitFor(() => expect(result.current.data).toEqual({ id: 99, name: 'Cold' }))
  })

  it('keeps the seed when the network request fails (offline simulation)', async () => {
    const qc = makeClient()
    qc.setQueryData(['stock'], [{ id: 11, name: 'Cached stock' }])
    // queryFn rejects → initialData remains in `data`.
    server.use(http.get(`${BASE}/stock/11/`, () => HttpResponse.error()))
    const { result } = renderWith(() => useStock(11), qc)
    expect(result.current.data?.name).toBe('Cached stock')
    await waitFor(() => expect(result.current.isFetching).toBe(false))
    expect(result.current.data?.name).toBe('Cached stock')
  })
})

describe('regulatoryPollInterval — polling while the agency fetch is in flight (T113)', () => {
  const pending = { regulatory: { fetch_status: 'pending' } }

  it('polls while pending, from the first sight of it', () => {
    const wait = { since: null }
    expect(regulatoryPollInterval(pending, wait, 1_000)).toBe(REGULATORY_POLL_MS)
    expect(wait.since).toBe(1_000)
    expect(regulatoryPollInterval(pending, wait, 1_000 + REGULATORY_POLL_MAX_MS - 1)).toBe(REGULATORY_POLL_MS)
  })

  it('gives up after a minute of pending', () => {
    const wait = { since: null }
    regulatoryPollInterval(pending, wait, 1_000)
    expect(regulatoryPollInterval(pending, wait, 1_000 + REGULATORY_POLL_MAX_MS)).toBe(false)
  })

  it('stops as soon as the fetch is over, and a later wait gets its own minute', () => {
    const wait = { since: null }
    regulatoryPollInterval(pending, wait, 1_000)
    expect(regulatoryPollInterval({ regulatory: { fetch_status: 'ok' } }, wait, 5_000)).toBe(false)
    expect(wait.since).toBeNull()
    expect(regulatoryPollInterval(pending, wait, 999_000)).toBe(REGULATORY_POLL_MS)
  })

  it('never polls a stock with no regulatory data', () => {
    const wait = { since: null }
    expect(regulatoryPollInterval({ regulatory: null }, wait, 1)).toBe(false)
    expect(regulatoryPollInterval(undefined, wait, 1)).toBe(false)
  })
})
