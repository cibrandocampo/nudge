import 'fake-indexeddb/auto'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ENDED_USER_KEY, setAccessToken } from '../../api/client'
import { mockNetworkError } from '../../test/mocks/handlers'
import { server } from '../../test/mocks/server'
import { clear, enqueue, list, remove } from '../queue'
import {
  MAX_RETRIES,
  RETRY_DELAYS_MS,
  __resetSyncWorkerForTests,
  forceSync,
  initSyncWorker,
  processQueue,
  registerBackgroundSync,
  subscribeSyncEvents,
} from '../sync'

const BASE = 'http://localhost/api'

function fakeQueryClient() {
  return {
    invalidateQueries: vi.fn(async () => {}),
  }
}

async function waitForEmptyQueue({ timeout = 2000, interval = 10 } = {}) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if ((await list()).length === 0) return
    await new Promise((r) => setTimeout(r, interval))
  }
  expect(await list()).toHaveLength(0)
}

function pendingEntry(overrides = {}) {
  return {
    id: 'k-1',
    method: 'POST',
    endpoint: '/routines/1/log/',
    body: { notes: 'hi' },
    resourceKey: 'routine:1',
    createdAt: '2026-04-17T08:00:00.000Z',
    status: 'pending',
    ...overrides,
  }
}

beforeEach(async () => {
  __resetSyncWorkerForTests()
  await clear()
  localStorage.setItem('access_token', 'test-token')
})

afterEach(async () => {
  __resetSyncWorkerForTests()
  await clear()
  localStorage.clear()
})

describe('offline sync worker', () => {
  it('drains a pending entry, removes it, and invalidates queries', async () => {
    const qc = fakeQueryClient()
    initSyncWorker(qc)

    let keyReceived = null
    server.use(
      http.post(`${BASE}/routines/1/log/`, ({ request }) => {
        keyReceived = request.headers.get('Idempotency-Key')
        return HttpResponse.json({ id: 10 }, { status: 201 })
      }),
    )

    await enqueue(pendingEntry())
    await processQueue()

    expect(await list()).toHaveLength(0)
    expect(keyReceived).toBe('k-1')
    expect(qc.invalidateQueries).toHaveBeenCalled()
  })

  it('processes entries in FIFO order', async () => {
    const qc = fakeQueryClient()
    initSyncWorker(qc)

    const order = []
    server.use(
      http.post(`${BASE}/routines/1/log/`, async ({ request }) => {
        order.push(request.headers.get('Idempotency-Key'))
        return HttpResponse.json({}, { status: 201 })
      }),
    )

    await enqueue(pendingEntry({ id: 'b', createdAt: '2026-04-17T08:00:02.000Z' }))
    await enqueue(pendingEntry({ id: 'a', createdAt: '2026-04-17T08:00:00.000Z' }))
    await enqueue(pendingEntry({ id: 'c', createdAt: '2026-04-17T08:00:01.000Z' }))
    await processQueue()

    expect(order).toEqual(['a', 'c', 'b'])
    expect(await list()).toHaveLength(0)
  })

  it('replays an entry with its idempotency key and no precondition', async () => {
    const qc = fakeQueryClient()
    initSyncWorker(qc)
    let headers
    server.use(
      http.post(`${BASE}/routines/1/log/`, ({ request }) => {
        headers = request.headers
        return HttpResponse.json({ id: 1 }, { status: 201 })
      }),
    )

    await enqueue(pendingEntry())
    await processQueue()

    expect(headers.get('Idempotency-Key')).toBe('k-1')
    expect(headers.get('If-Unmodified-Since')).toBeNull()
    expect(await list()).toHaveLength(0)
  })

  it('leaves entry pending and halts when network is offline', async () => {
    const qc = fakeQueryClient()
    initSyncWorker(qc)

    server.use(mockNetworkError('post', '/routines/1/log/'))

    await enqueue(pendingEntry())
    await processQueue()

    const [entry] = await list()
    expect(entry.status).toBe('pending')
    expect(qc.invalidateQueries).not.toHaveBeenCalled()
  })

  it('marks entry as error and moves on for non-412 4xx responses', async () => {
    const qc = fakeQueryClient()
    initSyncWorker(qc)

    server.use(
      http.post(`${BASE}/routines/1/log/`, () => new HttpResponse(null, { status: 400 })),
      http.post(`${BASE}/routines/2/log/`, () => HttpResponse.json({}, { status: 201 })),
    )

    await enqueue(pendingEntry({ id: 'bad' }))
    await enqueue(
      pendingEntry({
        id: 'ok',
        endpoint: '/routines/2/log/',
        createdAt: '2026-04-17T08:00:10.000Z',
      }),
    )
    await processQueue()

    const all = await list()
    const bad = all.find((e) => e.id === 'bad')
    expect(bad).toBeDefined()
    expect(bad.status).toBe('error')
    expect(bad.errorMessage).toBe('HTTP 400')
    // The successful second entry got removed
    expect(all.find((e) => e.id === 'ok')).toBeUndefined()
  })

  it('a level reading refused as outdated ends in error with its code, not retried', async () => {
    const qc = fakeQueryClient()
    initSyncWorker(qc)
    let calls = 0
    server.use(
      http.patch(`${BASE}/stock/7/containers/11/`, () => {
        calls += 1
        return HttpResponse.json({ code: 'level_outdated' }, { status: 409 })
      }),
    )

    await enqueue(
      pendingEntry({
        method: 'PATCH',
        endpoint: '/stock/7/containers/11/',
        resourceKey: 'stock:7',
        body: { level: 1 },
      }),
    )
    await processQueue()

    const [entry] = await list()
    expect(entry.status).toBe('error')
    expect(entry.errorMessage).toBe('level_outdated')
    expect(calls).toBe(1)
  })

  it('keeps the code and body of a 422 insufficient_stock and does not retry it', async () => {
    const qc = fakeQueryClient()
    initSyncWorker(qc)
    const body = { detail: 'Insufficient stock.', code: 'insufficient_stock', required: 3, available: 1 }
    let calls = 0
    server.use(
      http.post(`${BASE}/stock/7/consume/`, () => {
        calls += 1
        return HttpResponse.json(body, { status: 422 })
      }),
    )

    await enqueue(pendingEntry({ endpoint: '/stock/7/consume/', resourceKey: 'stock:7', body: { quantity: 3 } }))
    await processQueue()

    const [entry] = await list()
    expect(entry.status).toBe('error')
    expect(entry.errorMessage).toBe('insufficient_stock')
    expect(entry.errorArgs).toEqual(body)
    // A definitive refusal: no backoff scheduled, one request only.
    expect(entry.retryCount ?? 0).toBe(0)
    expect(entry.nextAttemptAt ?? null).toBeNull()
    expect(calls).toBe(1)
    expect(qc.invalidateQueries).not.toHaveBeenCalled()
  })

  it('keeps the code and body of a 422 lot_expired on a routine log replay', async () => {
    initSyncWorker(fakeQueryClient())
    const body = { detail: 'Lot expired.', code: 'lot_expired', lot_ids: [3] }
    let calls = 0
    server.use(
      http.post(`${BASE}/routines/1/log/`, () => {
        calls += 1
        return HttpResponse.json(body, { status: 422 })
      }),
    )

    await enqueue(pendingEntry())
    await processQueue()

    const [entry] = await list()
    expect(entry.status).toBe('error')
    expect(entry.errorMessage).toBe('lot_expired')
    expect(entry.errorArgs).toEqual(body)
    expect(calls).toBe(1)
  })

  it('falls back to the status when the refusal body has no code', async () => {
    initSyncWorker(fakeQueryClient())
    server.use(
      http.post(`${BASE}/routines/1/log/`, () =>
        HttpResponse.json({ lot_selections: ['Duplicate lot_id in selection.'] }, { status: 400 }),
      ),
    )

    await enqueue(pendingEntry())
    await processQueue()

    const [entry] = await list()
    expect(entry.status).toBe('error')
    expect(entry.errorMessage).toBe('HTTP 400')
    expect(entry.errorArgs).toBeUndefined()
  })

  it('re-running processQueue concurrently does not fire duplicate network calls', async () => {
    const qc = fakeQueryClient()
    initSyncWorker(qc)

    let hits = 0
    server.use(
      http.post(`${BASE}/routines/1/log/`, async () => {
        hits++
        await new Promise((r) => setTimeout(r, 5))
        return HttpResponse.json({}, { status: 201 })
      }),
    )

    await enqueue(pendingEntry())
    await Promise.all([processQueue(), processQueue()])

    // At most two hits (once for the drain, once for the rerun that the
    // second call schedules after the first finishes). We care that it is
    // bounded — not 2×N calls per entry.
    expect(hits).toBeLessThanOrEqual(2)
    expect(await list()).toHaveLength(0)
  })

  it('forceSync is an alias for processQueue', async () => {
    const qc = fakeQueryClient()
    initSyncWorker(qc)

    server.use(http.post(`${BASE}/routines/1/log/`, () => HttpResponse.json({}, { status: 201 })))
    await enqueue(pendingEntry())
    await forceSync()

    expect(await list()).toHaveLength(0)
  })

  it("'online' window event triggers a drain", async () => {
    const qc = fakeQueryClient()
    // initSyncWorker intentionally does NOT auto-drain (see sync.js) — the
    // online event is the sole driver of the drain we're asserting on.
    await enqueue(pendingEntry())

    server.use(http.post(`${BASE}/routines/1/log/`, () => HttpResponse.json({}, { status: 201 })))
    initSyncWorker(qc)
    await enqueue(pendingEntry({ id: 'k-2', createdAt: '2026-04-17T08:01:00.000Z' }))
    window.dispatchEvent(new Event('online'))

    // Poll the queue instead of a fixed sleep — draining both entries
    // involves a few awaited round-trips and 20 ms was flaky on GH Actions.
    await waitForEmptyQueue()
  })

  it('processes without a query client (invalidation step is a no-op)', async () => {
    initSyncWorker(null)
    server.use(http.post(`${BASE}/routines/1/log/`, () => HttpResponse.json({}, { status: 201 })))
    await enqueue(pendingEntry())
    await processQueue()
    expect(await list()).toHaveLength(0)
  })

  it('does not register Background Sync when the queue becomes empty', async () => {
    const registerSpy = vi.fn().mockResolvedValue(undefined)
    const swStub = {
      ready: Promise.resolve({ sync: { register: registerSpy } }),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }
    const originalSw = navigator.serviceWorker
    const originalSync = window.SyncManager
    navigator.serviceWorker = swStub
    window.SyncManager = function SyncManager() {}

    try {
      initSyncWorker(fakeQueryClient())
      // An enqueue then a remove — the remove event should NOT re-register.
      await enqueue(pendingEntry())
      // Wait for the 0 → 1 transition to have registered, rather than sleeping
      // on it. `handleQueueChange` is async: if it is still in flight when the
      // spy is cleared, its call lands afterwards and reads as the *removal*
      // re-registering. Five milliseconds was enough on a laptop and not on a
      // loaded CI runner, which is how this passed locally and failed there.
      await vi.waitFor(() => expect(registerSpy).toHaveBeenCalledTimes(1))
      registerSpy.mockClear()

      await remove('k-1')
      // Settle on the observable end state instead of a fixed delay.
      await vi.waitFor(async () => expect(await list()).toHaveLength(0))
      expect(registerSpy).not.toHaveBeenCalled()
    } finally {
      navigator.serviceWorker = originalSw
      if (originalSync === undefined) delete window.SyncManager
      else window.SyncManager = originalSync
    }
  })

  describe('Background Sync with the server down', () => {
    let registerSpy
    let originalSw
    let originalSync
    const settle = () => new Promise((r) => setTimeout(r, 30))

    beforeEach(() => {
      registerSpy = vi.fn().mockResolvedValue(undefined)
      originalSw = navigator.serviceWorker
      originalSync = window.SyncManager
      navigator.serviceWorker = {
        ready: Promise.resolve({ sync: { register: registerSpy } }),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }
      window.SyncManager = function SyncManager() {}
      server.use(http.post(`${BASE}/routines/1/log/`, () => HttpResponse.error()))
    })

    afterEach(() => {
      navigator.serviceWorker = originalSw
      if (originalSync === undefined) delete window.SyncManager
      else window.SyncManager = originalSync
    })

    it('a failed attempt does not ask for another sync', async () => {
      initSyncWorker(fakeQueryClient())
      await enqueue(pendingEntry())
      await vi.waitFor(() => expect(registerSpy).toHaveBeenCalledTimes(1))

      for (let attempt = 0; attempt < 3; attempt += 1) {
        await processQueue()
        await settle()
      }

      expect((await list())[0].status).toBe('pending')
      expect(registerSpy).toHaveBeenCalledTimes(1)
    })

    it('asks again for new work once the queue has emptied', async () => {
      initSyncWorker(fakeQueryClient())
      await enqueue(pendingEntry())
      await vi.waitFor(() => expect(registerSpy).toHaveBeenCalledTimes(1))
      await remove('k-1')
      await settle()

      await enqueue(pendingEntry({ id: 'k-2' }))
      await vi.waitFor(() => expect(registerSpy).toHaveBeenCalledTimes(2))
    })
  })

  it('__resetSyncWorkerForTests is safe to call before initSyncWorker', () => {
    expect(() => __resetSyncWorkerForTests()).not.toThrow()
  })

  it('initSyncWorker is idempotent (second call is a no-op)', () => {
    const qc = fakeQueryClient()
    initSyncWorker(qc)
    expect(() => initSyncWorker(qc)).not.toThrow()
  })

  it('processes a queued GET request via api.get', async () => {
    initSyncWorker(fakeQueryClient())
    server.use(http.get(`${BASE}/routines/1/`, () => HttpResponse.json({ id: 1 })))
    await enqueue(
      pendingEntry({
        method: 'GET',
        endpoint: '/routines/1/',
        body: null,
      }),
    )
    await processQueue()
    expect(await list()).toHaveLength(0)
  })

  it('handles thrown non-Error values (no .message) gracefully', async () => {
    initSyncWorker(fakeQueryClient())
    const spy = vi.spyOn(api, 'post').mockImplementationOnce(() => {
      // Throw a bare string — no .message property to read
      throw 'string-error'
    })
    try {
      await enqueue(pendingEntry())
      await processQueue()
      const [entry] = await list()
      expect(entry.status).toBe('error')
      expect(entry.errorMessage).toBe('string-error')
    } finally {
      spy.mockRestore()
    }
  })

  it('marks entry as error when the api client throws an unexpected error', async () => {
    const qc = fakeQueryClient()
    initSyncWorker(qc)

    const spy = vi.spyOn(api, 'post').mockRejectedValueOnce(new Error('boom'))
    try {
      await enqueue(pendingEntry())
      await processQueue()
      const [entry] = await list()
      expect(entry.status).toBe('error')
      expect(entry.errorMessage).toBe('boom')
    } finally {
      spy.mockRestore()
    }
  })

  // ── Background Sync ──────────────────────────────────────────────────────
  describe('registerBackgroundSync', () => {
    it('returns false when navigator.serviceWorker is absent', async () => {
      const original = navigator.serviceWorker
      navigator.serviceWorker = undefined
      try {
        expect(await registerBackgroundSync()).toBe(false)
      } finally {
        navigator.serviceWorker = original
      }
    })

    it('returns false when SyncManager is not available', async () => {
      const hadSync = 'SyncManager' in window
      const saved = hadSync ? window.SyncManager : undefined
      if (hadSync) delete window.SyncManager
      try {
        expect(await registerBackgroundSync()).toBe(false)
      } finally {
        if (hadSync) window.SyncManager = saved
      }
    })

    it('registers the tag when the SyncManager and SW are present', async () => {
      const registerSpy = vi.fn().mockResolvedValue(undefined)
      const swStub = {
        ready: Promise.resolve({ sync: { register: registerSpy } }),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }
      const originalSw = navigator.serviceWorker
      const originalSync = window.SyncManager
      navigator.serviceWorker = swStub
      window.SyncManager = function SyncManager() {}

      try {
        expect(await registerBackgroundSync()).toBe(true)
        expect(registerSpy).toHaveBeenCalledWith('nudge-offline-queue')
      } finally {
        navigator.serviceWorker = originalSw
        if (originalSync === undefined) delete window.SyncManager
        else window.SyncManager = originalSync
      }
    })

    it('returns false if register throws (no uncaught rejection)', async () => {
      const swStub = {
        ready: Promise.resolve({ sync: { register: vi.fn().mockRejectedValue(new Error('nope')) } }),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }
      const originalSw = navigator.serviceWorker
      const originalSync = window.SyncManager
      navigator.serviceWorker = swStub
      window.SyncManager = function SyncManager() {}

      try {
        expect(await registerBackgroundSync()).toBe(false)
      } finally {
        navigator.serviceWorker = originalSw
        if (originalSync === undefined) delete window.SyncManager
        else window.SyncManager = originalSync
      }
    })

    it('initSyncWorker triggers Background Sync registration on enqueue', async () => {
      const registerSpy = vi.fn().mockResolvedValue(undefined)
      const swStub = {
        ready: Promise.resolve({ sync: { register: registerSpy } }),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }
      const originalSw = navigator.serviceWorker
      const originalSync = window.SyncManager
      navigator.serviceWorker = swStub
      window.SyncManager = function SyncManager() {}

      try {
        initSyncWorker(fakeQueryClient())
        await enqueue(pendingEntry())
        // Queue subscribers are called synchronously; the async registration
        // races after. Give it a tick to settle.
        await new Promise((r) => setTimeout(r, 10))
        expect(registerSpy).toHaveBeenCalledWith('nudge-offline-queue')
      } finally {
        navigator.serviceWorker = originalSw
        if (originalSync === undefined) delete window.SyncManager
        else window.SyncManager = originalSync
      }
    })
  })

  it('registers a service-worker message listener when available', async () => {
    // Stub navigator.serviceWorker.addEventListener so the SW wiring branch
    // runs; capture handlers so we can fire PROCESS_QUEUE synthetically.
    const listeners = {}
    const swStub = {
      addEventListener: (type, fn) => {
        listeners[type] = fn
      },
      removeEventListener: (type, fn) => {
        if (listeners[type] === fn) delete listeners[type]
      },
    }
    const original = navigator.serviceWorker
    // setup.js defined serviceWorker with `writable: true`, so direct
    // assignment swaps it cleanly without redefining the descriptor.
    navigator.serviceWorker = swStub

    try {
      initSyncWorker(fakeQueryClient())
      expect(typeof listeners.message).toBe('function')

      server.use(http.post(`${BASE}/routines/1/log/`, () => HttpResponse.json({}, { status: 201 })))
      await enqueue(pendingEntry())

      // Simulate the service worker posting PROCESS_QUEUE
      listeners.message({ data: { type: 'PROCESS_QUEUE' } })
      await new Promise((r) => setTimeout(r, 20))
      expect(await list()).toHaveLength(0)

      // Unrelated message is ignored
      listeners.message({ data: { type: 'OTHER' } })

      __resetSyncWorkerForTests()
      expect(listeners.message).toBeUndefined()
    } finally {
      navigator.serviceWorker = original
    }
  })

  // ── T064: backoff retries + bootstrap cleanup ─────────────────────────────

  // T082: the access token lives in memory only. After a reload the queue
  // replays with none (or an expired one) and must renew it through the cookie.
  describe('replay after a reload', () => {
    afterEach(() => setAccessToken(null))

    it('renews the access token through the refresh cookie and replays the write once', async () => {
      initSyncWorker(fakeQueryClient())
      setAccessToken('expired')
      const auths = []
      server.use(
        http.post(`${BASE}/routines/1/log/`, ({ request }) => {
          auths.push(request.headers.get('Authorization'))
          return auths.length === 1
            ? new HttpResponse(null, { status: 401 })
            : HttpResponse.json({ id: 10 }, { status: 201 })
        }),
      )
      await enqueue(pendingEntry())
      await processQueue()

      expect(auths).toEqual(['Bearer expired', 'Bearer new-access'])
      expect(await list()).toHaveLength(0)
    })

    it('keeps the write for a later retry when the token cannot be renewed right now', async () => {
      initSyncWorker(fakeQueryClient())
      server.use(
        http.post(`${BASE}/routines/1/log/`, () => new HttpResponse(null, { status: 401 })),
        http.post(`${BASE}/auth/refresh/`, () => new HttpResponse(null, { status: 429 })),
      )
      await enqueue(pendingEntry())
      await processQueue()

      const [entry] = await list()
      expect(entry.status).toBe('pending')
      expect(entry.retryCount).toBe(1)
    })
  })

  describe('retry backoff', () => {
    // After T154, the api client reclassifies 502/503/504 as OfflineError
    // before the sync worker sees a status — those entries take the
    // "offline" path (markPending without retryCount increment) and rely
    // on reachability recovery + health poll instead of HTTP-level
    // backoff. The retry-backoff path here is exercised by 408, 429 and
    // 500 (the 5xx that still bubbles up as a real HTTP response).
    it('counts a legacy entry without retryCount as its first attempt', async () => {
      initSyncWorker(fakeQueryClient())
      server.use(http.post(`${BASE}/routines/1/log/`, () => new HttpResponse(null, { status: 429 })))
      // `enqueue` defaults retryCount to 0; spreading undefined over it
      // reproduces an entry persisted before T064.
      await enqueue(pendingEntry({ retryCount: undefined }))
      await processQueue()
      const [entry] = await list()
      expect(entry.status).toBe('pending')
      expect(entry.retryCount).toBe(1)
    })

    it('reschedules with the first backoff delay on transient HTTP errors (retryCount 0 → 1)', async () => {
      initSyncWorker(fakeQueryClient())
      server.use(http.post(`${BASE}/routines/1/log/`, () => new HttpResponse(null, { status: 429 })))
      await enqueue(pendingEntry())
      await processQueue()

      const [entry] = await list()
      expect(entry.status).toBe('pending')
      expect(entry.retryCount).toBe(1)
      const scheduled = Date.parse(entry.nextAttemptAt)
      // Scheduled roughly `RETRY_DELAYS_MS[0]` in the future (±1s window).
      expect(scheduled - Date.now()).toBeGreaterThanOrEqual(RETRY_DELAYS_MS[0] - 1_000)
      expect(scheduled - Date.now()).toBeLessThanOrEqual(RETRY_DELAYS_MS[0] + 1_000)
    })

    it('retries 408, 429 and 500 with backoff but NOT 400/403/404/409', async () => {
      initSyncWorker(fakeQueryClient())
      const notRetryable = [400, 403, 404, 409]
      for (const status of notRetryable) {
        await clear()
        server.use(http.post(`${BASE}/routines/1/log/`, () => new HttpResponse(null, { status })))
        await enqueue(pendingEntry())
        await processQueue()
        const [entry] = await list()
        expect(entry.status).toBe('error')
        expect(entry.retryCount).toBe(0)
      }

      // Statuses that still surface as a real HTTP response take the
      // sync worker's RETRYABLE_STATUSES backoff path.
      const retryableViaBackoff = [408, 429, 500]
      for (const status of retryableViaBackoff) {
        await clear()
        server.use(http.post(`${BASE}/routines/1/log/`, () => new HttpResponse(null, { status })))
        await enqueue(pendingEntry())
        await processQueue()
        const [entry] = await list()
        expect(entry.status).toBe('pending')
        expect(entry.retryCount).toBe(1)
      }
    })

    // A replay whose first send the server is still running (the response was
    // lost): the idempotency middleware answers 409 + Retry-After. Waiting and
    // resending the SAME key gets the stored answer; the change runs once.
    describe('409 while the same key is still running', () => {
      const inFlight = () =>
        HttpResponse.json({ error: 'in_progress' }, { status: 409, headers: { 'Retry-After': '1' } })

      it('backs off and resends the same Idempotency-Key', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true })
        try {
          initSyncWorker(fakeQueryClient())
          const keys = []
          server.use(
            http.post(`${BASE}/routines/1/log/`, ({ request }) => {
              keys.push(request.headers.get('Idempotency-Key'))
              return keys.length === 1 ? inFlight() : HttpResponse.json({ id: 10 }, { status: 201 })
            }),
          )

          await enqueue(pendingEntry())
          await processQueue()
          const [waiting] = await list()
          expect(waiting.status).toBe('pending')
          expect(waiting.retryCount).toBe(1)

          await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0] + 100)
          expect(keys).toEqual(['k-1', 'k-1'])
          expect(await list()).toHaveLength(0)
        } finally {
          vi.useRealTimers()
        }
      })

      it('gives up like any transient error once the retries run out', async () => {
        initSyncWorker(fakeQueryClient())
        server.use(http.post(`${BASE}/routines/1/log/`, inFlight))
        await enqueue(pendingEntry({ retryCount: MAX_RETRIES, nextAttemptAt: null }))
        await processQueue()

        const [entry] = await list()
        expect(entry.status).toBe('error')
        expect(entry.errorMessage).toMatch(/HTTP 409 after \d+ retries/)
      })
    })

    it('502/503/504 take the offline path (status pending, retryCount unchanged)', async () => {
      // T154: gateway errors are reclassified as OfflineError by the api
      // client. The sync worker's catch branch for OfflineError calls
      // markPending without touching retryCount — recovery is driven by
      // the reachability health poll, not HTTP backoff.
      initSyncWorker(fakeQueryClient())
      const gatewayStatuses = [502, 503, 504]
      for (const status of gatewayStatuses) {
        await clear()
        server.use(http.post(`${BASE}/routines/1/log/`, () => new HttpResponse(null, { status })))
        await enqueue(pendingEntry())
        await processQueue()
        const [entry] = await list()
        expect(entry.status).toBe('pending')
        expect(entry.retryCount).toBe(0)
        expect(entry.nextAttemptAt).toBeNull()
      }
    })

    it('transitions to error after MAX_RETRIES consecutive failures', async () => {
      initSyncWorker(fakeQueryClient())
      // Use 500 — still goes through the HTTP-backoff path after T154
      // (502/503/504 now bypass it via OfflineError).
      server.use(http.post(`${BASE}/routines/1/log/`, () => new HttpResponse(null, { status: 500 })))

      // Seed the entry already at MAX_RETRIES so the next failure tips it
      // over the edge without waiting for real backoff timers.
      await enqueue(pendingEntry({ retryCount: MAX_RETRIES, nextAttemptAt: null }))
      await processQueue()

      const [entry] = await list()
      expect(entry.status).toBe('error')
      expect(entry.errorMessage).toMatch(/HTTP 500 after \d+ retries/)
    })

    it('re-runs automatically after the scheduled backoff fires', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        initSyncWorker(fakeQueryClient())
        let attempts = 0
        server.use(
          http.post(`${BASE}/routines/1/log/`, () => {
            attempts++
            // Fail the first two times, succeed the third. Use 500 so
            // the failures stay on the HTTP-backoff path post-T154.
            if (attempts < 3) return new HttpResponse(null, { status: 500 })
            return HttpResponse.json({}, { status: 201 })
          }),
        )

        await enqueue(pendingEntry())
        await processQueue()
        expect(attempts).toBe(1)

        // First backoff window: RETRY_DELAYS_MS[0] (2s).
        await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0] + 100)
        expect(attempts).toBe(2)

        // Second backoff window: RETRY_DELAYS_MS[1] (10s).
        await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[1] + 100)
        expect(attempts).toBe(3)
        expect(await list()).toHaveLength(0)
      } finally {
        vi.useRealTimers()
      }
    })

    it('skips scheduled entries until their nextAttemptAt arrives', async () => {
      initSyncWorker(fakeQueryClient())
      // Entry A ready now; entry B scheduled for the future. Ready one
      // goes out, future one stays.
      server.use(http.post(`${BASE}/routines/1/log/`, () => HttpResponse.json({}, { status: 201 })))
      await enqueue(pendingEntry({ id: 'ready' }))
      await enqueue(
        pendingEntry({
          id: 'scheduled',
          retryCount: 1,
          nextAttemptAt: new Date(Date.now() + 60_000).toISOString(),
          createdAt: '2026-04-17T08:01:00.000Z',
        }),
      )
      await processQueue()

      const all = await list()
      expect(all).toHaveLength(1)
      expect(all[0].id).toBe('scheduled')
    })
  })

  // ── T065: polish ─────────────────────────────────────────────────────────

  describe('focal invalidation', () => {
    it('invalidates only the query keys derived from resourceKey', async () => {
      const qc = fakeQueryClient()
      initSyncWorker(qc)
      server.use(http.post(`${BASE}/routines/7/log/`, () => HttpResponse.json({}, { status: 201 })))
      await enqueue(
        pendingEntry({
          endpoint: '/routines/7/log/',
          resourceKey: 'routine:7',
        }),
      )
      await processQueue()

      const calls = qc.invalidateQueries.mock.calls.map(([arg]) => arg.queryKey)
      // Focal keys for a routine, not a blanket invalidate.
      expect(calls).toEqual(
        expect.arrayContaining([
          ['dashboard'],
          ['routines'],
          ['routine', 7],
          ['routine-entries', 7],
          ['entries'],
          // The log made a consumption: the product's history changed too.
          ['stock-consumptions'],
          // ...and its quantity: the inventory and the product page (#218).
          ['stock'],
        ]),
      )
      // The blanket "no queryKey" call is the old behaviour we removed.
      expect(qc.invalidateQueries).not.toHaveBeenCalledWith()
    })

    it('refreshes the consumptions when a queued entry Undo drains', async () => {
      const qc = fakeQueryClient()
      initSyncWorker(qc)
      server.use(http.delete(`${BASE}/entries/5/`, () => new HttpResponse(null, { status: 204 })))
      await enqueue(pendingEntry({ method: 'DELETE', endpoint: '/entries/5/', body: null, resourceKey: 'entry:5' }))
      await processQueue()

      const calls = qc.invalidateQueries.mock.calls.map(([arg]) => arg.queryKey)
      // The Undo gives the units back and moves the routine's next due date (#218).
      expect(calls).toEqual(
        expect.arrayContaining([['entries'], ['stock-consumptions'], ['stock'], ['dashboard'], ['routines']]),
      )
    })

    it('falls back to dashboard when resourceKey is missing', async () => {
      const qc = fakeQueryClient()
      initSyncWorker(qc)
      server.use(http.post(`${BASE}/routines/1/log/`, () => HttpResponse.json({}, { status: 201 })))
      await enqueue(pendingEntry({ resourceKey: null }))
      await processQueue()

      const calls = qc.invalidateQueries.mock.calls.map(([arg]) => arg.queryKey)
      expect(calls).toEqual([['dashboard']])
    })
  })

  describe('abort controller on remove', () => {
    it('cancels the in-flight fetch when the entry is removed mid-flight', async () => {
      initSyncWorker(fakeQueryClient())
      let handlerSignal = null
      server.use(
        http.post(`${BASE}/routines/1/log/`, async ({ request }) => {
          handlerSignal = request.signal
          // Hang until aborted — MSW resolves the fetch with AbortError.
          await new Promise((_, reject) => {
            request.signal.addEventListener('abort', () => reject(new Error('aborted')))
          })
          return HttpResponse.json({}, { status: 201 })
        }),
      )

      await enqueue(pendingEntry())
      const runPromise = processQueue()
      // Wait a tick so runEntry has time to register the controller.
      await new Promise((r) => setTimeout(r, 10))
      await remove('k-1')
      await runPromise

      expect(handlerSignal?.aborted).toBe(true)
      expect(await list()).toHaveLength(0)
    })

    it('does not abort the request of an entry that succeeded', async () => {
      // The worker removes a drained entry; that removal must not cancel the
      // request that just succeeded (its response body is still streaming —
      // the browser reports it as a failed, aborted request).
      initSyncWorker(fakeQueryClient())
      let handlerSignal = null
      server.use(
        http.post(`${BASE}/routines/1/log/`, ({ request }) => {
          handlerSignal = request.signal
          return HttpResponse.json({ id: 10 }, { status: 201 })
        }),
      )

      await enqueue(pendingEntry())
      await processQueue()

      expect(await list()).toHaveLength(0)
      expect(handlerSignal?.aborted).toBe(false)
    })
  })

  describe('sync events', () => {
    it('emits drain-complete with successCount + errorCount after a drain', async () => {
      initSyncWorker(fakeQueryClient())
      const events = []
      const unsubscribe = subscribeSyncEvents((ev) => events.push(ev.detail))
      server.use(
        http.post(`${BASE}/routines/1/log/`, () => HttpResponse.json({}, { status: 201 })),
        http.post(`${BASE}/routines/2/log/`, () => new HttpResponse(null, { status: 400 })),
      )
      await enqueue(pendingEntry({ id: 'ok' }))
      await enqueue(
        pendingEntry({
          id: 'err',
          endpoint: '/routines/2/log/',
          createdAt: '2026-04-17T08:01:00.000Z',
        }),
      )
      await processQueue()
      unsubscribe()

      expect(events).toHaveLength(1)
      expect(events[0]).toEqual({ type: 'drain-complete', successCount: 1, errorCount: 1 })
    })

    it('does not emit when the drain processed no entries', async () => {
      initSyncWorker(fakeQueryClient())
      const events = []
      const unsubscribe = subscribeSyncEvents((ev) => events.push(ev.detail))
      await processQueue()
      unsubscribe()
      expect(events).toHaveLength(0)
    })
  })

  describe('Background Sync debounce', () => {
    it('registers only once per 0 → ≥1 pending transition, not on every emit', async () => {
      const registerSpy = vi.fn().mockResolvedValue(undefined)
      const swStub = {
        ready: Promise.resolve({ sync: { register: registerSpy } }),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }
      const originalSw = navigator.serviceWorker
      const originalSync = window.SyncManager
      navigator.serviceWorker = swStub
      window.SyncManager = function SyncManager() {}

      try {
        initSyncWorker(fakeQueryClient())
        await enqueue(pendingEntry({ id: 'a' }))
        await enqueue(pendingEntry({ id: 'b', createdAt: '2026-04-17T08:01:00.000Z' }))
        // Give the queue listeners time to run.
        await new Promise((r) => setTimeout(r, 20))
        // One transition 0 → ≥1; the second enqueue keeps pending ≥1.
        expect(registerSpy).toHaveBeenCalledTimes(1)

        // Drain back to empty via `remove` (no network roundtrip).
        await remove('a')
        await remove('b')
        await new Promise((r) => setTimeout(r, 20))

        registerSpy.mockClear()
        await enqueue(pendingEntry({ id: 'c', createdAt: '2026-04-17T08:02:00.000Z' }))
        await new Promise((r) => setTimeout(r, 20))
        // New 0 → ≥1 transition: registers once more.
        expect(registerSpy).toHaveBeenCalledTimes(1)
      } finally {
        navigator.serviceWorker = originalSw
        if (originalSync === undefined) delete window.SyncManager
        else window.SyncManager = originalSync
      }
    })
  })

  describe('bootstrap cleanup', () => {
    it('converts orphan syncing entries back to pending during forceSync', async () => {
      // Seed a pre-existing entry stuck in `syncing` status (simulating a
      // previous tab that went away mid-flight).
      await enqueue(pendingEntry({ status: 'syncing', retryCount: 1 }))
      server.use(http.post(`${BASE}/routines/1/log/`, () => HttpResponse.json({}, { status: 201 })))
      initSyncWorker(fakeQueryClient())
      await forceSync()

      expect(await list()).toHaveLength(0)
    })

    it('preserves retryCount when converting syncing → pending', async () => {
      // Block any network call so the drain pauses immediately after
      // bootstrap cleanup; we only want to observe the cleanup step.
      server.use(mockNetworkError('post', '/routines/1/log/'))
      await enqueue(pendingEntry({ status: 'syncing', retryCount: 2, nextAttemptAt: null }))
      initSyncWorker(fakeQueryClient())
      await forceSync()

      const [entry] = await list()
      expect(entry.status).toBe('pending')
      expect(entry.retryCount).toBe(2)
    })

    it('resets error entries to pending with retryCount=0 during forceSync', async () => {
      // Simulate an entry that was previously marked error (e.g. HTTP 401 after
      // exhausted retries or a cached idempotency response). The user clicking
      // "Retry All" calls forceSync(), which must reset error entries so that
      // processQueue() can pick them up — without this they are silently skipped.
      server.use(http.post(`${BASE}/routines/1/log/`, () => HttpResponse.json({}, { status: 201 })))
      await enqueue(
        pendingEntry({
          status: 'error',
          retryCount: 3,
          nextAttemptAt: new Date(Date.now() + 60_000).toISOString(),
          errorMessage: 'HTTP 401',
        }),
      )
      initSyncWorker(fakeQueryClient())
      await forceSync()

      // Entry should have been retried and removed on success.
      expect(await list()).toHaveLength(0)
    })

    it('resets error entry retryCount to 0 so backoff starts fresh', async () => {
      // Block the network so we can observe the reset without the drain completing.
      server.use(mockNetworkError('post', '/routines/1/log/'))
      await enqueue(
        pendingEntry({
          status: 'error',
          retryCount: 3,
          nextAttemptAt: new Date(Date.now() + 60_000).toISOString(),
          errorMessage: 'HTTP 401',
        }),
      )
      initSyncWorker(fakeQueryClient())
      await forceSync()

      const [entry] = await list()
      // Entry is back to pending with a fresh retryCount.
      expect(entry.status).toBe('pending')
      expect(entry.retryCount).toBe(0)
      expect(entry.nextAttemptAt).toBeNull()
    })

    it('leaves non-error entries untouched during forceSync reset pass', async () => {
      // resetErrorsForRetry only acts on 'error' entries — pending entries
      // should pass through without being altered by the reset step.
      server.use(mockNetworkError('post', '/routines/1/log/'))
      await enqueue(pendingEntry({ id: 'p-1', status: 'pending', retryCount: 1 }))
      await enqueue(pendingEntry({ id: 'e-1', status: 'error', retryCount: 3, errorMessage: 'HTTP 400' }))
      initSyncWorker(fakeQueryClient())
      await forceSync()

      const entries = await list()
      const pending = entries.find((e) => e.id === 'p-1')
      const error = entries.find((e) => e.id === 'e-1')
      // The pending entry keeps its retryCount; the error one is reset to 0.
      expect(pending.retryCount).toBe(1)
      expect(error.retryCount).toBe(0)
    })
  })

  describe('queryKeysForResource coverage', () => {
    // These tests exercise the resource-key → query-key mapping for types that
    // are not covered by the main sync tests ('me', 'contact', 'stock-group',
    // and unknown types that hit the default branch).
    it.each([
      ['me', 'me'],
      ['contact:1', 'contact'],
      ['stock-group:1', 'stock-group'],
      ['unknown-type:9', 'default'],
    ])('drains a queue entry with resourceKey "%s" (%s branch)', async (resourceKey) => {
      const qc = fakeQueryClient()
      server.use(http.post(`${BASE}/routines/1/log/`, () => HttpResponse.json({}, { status: 201 })))
      await enqueue(pendingEntry({ resourceKey }))
      initSyncWorker(qc)
      await processQueue()
      expect(await list()).toHaveLength(0)
    })

    it.each([
      ['stock:4', [['dashboard'], ['stock'], ['stock', 4], ['stock-consumptions'], ['stock-lots', 4]]],
      [
        'routine:4',
        [
          ['dashboard'],
          ['routines'],
          ['routine', 4],
          ['routine-entries', 4],
          ['entries'],
          ['stock-consumptions'],
          ['stock'],
        ],
      ],
      ['entry:4', [['entries'], ['routine-entries'], ['stock-consumptions'], ['stock'], ['dashboard'], ['routines']]],
      ['consumption:4', [['stock-consumptions']]],
    ])('a drained "%s" entry invalidates exactly its keys', async (resourceKey, keys) => {
      const qc = fakeQueryClient()
      server.use(http.post(`${BASE}/routines/1/log/`, () => HttpResponse.json({}, { status: 201 })))
      await enqueue(pendingEntry({ resourceKey }))
      initSyncWorker(qc)
      await processQueue()
      expect(await list()).toHaveLength(0)
      expect(qc.invalidateQueries.mock.calls.map(([arg]) => arg.queryKey)).toEqual(keys)
    })
  })

  it('honours the retry schedule override and gives up once it is spent', async () => {
    // `window.__NUDGE_SYNC_RETRY_DELAYS_MS__` lets E2E specs shorten the
    // backoff; its length is the retry budget.
    window.__NUDGE_SYNC_RETRY_DELAYS_MS__ = [1]
    try {
      initSyncWorker(fakeQueryClient())
      server.use(http.post(`${BASE}/routines/1/log/`, () => new HttpResponse(null, { status: 429 })))
      await enqueue(pendingEntry({ retryCount: 1 }))
      await processQueue()
      const [entry] = await list()
      expect(entry.status).toBe('error')
      expect(entry.errorMessage).toBe('HTTP 429 after 1 retries')
    } finally {
      delete window.__NUDGE_SYNC_RETRY_DELAYS_MS__
    }
  })
})

describe('after the server ended the session', () => {
  it('sends nothing until someone is known to have signed in', async () => {
    let calls = 0
    server.use(
      http.post(`${BASE}/routines/1/log/`, () => {
        calls += 1
        return HttpResponse.json({}, { status: 201 })
      }),
    )
    localStorage.setItem(ENDED_USER_KEY, '1')
    await enqueue(pendingEntry())
    await processQueue()
    expect(calls).toBe(0)
    expect((await list()).map((entry) => entry.status)).toEqual(['pending'])

    localStorage.removeItem(ENDED_USER_KEY)
    await processQueue()
    expect(calls).toBe(1)
  })
})
