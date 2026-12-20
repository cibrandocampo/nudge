import 'fake-indexeddb/auto'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { server } from '../../../test/mocks/server'
import { mockNetworkError } from '../../../test/mocks/handlers'
import { clear, list } from '../../../offline/queue'
import { applyRollback } from '../../../offline/rollbacks'
import { localIsoDate } from '../../../utils/time'
import { useOpenContainer } from '../useOpenContainer'
import { useSetContainerLevel } from '../useSetContainerLevel'
import { useEmptyContainer } from '../useEmptyContainer'
import { useReopenContainer } from '../useReopenContainer'
import { useAnswerContainerOffer } from '../useAnswerContainerOffer'
import { useRenameContainer } from '../useRenameContainer'
import { remainingQuarters } from '../_containerCache'

const BASE = 'http://localhost/api'

const bottle = (id, level, extra = {}) => ({
  id,
  label: '',
  level,
  opened_on: '2026-12-01',
  discard_by: null,
  updated_at: '2026-12-01T10:00:00Z',
  ...extra,
})

const stock = (extra = {}) => ({
  id: 7,
  name: 'Eye drops',
  kind: 'container',
  quantity: 2,
  quantity_available: 2,
  open_containers: [bottle(11, 3)],
  remaining_quarters: 11,
  ...extra,
})

function setup(hook) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  qc.setQueryData(['stock'], [stock(), { id: 8, name: 'Other' }])
  qc.setQueryData(['stock', 7], stock())
  const wrapper = ({ children }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  const { result } = renderHook(hook, { wrapper })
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

describe('remainingQuarters', () => {
  it('counts sealed bottles as four quarters and Reserve as half', () => {
    expect(remainingQuarters({ quantity_available: 1, open_containers: [bottle(1, 0), bottle(2, 2)] })).toBe(6.5)
  })

  it('falls back to quantity and to no open bottles', () => {
    expect(remainingQuarters({ quantity: 2 })).toBe(8)
    expect(remainingQuarters({})).toBe(0)
  })
})

describe('patchStock', () => {
  it('leaves a stock without remaining_quarters without one, and other caches as they are', async () => {
    const { patchStock } = await import('../_containerCache')
    const qc = new QueryClient()
    qc.setQueryData(['stock'], { not: 'a list' })
    qc.setQueryData(['stock', 7], { id: 7, open_containers: [] })
    patchStock(qc, 7, (s) => ({ ...s, touched: true }))
    expect(qc.getQueryData(['stock'])).toEqual({ not: 'a list' })
    expect(qc.getQueryData(['stock', 7])).toEqual({ id: 7, open_containers: [], touched: true })
    patchStock(qc, 9, (s) => ({ ...s, touched: true }))
    expect(qc.getQueryData(['stock', 9])).toBeUndefined()
  })
})

describe('useOpenContainer', () => {
  it('posts the label and the lot choice, then stores the answer', async () => {
    let body
    const answer = stock({ quantity_available: 1, open_containers: [bottle(11, 3), bottle(12, 4)] })
    server.use(
      http.post(`${BASE}/stock/7/containers/`, async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ ...answer, consumption_id: 99, container_id: 12 }, { status: 201 })
      }),
    )
    const { result, qc } = setup(() => useOpenContainer())
    let returned
    await act(async () => {
      returned = await result.current.mutateAsync({
        stockId: 7,
        stockName: 'Eye drops',
        label: 'Bag',
        lotSelections: [{ lot_id: 3, quantity: 1 }],
      })
    })
    expect(body).toMatchObject({ label: 'Bag', lot_selections: [{ lot_id: 3, quantity: 1 }] })
    expect(body.client_created_at).toEqual(expect.any(String))
    expect(returned.consumption_id).toBe(99)
    expect(qc.getQueryData(['stock', 7]).open_containers).toHaveLength(2)
    expect(qc.getQueryData(['stock'])[0].quantity_available).toBe(1)
  })

  it('queued offline, shows a pending Full bottle dated today and one sealed less', async () => {
    server.use(mockNetworkError('post', '/stock/7/containers/'))
    const { result, qc } = setup(() => useOpenContainer())
    let returned
    await act(async () => {
      returned = await result.current.mutateAsync({ stockId: 7, stockName: 'Eye drops' })
    })
    expect(returned).toEqual({ __queued: true })
    const cached = qc.getQueryData(['stock', 7])
    expect(cached.quantity_available).toBe(1)
    expect(cached.open_containers[1]).toMatchObject({ level: 4, pending: true, opened_on: localIsoDate() })
    expect(cached.remaining_quarters).toBe(4 + 3 + 4)
    const [entry] = await list()
    expect(entry.labelKey).toBe('offline.label.openContainer')
    expect(entry.rollbackType).toBe('openContainer')
  })

  it('copes with a cached stock missing its counts, and labels an unnamed stock "?"', async () => {
    server.use(mockNetworkError('post', '/stock/7/containers/'))
    const { result, qc } = setup(() => useOpenContainer())
    qc.setQueryData(['stock', 7], { id: 7, remaining_quarters: 0 })
    await act(async () => {
      await result.current.mutateAsync({ stockId: 7 })
    })
    const cached = qc.getQueryData(['stock', 7])
    expect(cached.quantity).toBe(0)
    expect(cached.quantity_available).toBeUndefined()
    expect(cached.open_containers).toHaveLength(1)
    expect((await list())[0].labelArgs).toEqual({ name: '?' })
  })

  it('puts the stock back when the server refuses', async () => {
    server.use(
      http.post(`${BASE}/stock/7/containers/`, () =>
        HttpResponse.json({ code: 'insufficient_stock', required: 1, available: 0 }, { status: 422 }),
      ),
    )
    const { result, qc } = setup(() => useOpenContainer())
    await act(async () => {
      await result.current.mutateAsync({ stockId: 7 }).catch(() => {})
    })
    expect(qc.getQueryData(['stock', 7]).open_containers).toHaveLength(1)
  })
})

describe('useSetContainerLevel', () => {
  it('patches the level with the time it was taken, and no precondition', async () => {
    let request
    server.use(
      http.patch(`${BASE}/stock/7/containers/11/`, async ({ request: req }) => {
        request = { body: await req.json(), since: req.headers.get('If-Unmodified-Since') }
        return HttpResponse.json(stock({ open_containers: [bottle(11, 1)], remaining_quarters: 9 }))
      }),
    )
    const { result, qc } = setup(() => useSetContainerLevel())
    const before = Date.now()
    await act(async () => {
      await result.current.mutateAsync({ stockId: 7, containerId: 11, level: 1 })
    })
    expect(Object.keys(request.body).sort()).toEqual(['client_created_at', 'level'])
    expect(request.body.level).toBe(1)
    expect(Date.parse(request.body.client_created_at)).toBeGreaterThanOrEqual(before)
    expect(request.since).toBeNull()
    expect(qc.getQueryData(['stock', 7]).open_containers[0].level).toBe(1)
  })

  it('queued offline, moves the gauge and labels the entry with the level', async () => {
    server.use(mockNetworkError('patch', '/stock/7/containers/11/'))
    const { result, qc } = setup(() => useSetContainerLevel())
    await act(async () => {
      await result.current.mutateAsync({
        stockId: 7,
        stockName: 'Eye drops',
        levelName: '¼',
        containerId: 11,
        level: 1,
      })
    })
    const cached = qc.getQueryData(['stock', 7])
    expect(cached.open_containers[0]).toMatchObject({ level: 1 })
    expect(cached.remaining_quarters).toBe(9)
    expect(qc.getQueryData(['stock'])[1]).toEqual({ id: 8, name: 'Other' })
    const [entry] = await list()
    expect(entry.labelArgs).toEqual({ name: 'Eye drops', level: '¼' })
  })

  it('puts the level back and reloads when a later reading was taken (level_outdated)', async () => {
    server.use(
      http.patch(`${BASE}/stock/7/containers/11/`, () =>
        HttpResponse.json({ code: 'level_outdated' }, { status: 409 }),
      ),
    )
    const { result, qc } = setup(() => useSetContainerLevel())
    let error
    await act(async () => {
      await result.current.mutateAsync({ stockId: 7, containerId: 11, level: 1 }).catch((err) => {
        error = err
      })
    })
    expect(error.body).toEqual({ code: 'level_outdated' })
    expect(qc.getQueryData(['stock', 7]).open_containers[0].level).toBe(3)
    expect(qc.getQueryState(['stock', 7]).isInvalidated).toBe(true)
  })

  it('labels an unnamed stock and level "?", and copes with a stock without bottles', async () => {
    server.use(mockNetworkError('patch', '/stock/7/containers/11/'))
    const { result, qc } = setup(() => useSetContainerLevel())
    qc.setQueryData(['stock', 7], { id: 7 })
    await act(async () => {
      await result.current.mutateAsync({ stockId: 7, containerId: 11, label: 'Bag' })
    })
    expect(qc.getQueryData(['stock', 7]).open_containers).toEqual([])
    expect((await list())[0].labelArgs).toEqual({ name: '?', level: '?' })
  })

  it('leaves other bottles alone', async () => {
    server.use(mockNetworkError('patch', '/stock/7/containers/11/'))
    const { result, qc } = setup(() => useSetContainerLevel())
    qc.setQueryData(['stock', 7], stock({ open_containers: [bottle(11, 3), bottle(12, 2)] }))
    await act(async () => {
      await result.current.mutateAsync({ stockId: 7, containerId: 11, level: 0 })
    })
    expect(qc.getQueryData(['stock', 7]).open_containers.map((c) => c.level)).toEqual([0, 2])
  })
})

describe('useEmptyContainer', () => {
  it('removes the bottle at once and stores the answer', async () => {
    server.use(
      http.post(`${BASE}/stock/7/containers/11/empty/`, () =>
        HttpResponse.json(stock({ open_containers: [], remaining_quarters: 8 })),
      ),
    )
    const { result, qc } = setup(() => useEmptyContainer())
    await act(async () => {
      await result.current.mutateAsync({ stockId: 7, containerId: 11 })
    })
    expect(qc.getQueryData(['stock', 7]).open_containers).toEqual([])
    expect(qc.getQueryData(['stock', 7]).remaining_quarters).toBe(8)
  })

  it('queued offline, the bottle is gone from both caches', async () => {
    server.use(mockNetworkError('post', '/stock/7/containers/11/empty/'))
    const { result, qc } = setup(() => useEmptyContainer())
    await act(async () => {
      await result.current.mutateAsync({ stockId: 7, stockName: 'Eye drops', containerId: 11 })
    })
    expect(qc.getQueryData(['stock'])[0].open_containers).toEqual([])
    expect((await list())[0].labelKey).toBe('offline.label.emptyContainer')
  })
})

describe('useEmptyContainer refused', () => {
  it('puts the bottle back when the server refuses', async () => {
    server.use(http.post(`${BASE}/stock/7/containers/11/empty/`, () => HttpResponse.json({}, { status: 404 })))
    const { result, qc } = setup(() => useEmptyContainer())
    await act(async () => {
      await result.current.mutateAsync({ stockId: 7, containerId: 11 }).catch(() => {})
    })
    expect(qc.getQueryData(['stock', 7]).open_containers).toHaveLength(1)
    expect(qc.getQueryState(['stock', 7]).isInvalidated).toBe(true)
  })

  it('labels an unnamed stock "?"', async () => {
    server.use(mockNetworkError('post', '/stock/7/containers/11/empty/'))
    const { result, qc } = setup(() => useEmptyContainer())
    qc.setQueryData(['stock', 7], { id: 7 })
    await act(async () => {
      await result.current.mutateAsync({ stockId: 7, containerId: 11 })
    })
    expect(qc.getQueryData(['stock', 7]).open_containers).toEqual([])
    expect((await list())[0].labelArgs).toEqual({ name: '?' })
  })
})

describe('useReopenContainer', () => {
  const emptied = stock({ open_containers: [bottle(12, 2, { opened_on: '2026-12-05' })] })

  it('puts the bottle back at once, in the server order, and stores the answer', async () => {
    let posted = false
    server.use(
      http.post(`${BASE}/stock/7/containers/11/reopen/`, () => {
        posted = true
        return HttpResponse.json(stock({ open_containers: [bottle(11, 3), bottle(12, 2)], remaining_quarters: 13 }))
      }),
    )
    const { result, qc } = setup(() => useReopenContainer())
    qc.setQueryData(['stock', 7], emptied)
    let pending
    act(() => {
      pending = result.current.mutateAsync({ stockId: 7, containerId: 11, bottle: bottle(11, 3) })
    })
    await waitFor(() => expect(qc.getQueryData(['stock', 7]).open_containers.map((c) => c.id)).toEqual([11, 12]))
    await act(() => pending)
    expect(posted).toBe(true)
    expect(qc.getQueryData(['stock', 7]).remaining_quarters).toBe(13)
  })

  it('queued offline, the bottle is back and the entry says what it will do', async () => {
    server.use(mockNetworkError('post', '/stock/7/containers/11/reopen/'))
    const { result, qc } = setup(() => useReopenContainer())
    qc.setQueryData(['stock'], [emptied])
    await act(async () => {
      await result.current.mutateAsync({ stockId: 7, stockName: 'Eye drops', containerId: 11, bottle: bottle(11, 3) })
    })
    expect(qc.getQueryData(['stock'])[0].open_containers.map((c) => c.id)).toEqual([11, 12])
    const [entry] = await list()
    expect(entry.labelKey).toBe('offline.label.reopenContainer')
    expect(entry.labelArgs).toEqual({ name: 'Eye drops' })
    expect(entry.method).toBe('POST')
  })

  it('among bottles opened the same day, the first opened comes first', async () => {
    server.use(mockNetworkError('post', '/stock/7/containers/11/reopen/'))
    const { result, qc } = setup(() => useReopenContainer())
    const sameDay = { opened_on: '2026-12-01' }
    qc.setQueryData(['stock', 7], stock({ open_containers: [bottle(10, 1, sameDay), bottle(12, 2, sameDay)] }))
    await act(async () => {
      await result.current.mutateAsync({ stockId: 7, containerId: 11, bottle: bottle(11, 3, sameDay) })
    })
    expect(qc.getQueryData(['stock', 7]).open_containers.map((c) => c.id)).toEqual([10, 11, 12])
  })

  it('a cached stock that lists no bottles gets this one', async () => {
    server.use(mockNetworkError('post', '/stock/7/containers/11/reopen/'))
    const { result, qc } = setup(() => useReopenContainer())
    qc.setQueryData(['stock', 7], { id: 7 })
    await act(async () => {
      await result.current.mutateAsync({ stockId: 7, containerId: 11, bottle: bottle(11, 3) })
    })
    expect(qc.getQueryData(['stock', 7]).open_containers).toEqual([bottle(11, 3)])
  })

  it('a refused reopen takes the bottle out again and refetches', async () => {
    server.use(http.post(`${BASE}/stock/7/containers/11/reopen/`, () => HttpResponse.json({}, { status: 404 })))
    const { result, qc } = setup(() => useReopenContainer())
    qc.setQueryData(['stock', 7], emptied)
    await act(async () => {
      await result.current.mutateAsync({ stockId: 7, containerId: 11, bottle: bottle(11, 3) }).catch(() => {})
    })
    expect(qc.getQueryData(['stock', 7]).open_containers.map((c) => c.id)).toEqual([12])
    expect(qc.getQueryState(['stock', 7]).isInvalidated).toBe(true)
  })
})

describe('container rollbacks', () => {
  it('refetch the stock when a queued entry is discarded', () => {
    const qc = new QueryClient()
    qc.setQueryData(['stock', 7], stock())
    for (const type of ['openContainer', 'setContainerLevel', 'emptyContainer', 'reopenContainer']) {
      expect(applyRollback(qc, type, { stockId: 7 })).toBe(true)
    }
    expect(qc.getQueryState(['stock', 7]).isInvalidated).toBe(true)
  })
})

describe('useAnswerContainerOffer', () => {
  it('accepts with an edited period', async () => {
    let body
    server.use(
      http.post(`${BASE}/stock/7/container-offer/`, async ({ request }) => {
        body = await request.json()
        return HttpResponse.json(stock({ use_within_days: 21 }))
      }),
    )
    const { result, qc } = setup(() => useAnswerContainerOffer())
    await act(async () => {
      await result.current.mutateAsync({ stockId: 7, accept: true, kind: 'container', useWithinDays: 21 })
    })
    expect(body).toEqual({ accept: true, kind: 'container', use_within_days: 21 })
    expect(qc.getQueryData(['stock', 7]).use_within_days).toBe(21)
  })

  it('accepts "no limit" without a number', async () => {
    let body
    server.use(
      http.post(`${BASE}/stock/7/container-offer/`, async ({ request }) => {
        body = await request.json()
        return HttpResponse.json(stock())
      }),
    )
    const { result } = setup(() => useAnswerContainerOffer())
    await act(async () => {
      await result.current.mutateAsync({ stockId: 7, accept: true, noLimit: true, useWithinDays: 28 })
    })
    expect(body).toEqual({ accept: true, no_limit: true })
  })

  it('declines with nothing else', async () => {
    let body
    server.use(
      http.post(`${BASE}/stock/7/container-offer/`, async ({ request }) => {
        body = await request.json()
        return HttpResponse.json(stock())
      }),
    )
    const { result } = setup(() => useAnswerContainerOffer())
    await act(async () => {
      await result.current.mutateAsync({ stockId: 7, accept: false, kind: 'container' })
    })
    expect(body).toEqual({ accept: false })
  })

  it('surfaces a refusal with its status and body', async () => {
    server.use(
      http.post(`${BASE}/stock/7/container-offer/`, () => HttpResponse.json({ detail: 'no' }, { status: 403 })),
    )
    const { result } = setup(() => useAnswerContainerOffer())
    let error
    await act(async () => {
      await result.current.mutateAsync({ stockId: 7, accept: true }).catch((err) => {
        error = err
      })
    })
    expect(error.status).toBe(403)
    expect(error.body).toEqual({ detail: 'no' })
  })

  it('keeps a body that is not JSON as null', async () => {
    server.use(http.post(`${BASE}/stock/7/container-offer/`, () => new HttpResponse('oops', { status: 500 })))
    const { result } = setup(() => useAnswerContainerOffer())
    let error
    await act(async () => {
      await result.current.mutateAsync({ stockId: 7, accept: false }).catch((err) => {
        error = err
      })
    })
    expect(error.body).toBeNull()
  })
})

describe('useRenameContainer', () => {
  it('patches only the label and stores the answer', async () => {
    let request
    server.use(
      http.patch(`${BASE}/stock/7/containers/11/`, async ({ request: req }) => {
        request = await req.json()
        return HttpResponse.json(stock({ open_containers: [bottle(11, 3, { label: 'Bag' })] }))
      }),
    )
    const { result, qc } = setup(() => useRenameContainer())
    await act(async () => {
      await result.current.mutateAsync({ stockId: 7, containerId: 11, label: 'Bag' })
    })
    expect(request).toEqual({ label: 'Bag' })
    expect(qc.getQueryData(['stock', 7]).open_containers[0].label).toBe('Bag')
  })

  it('is online-only: offline it rejects, queues nothing and puts the name back', async () => {
    server.use(mockNetworkError('patch', '/stock/7/containers/11/'))
    const { result, qc } = setup(() => useRenameContainer())
    let error
    await act(async () => {
      await result.current.mutateAsync({ stockId: 7, containerId: 11, label: 'Bag' }).catch((err) => {
        error = err
      })
    })
    expect(error.name).toBe('OfflineError')
    expect(await list()).toHaveLength(0)
    expect(qc.getQueryData(['stock', 7]).open_containers[0].label).toBe('')
  })

  it('shows the new name at once, before the server answers, and leaves other bottles alone', async () => {
    let answer
    server.use(
      http.patch(`${BASE}/stock/7/containers/11/`, async () => {
        await new Promise((resolve) => {
          answer = resolve
        })
        return HttpResponse.json(stock({ open_containers: [bottle(11, 3, { label: 'Bag' }), bottle(12, 2)] }))
      }),
    )
    const { result, qc } = setup(() => useRenameContainer())
    qc.setQueryData(['stock', 7], stock({ open_containers: [bottle(11, 3), bottle(12, 2, { label: 'Home' })] }))
    let done
    act(() => {
      done = result.current.mutateAsync({ stockId: 7, containerId: 11, label: 'Bag' })
    })
    await waitFor(() => expect(answer).toBeDefined())
    expect(qc.getQueryData(['stock', 7]).open_containers.map((c) => c.label)).toEqual(['Bag', 'Home'])
    await act(async () => {
      answer()
      await done
    })
  })

  it('a stock with no open bottles in the cache stays without them', async () => {
    server.use(mockNetworkError('patch', '/stock/7/containers/11/'))
    const { result, qc } = setup(() => useRenameContainer())
    qc.setQueryData(['stock', 7], stock({ open_containers: undefined }))
    let seen
    const unsubscribe = qc.getQueryCache().subscribe(() => {
      seen ??= qc.getQueryData(['stock', 7]).open_containers
    })
    await act(async () => {
      await result.current.mutateAsync({ stockId: 7, containerId: 11, label: 'Bag' }).catch(() => {})
    })
    unsubscribe()
    expect(seen).toEqual([])
  })
})
