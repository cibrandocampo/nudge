import { http, HttpResponse } from 'msw'
import { vi } from 'vitest'

// The api client updates `reachability.setReachable(…)` after every fetch.
// That module pulls in the sync worker (which boots window listeners and
// IDB access), so mock sync before importing client to keep the suite
// hermetic.
vi.mock('../../offline/sync', () => ({ forceSync: vi.fn(), processQueue: vi.fn() }))
// Spy on the imperative bridge so we can assert the X-App-Version
// interceptor publishes (or skips) without rendering the React tree.
vi.mock('../../contexts/appVersionBridge', () => ({
  publishRemoteVersion: vi.fn(),
  registerAppVersionPublisher: vi.fn(() => () => {}),
}))

import { publishRemoteVersion } from '../../contexts/appVersionBridge'
import { __resetForTests, getReachable } from '../../offline/reachability'
import { mockConflict, mockNetworkError } from '../../test/mocks/handlers'
import { server } from '../../test/mocks/server'
import {
  api,
  endLocalSession,
  getAccessToken,
  onSessionEnd,
  RefreshFailedError,
  refreshSession,
  refreshSettled,
  SessionEndedError,
  setAccessToken,
  SIGNED_OUT_KEY,
} from '../client'
import { ConflictError, OfflineError } from '../errors'

const BASE = 'http://localhost/api'

const UUIDV4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

describe('api client', () => {
  beforeEach(() => {
    setAccessToken('test-access')
  })

  afterEach(() => {
    setAccessToken(null)
    onSessionEnd(() => {})
    localStorage.clear()
    // Reset reachability so a prior test that flipped it to `false` does
    // not leak its health-check timer into the next one.
    __resetForTests()
  })

  it('GET sends auth header', async () => {
    const res = await api.get('/auth/me/')
    expect(res.ok).toBe(true)
    const data = await res.json()
    expect(data.username).toBe('testuser')
  })

  it('GET without token sends no auth header', async () => {
    setAccessToken(null)
    server.use(
      http.get(`${BASE}/auth/me/`, ({ request }) => {
        const auth = request.headers.get('Authorization')
        return HttpResponse.json({ noAuth: !auth })
      }),
    )
    const res = await api.get('/auth/me/')
    const data = await res.json()
    expect(data.noAuth).toBe(true)
  })

  it('POST sends body as JSON', async () => {
    server.use(
      http.post(`${BASE}/routines/`, async ({ request }) => {
        const body = await request.json()
        return HttpResponse.json({ received: body.name }, { status: 201 })
      }),
    )
    const res = await api.post('/routines/', { name: 'Test' })
    const data = await res.json()
    expect(data.received).toBe('Test')
  })

  it('PATCH sends body as JSON', async () => {
    server.use(
      http.patch(`${BASE}/routines/1/`, async ({ request }) => {
        const body = await request.json()
        return HttpResponse.json({ updated: body.name })
      }),
    )
    const res = await api.patch('/routines/1/', { name: 'Updated' })
    const data = await res.json()
    expect(data.updated).toBe('Updated')
  })

  it('DELETE works without body', async () => {
    const res = await api.delete('/routines/1/')
    expect(res.status).toBe(204)
  })

  it('DELETE can send body', async () => {
    server.use(
      http.delete(`${BASE}/push/unsubscribe/`, async ({ request }) => {
        const body = await request.json()
        return HttpResponse.json({ endpoint: body.endpoint })
      }),
    )
    const res = await api.delete('/push/unsubscribe/', { endpoint: 'https://x' })
    const data = await res.json()
    expect(data.endpoint).toBe('https://x')
  })

  // ── Session: access token in memory, refresh through the cookie (T082) ────
  describe('session', () => {
    const refreshes = []
    const refreshWith = (...responses) =>
      http.post(`${BASE}/auth/refresh/`, async ({ request }) => {
        refreshes.push(await request.text())
        return responses[Math.min(refreshes.length - 1, responses.length - 1)]()
      })
    const ok = () => HttpResponse.json({ access: 'new-access' })
    const status = (code, body) => () => HttpResponse.json(body ?? {}, { status: code })
    const unauthorizedOnce = () => {
      let calls = 0
      return http.get(`${BASE}/dashboard/`, ({ request }) => {
        calls += 1
        if (calls === 1) return new HttpResponse(null, { status: 401 })
        return HttpResponse.json({ auth: request.headers.get('Authorization') })
      })
    }

    beforeEach(() => {
      refreshes.length = 0
    })

    it('refreshes through the cookie on a 401 and resends with the new access token', async () => {
      server.use(unauthorizedOnce(), refreshWith(ok))
      const res = await api.get('/dashboard/')
      expect(await res.json()).toEqual({ auth: 'Bearer new-access' })
      expect(refreshes).toEqual(['{}'])
      expect(getAccessToken()).toBe('new-access')
      expect(localStorage.length).toBe(0)
    })

    it('shares one refresh between concurrent 401s', async () => {
      let calls = 0
      server.use(
        http.get(`${BASE}/dashboard/`, () => {
          calls += 1
          return calls <= 2 ? new HttpResponse(null, { status: 401 }) : HttpResponse.json({})
        }),
        refreshWith(ok),
      )
      await Promise.all([api.get('/dashboard/'), api.get('/dashboard/')])
      expect(refreshes).toHaveLength(1)
    })

    it('serialises the refresh across tabs with a Web Lock', async () => {
      const request = vi.fn((name, run) => run())
      Object.defineProperty(navigator, 'locks', { value: { request }, configurable: true })
      try {
        server.use(refreshWith(ok))
        await refreshSession()
        expect(request).toHaveBeenCalledWith('nudge-auth-refresh', expect.any(Function))
      } finally {
        delete navigator.locks
      }
    })

    it('does not send a request again with the session that came after its own', async () => {
      let answer
      const late = new Promise((resolve) => (answer = resolve))
      let sent = 0
      server.use(
        http.post(`${BASE}/routines/5/log/`, async () => {
          sent += 1
          await late
          return new HttpResponse(null, { status: 401 })
        }),
        refreshWith(status(401)),
      )
      const pending = api.post('/routines/5/log/', {})
      await vi.waitFor(() => expect(sent).toBe(1))
      await expect(refreshSession()).rejects.toBeInstanceOf(SessionEndedError)
      // Someone else signs in, with a cookie that refreshes.
      server.use(refreshWith(ok))
      setAccessToken('next-user')
      refreshes.length = 0
      answer()
      expect((await pending).status).toBe(401)
      expect(sent).toBe(1)
      expect(refreshes).toHaveLength(0)
      expect(getAccessToken()).toBe('next-user')
    })

    it('ends the session on a 401 from the refresh: the handler runs once, the caller gets the 401', async () => {
      const ended = vi.fn()
      onSessionEnd(ended)
      server.use(
        http.get(`${BASE}/dashboard/`, () => new HttpResponse(null, { status: 401 })),
        refreshWith(status(401)),
      )
      const [a, b] = await Promise.all([api.get('/dashboard/'), api.get('/dashboard/')])
      expect([a.status, b.status]).toEqual([401, 401])
      expect(ended).toHaveBeenCalledTimes(1)
      expect(getAccessToken()).toBeNull()
    })

    it.each([
      ['a rate limit', 429],
      ['a server error', 500],
    ])('keeps the session on %s: the error propagates, the handler does not run', async (_, code) => {
      const ended = vi.fn()
      onSessionEnd(ended)
      server.use(
        http.get(`${BASE}/dashboard/`, () => new HttpResponse(null, { status: 401 })),
        refreshWith(status(code)),
      )
      await expect(api.get('/dashboard/')).rejects.toMatchObject({ status: code })
      expect(ended).not.toHaveBeenCalled()
      expect(getAccessToken()).toBe('test-access')
    })

    it('treats a gateway error on the refresh as offline, not as the end of the session', async () => {
      const ended = vi.fn()
      onSessionEnd(ended)
      server.use(refreshWith(status(503)))
      await expect(refreshSession()).rejects.toBeInstanceOf(OfflineError)
      expect(ended).not.toHaveBeenCalled()
    })

    it('keeps the session when the refresh cannot reach the server', async () => {
      const ended = vi.fn()
      onSessionEnd(ended)
      server.use(http.post(`${BASE}/auth/refresh/`, () => HttpResponse.error()))
      await expect(refreshSession()).rejects.toBeInstanceOf(OfflineError)
      expect(ended).not.toHaveBeenCalled()
    })

    it('hands a pre-cookie session over once, in the body, and forgets it', async () => {
      localStorage.setItem('access_token', 'old-access')
      localStorage.setItem('refresh_token', 'old-refresh')
      server.use(refreshWith(ok))
      await refreshSession()
      expect(refreshes).toEqual(['{"refresh":"old-refresh"}'])
      expect(localStorage.getItem('access_token')).toBeNull()
      expect(localStorage.getItem('refresh_token')).toBeNull()
    })

    it('does not refresh while the sign-out mark is set (another tab signed out)', async () => {
      localStorage.setItem(SIGNED_OUT_KEY, '1')
      server.use(refreshWith(ok))
      await expect(refreshSession()).rejects.toBeInstanceOf(SessionEndedError)
      expect(refreshes).toEqual([])
    })

    it('discards a refresh that lands after the session ended in this tab', async () => {
      let release
      server.use(
        http.post(`${BASE}/auth/refresh/`, async () => {
          await new Promise((resolve) => {
            release = resolve
          })
          return HttpResponse.json({ access: 'late-access' })
        }),
      )
      const pending = refreshSession()
      await vi.waitFor(() => expect(release).toBeTypeOf('function'))
      endLocalSession()
      release()
      await expect(pending).rejects.toBeInstanceOf(SessionEndedError)
      expect(getAccessToken()).toBeNull()
      await refreshSettled() // nothing left running
    })

    it('sends the refresh with keepalive, so a reload mid-refresh keeps the rotated cookie', async () => {
      let request
      server.use(
        http.post(`${BASE}/auth/refresh/`, ({ request: req }) => {
          request = req
          return HttpResponse.json({ access: 'kept' })
        }),
      )
      await refreshSession()
      expect(request.keepalive).toBe(true)
    })

    it('refreshSettled waits for a refresh in flight that succeeds', async () => {
      let release
      server.use(
        http.post(`${BASE}/auth/refresh/`, async () => {
          await new Promise((resolve) => {
            release = resolve
          })
          return HttpResponse.json({ access: 'settled-access' })
        }),
      )
      const pending = refreshSession()
      let settled = false
      const waiting = refreshSettled().then(() => {
        settled = true
      })
      await vi.waitFor(() => expect(release).toBeTypeOf('function'))
      expect(settled).toBe(false)
      release()
      await waiting
      expect(settled).toBe(true)
      await expect(pending).resolves.toBe('settled-access')
    })

    it('tells a temporary failure apart (RefreshFailedError) for the offline queue', async () => {
      server.use(refreshWith(status(429)))
      await expect(refreshSession()).rejects.toBeInstanceOf(RefreshFailedError)
    })

    it('never writes a token to storage', async () => {
      const setItem = vi.spyOn(Storage.prototype, 'setItem')
      server.use(unauthorizedOnce(), refreshWith(ok))
      await api.get('/dashboard/')
      expect(setItem).not.toHaveBeenCalled()
      setItem.mockRestore()
    })
  })

  // ── Idempotency-Key ───────────────────────────────────────────────────────
  it('POST generates a UUIDv4 Idempotency-Key header automatically', async () => {
    let captured = null
    server.use(
      http.post(`${BASE}/routines/`, ({ request }) => {
        captured = request.headers.get('Idempotency-Key')
        return HttpResponse.json({}, { status: 201 })
      }),
    )
    await api.post('/routines/', { name: 'x' })
    expect(captured).toMatch(UUIDV4_RE)
  })

  it('PATCH and DELETE also generate Idempotency-Key', async () => {
    let patchKey = null
    let deleteKey = null
    server.use(
      http.patch(`${BASE}/routines/1/`, ({ request }) => {
        patchKey = request.headers.get('Idempotency-Key')
        return HttpResponse.json({})
      }),
      http.delete(`${BASE}/routines/1/`, ({ request }) => {
        deleteKey = request.headers.get('Idempotency-Key')
        return new HttpResponse(null, { status: 204 })
      }),
    )
    await api.patch('/routines/1/', { name: 'x' })
    await api.delete('/routines/1/')
    expect(patchKey).toMatch(UUIDV4_RE)
    expect(deleteKey).toMatch(UUIDV4_RE)
    expect(patchKey).not.toBe(deleteKey)
  })

  it('Idempotency-Key can be overridden via opts.idempotencyKey', async () => {
    let captured = null
    server.use(
      http.post(`${BASE}/routines/`, ({ request }) => {
        captured = request.headers.get('Idempotency-Key')
        return HttpResponse.json({}, { status: 201 })
      }),
    )
    await api.post('/routines/', { name: 'x' }, { idempotencyKey: 'caller-key-42' })
    expect(captured).toBe('caller-key-42')
  })

  it('Idempotency-Key can be overridden via opts.headers', async () => {
    let captured = null
    server.use(
      http.post(`${BASE}/routines/`, ({ request }) => {
        captured = request.headers.get('Idempotency-Key')
        return HttpResponse.json({}, { status: 201 })
      }),
    )
    await api.post('/routines/', { name: 'x' }, { headers: { 'Idempotency-Key': 'via-header' } })
    expect(captured).toBe('via-header')
  })

  it('GET does NOT include Idempotency-Key', async () => {
    let captured = 'unset'
    server.use(
      http.get(`${BASE}/auth/me/`, ({ request }) => {
        captured = request.headers.get('Idempotency-Key')
        return HttpResponse.json({ username: 'testuser' })
      }),
    )
    await api.get('/auth/me/')
    expect(captured).toBeNull()
  })

  it('reuses the same Idempotency-Key after a 401 token refresh', async () => {
    const keys = []
    let attempt = 0
    server.use(
      http.post(`${BASE}/routines/`, ({ request }) => {
        keys.push(request.headers.get('Idempotency-Key'))
        attempt++
        if (attempt === 1) return new HttpResponse(null, { status: 401 })
        return HttpResponse.json({}, { status: 201 })
      }),
    )
    await api.post('/routines/', { name: 'x' })
    expect(keys).toHaveLength(2)
    expect(keys[0]).toMatch(UUIDV4_RE)
    expect(keys[0]).toBe(keys[1])
  })

  // ── If-Unmodified-Since ───────────────────────────────────────────────────
  it('PATCH with ifUnmodifiedSince includes an HTTP-date header', async () => {
    let captured = 'unset'
    server.use(
      http.patch(`${BASE}/routines/1/`, ({ request }) => {
        captured = request.headers.get('If-Unmodified-Since')
        return HttpResponse.json({})
      }),
    )
    const ts = '2026-04-17T10:00:00.000Z'
    await api.patch('/routines/1/', { name: 'x' }, { ifUnmodifiedSince: ts })
    expect(captured).toBe(new Date(ts).toUTCString())
  })

  it('PATCH without ifUnmodifiedSince omits the header', async () => {
    let captured = 'unset'
    server.use(
      http.patch(`${BASE}/routines/1/`, ({ request }) => {
        captured = request.headers.get('If-Unmodified-Since')
        return HttpResponse.json({})
      }),
    )
    await api.patch('/routines/1/', { name: 'x' })
    expect(captured).toBeNull()
  })

  it('DELETE supports ifUnmodifiedSince', async () => {
    let captured = 'unset'
    server.use(
      http.delete(`${BASE}/routines/1/`, ({ request }) => {
        captured = request.headers.get('If-Unmodified-Since')
        return new HttpResponse(null, { status: 204 })
      }),
    )
    await api.delete('/routines/1/', undefined, { ifUnmodifiedSince: '2026-04-17T10:00:00.000Z' })
    expect(captured).toBe(new Date('2026-04-17T10:00:00.000Z').toUTCString())
  })

  it('does not leak client-only options into fetch', async () => {
    // If idempotencyKey or ifUnmodifiedSince leaked into `fetch(…, init)`
    // RequestInit, the fetch would throw; we assert the request succeeds
    // and captures the resolved headers only.
    let captured = null
    server.use(
      http.patch(`${BASE}/stock/7/`, ({ request }) => {
        captured = {
          idem: request.headers.get('Idempotency-Key'),
          since: request.headers.get('If-Unmodified-Since'),
        }
        return HttpResponse.json({})
      }),
    )
    await api.patch(
      '/stock/7/',
      { name: 'x' },
      {
        idempotencyKey: 'k-42',
        ifUnmodifiedSince: '2026-04-17T10:00:00.000Z',
      },
    )
    expect(captured.idem).toBe('k-42')
    expect(captured.since).toBe(new Date('2026-04-17T10:00:00.000Z').toUTCString())
  })

  // ── Typed errors ──────────────────────────────────────────────────────────
  it('throws OfflineError when the network fails', async () => {
    server.use(mockNetworkError('post', '/routines/'))
    await expect(api.post('/routines/', { name: 'x' })).rejects.toBeInstanceOf(OfflineError)
  })

  it('OfflineError exposes the underlying error', async () => {
    server.use(mockNetworkError('post', '/routines/'))
    try {
      await api.post('/routines/', { name: 'x' })
      throw new Error('should have thrown')
    } catch (err) {
      expect(err).toBeInstanceOf(OfflineError)
      expect(err.originalError).toBeInstanceOf(Error)
    }
  })

  it('throws ConflictError with `current` payload on 412', async () => {
    const serverVersion = { id: 1, name: 'server-side', updated_at: '2026-04-17T10:00:00Z' }
    server.use(mockConflict('patch', '/routines/1/', serverVersion))
    try {
      await api.patch('/routines/1/', { name: 'client-side' })
      throw new Error('should have thrown')
    } catch (err) {
      expect(err).toBeInstanceOf(ConflictError)
      expect(err.current).toEqual(serverVersion)
    }
  })

  it('ConflictError gracefully handles an empty 412 body', async () => {
    server.use(http.patch(`${BASE}/routines/1/`, () => new HttpResponse(null, { status: 412 })))
    try {
      await api.patch('/routines/1/', { name: 'x' })
      throw new Error('should have thrown')
    } catch (err) {
      expect(err).toBeInstanceOf(ConflictError)
      expect(err.current).toBeUndefined()
    }
  })

  // ── Reachability integration (T057) ──────────────────────────────────────
  it('flips reachability to false when fetch rejects (OfflineError path)', async () => {
    server.use(mockNetworkError('post', '/routines/'))
    await expect(api.post('/routines/', { name: 'x' })).rejects.toBeInstanceOf(OfflineError)
    expect(getReachable()).toBe(false)
  })

  it('flips reachability back to true as soon as any HTTP response arrives', async () => {
    // Seed the state as unreachable first, then perform a successful call.
    server.use(mockNetworkError('get', '/dashboard/'))
    await expect(api.get('/dashboard/')).rejects.toBeInstanceOf(OfflineError)
    expect(getReachable()).toBe(false)

    server.resetHandlers()
    const res = await api.get('/auth/me/')
    expect(res.ok).toBe(true)
    expect(getReachable()).toBe(true)
  })

  // ── Service-worker cache copies are not the backend answering (UX-044) ────
  it('an offline cache copy (X-From-Cache: offline) flips reachability to false', async () => {
    server.use(
      http.get(`${BASE}/stock/1/`, () => HttpResponse.json({ id: 1 }, { headers: { 'X-From-Cache': 'offline' } })),
    )
    const res = await api.get('/stock/1/')
    expect(res.ok).toBe(true)
    expect(getReachable()).toBe(false)
  })

  it('an offline cache copy never flips an unreachable app back to reachable', async () => {
    server.use(mockNetworkError('get', '/dashboard/'))
    await expect(api.get('/dashboard/')).rejects.toBeInstanceOf(OfflineError)
    server.use(
      http.get(`${BASE}/stock/1/`, () => HttpResponse.json({ id: 1 }, { headers: { 'X-From-Cache': 'offline' } })),
    )
    await api.get('/stock/1/')
    expect(getReachable()).toBe(false)
  })

  it('a cache copy served for a gateway error counts as a server error, not as reachable', async () => {
    const cachedFor502 = () => HttpResponse.json({ id: 1 }, { headers: { 'X-From-Cache': '1' } })
    server.use(http.get(`${BASE}/stock/1/`, cachedFor502))
    await api.get('/stock/1/')
    // One hit stays under SERVER_ERROR_THRESHOLD, as a bare 502 would…
    expect(getReachable()).toBe(true)
    await api.get('/stock/1/')
    // …and the second consecutive one flips it, exactly like two 502s.
    expect(getReachable()).toBe(false)
  })

  it('counts non-gateway 4xx/5xx responses as reachable (server is alive)', async () => {
    // 500 is intentionally treated as a regular response (likely an
    // endpoint bug, not a backend outage). Gateway statuses (502/503/504)
    // are tested separately under "gateway errors → OfflineError".
    server.use(http.get(`${BASE}/dashboard/`, () => new HttpResponse(null, { status: 500 })))
    const res = await api.get('/dashboard/')
    expect(res.status).toBe(500)
    expect(getReachable()).toBe(true)
  })

  // ── X-App-Version interceptor (T158) ─────────────────────────────────────
  describe('X-App-Version header', () => {
    beforeEach(() => {
      publishRemoteVersion.mockClear()
    })

    it('publishes the remote version when the header is present on a 200', async () => {
      server.use(
        http.get(`${BASE}/dashboard/`, () =>
          HttpResponse.json({ due: [], upcoming: [] }, { headers: { 'X-App-Version': '9.9.9' } }),
        ),
      )
      await api.get('/dashboard/')
      expect(publishRemoteVersion).toHaveBeenCalledWith('9.9.9')
    })

    it('does not publish when the response carries no X-App-Version header', async () => {
      server.use(http.get(`${BASE}/dashboard/`, () => HttpResponse.json({ due: [], upcoming: [] })))
      await api.get('/dashboard/')
      expect(publishRemoteVersion).not.toHaveBeenCalled()
    })

    it('publishes also on 4xx error responses that carry the header', async () => {
      server.use(
        http.get(`${BASE}/dashboard/`, () =>
          HttpResponse.json({ detail: 'Not found' }, { status: 404, headers: { 'X-App-Version': '9.9.9' } }),
        ),
      )
      const res = await api.get('/dashboard/')
      expect(res.status).toBe(404)
      expect(publishRemoteVersion).toHaveBeenCalledWith('9.9.9')
    })

    it('does not publish when the request fails as a network error (OfflineError)', async () => {
      server.use(mockNetworkError('get', '/dashboard/'))
      await expect(api.get('/dashboard/')).rejects.toBeInstanceOf(OfflineError)
      expect(publishRemoteVersion).not.toHaveBeenCalled()
    })

    it('skips publishing when the response carries X-From-Cache (SW fallback)', async () => {
      // The SW's gatewayErrorFallbackPlugin attaches X-From-Cache: 1 to
      // a cached response served in lieu of a 502/503/504. The cached
      // X-App-Version may belong to a previous deploy, so the api client
      // must NOT publish it — otherwise AutoUpdater would trigger a
      // spurious forceReload() during a backend outage.
      server.use(
        http.get(`${BASE}/dashboard/`, () =>
          HttpResponse.json({ due: [], upcoming: [] }, { headers: { 'X-App-Version': '9.9.9', 'X-From-Cache': '1' } }),
        ),
      )
      const res = await api.get('/dashboard/')
      expect(res.ok).toBe(true)
      expect(publishRemoteVersion).not.toHaveBeenCalled()
    })
  })

  // ── Gateway errors → OfflineError (T154) ─────────────────────────────────
  // 502/503/504 are reverse-proxy signals that the upstream Django
  // container is not responding. The api client reclassifies them as
  // OfflineError so the offline infrastructure (banner, queue, SW cache
  // fallback) kicks in. 500 is intentionally NOT included.
  describe('gateway errors → OfflineError', () => {
    it.each([502, 503, 504])('throws OfflineError on %i', async (status) => {
      server.use(http.get(`${BASE}/dashboard/`, () => new HttpResponse(null, { status })))
      await expect(api.get('/dashboard/')).rejects.toBeInstanceOf(OfflineError)
    })

    it('does NOT throw OfflineError on 500 (treated as regular error)', async () => {
      server.use(http.get(`${BASE}/dashboard/`, () => new HttpResponse(null, { status: 500 })))
      const res = await api.get('/dashboard/')
      expect(res.status).toBe(500)
    })

    it('does NOT throw OfflineError on 4xx (regular client errors stay visible)', async () => {
      server.use(http.get(`${BASE}/dashboard/`, () => new HttpResponse(null, { status: 400 })))
      const res = await api.get('/dashboard/')
      expect(res.status).toBe(400)
    })

    it('two consecutive gateway errors flip reachability to false (threshold)', async () => {
      server.use(http.get(`${BASE}/dashboard/`, () => new HttpResponse(null, { status: 502 })))
      // First hit: throws OfflineError but does NOT flip reachability yet.
      await expect(api.get('/dashboard/')).rejects.toBeInstanceOf(OfflineError)
      expect(getReachable()).toBe(true)
      // Second consecutive hit: now the threshold is reached.
      await expect(api.get('/dashboard/')).rejects.toBeInstanceOf(OfflineError)
      expect(getReachable()).toBe(false)
    })

    it('a successful response between gateway errors resets the counter', async () => {
      server.use(http.get(`${BASE}/dashboard/`, () => new HttpResponse(null, { status: 502 })))
      await expect(api.get('/dashboard/')).rejects.toBeInstanceOf(OfflineError)
      expect(getReachable()).toBe(true)

      // A successful 2xx in the middle resets the streak.
      server.use(http.get(`${BASE}/dashboard/`, () => HttpResponse.json({ due: [], upcoming: [] })))
      const ok = await api.get('/dashboard/')
      expect(ok.ok).toBe(true)
      expect(getReachable()).toBe(true)

      // A single 502 after the reset must NOT flip — counter is fresh.
      server.use(http.get(`${BASE}/dashboard/`, () => new HttpResponse(null, { status: 502 })))
      await expect(api.get('/dashboard/')).rejects.toBeInstanceOf(OfflineError)
      expect(getReachable()).toBe(true)
    })

    it('does not publish X-App-Version when a gateway error throws', async () => {
      // The interceptor for X-App-Version lives below the gateway-error
      // throw, so a 502/503/504 should never reach the publish step.
      // Even if the proxy somehow includes the header, it must be ignored.
      publishRemoteVersion.mockClear()
      server.use(
        http.get(
          `${BASE}/dashboard/`,
          () => new HttpResponse(null, { status: 502, headers: { 'X-App-Version': '9.9.9' } }),
        ),
      )
      await expect(api.get('/dashboard/')).rejects.toBeInstanceOf(OfflineError)
      expect(publishRemoteVersion).not.toHaveBeenCalled()
    })
  })
})
