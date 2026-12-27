import { IsRestoringProvider, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { persistQueryClientSubscribe } from '@tanstack/react-query-persist-client'
import { renderHook, act, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { enqueue, list } from '../../offline/queue'
import { persister, queryClient } from '../../query/queryClient'
import { server } from '../../test/mocks/server'
import { mockUser } from '../../test/mocks/handlers'
import { api, ENDED_USER_KEY, getAccessToken, setAccessToken, SIGNED_OUT_KEY } from '../../api/client'
import { AuthProvider, useAuth } from '../AuthContext'

const BASE = 'http://localhost/api'

// No refresh cookie: the boot refresh is refused, the device is signed out.
const noSession = () => server.use(http.post(`${BASE}/auth/refresh/`, () => new HttpResponse(null, { status: 401 })))

// A queued offline write. The global setup empties the queue before each test.
const queueEntry = (id) => ({
  id,
  method: 'POST',
  endpoint: '/routines/5/log/',
  body: {},
  resourceKey: 'routine:5',
  createdAt: '2026-11-05T08:00:00Z',
  status: 'pending',
})

function createWrapper(qc) {
  return function Wrapper({ children }) {
    return (
      <QueryClientProvider client={qc}>
        <AuthProvider>{children}</AuthProvider>
      </QueryClientProvider>
    )
  }
}

describe('AuthContext', () => {
  let qc
  let wrapper

  beforeEach(() => {
    qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    wrapper = createWrapper(qc)
  })

  // The access token is the client module's state.
  afterEach(() => setAccessToken(null))

  // ── /auth/me/ rehydration ───────────────────────────────────────────────

  // ── Boot: the session comes from the refresh cookie (T082) ──────────────

  it('resolves to user=null and loading=false when there is no session (refresh refused)', async () => {
    noSession()
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.user).toBeNull()
  })

  it('fetches the user once the boot refresh has given it an access token', async () => {
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.user).toEqual(expect.objectContaining({ username: 'testuser' }))
    expect(getAccessToken()).toBe('new-access')
  })

  it('never reports "nobody signed in" while a stale null user is replaced at boot', async () => {
    // A previous session end persisted me = null; the reload signs in with the
    // cookie. ProtectedRoute redirects on !loading && !user, so that state
    // must never show up on the way.
    qc.setQueryData(['me'], null)
    const states = []
    const { result } = renderHook(
      () => {
        const auth = useAuth()
        states.push({ loading: auth.loading, user: auth.user })
        return auth
      },
      { wrapper },
    )
    await waitFor(() => expect(result.current.user).toEqual(expect.objectContaining({ username: 'testuser' })))
    expect(states.filter((s) => !s.loading && !s.user)).toEqual([])
  })

  it('ends the session when another tab signs out', async () => {
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.user).not.toBeNull())

    act(() => {
      localStorage.setItem('nudge_signed_out', '1')
      window.dispatchEvent(new StorageEvent('storage', { key: 'nudge_signed_out', newValue: '1' }))
    })

    await waitFor(() => expect(result.current.user).toBeNull())
    expect(getAccessToken()).toBeNull()
  })

  it('a sign-out during the boot refresh waits for it, then revokes, and the session stays ended', async () => {
    qc.setQueryData(['me'], { id: 1, username: 'cached-user', email: 'c@x.com' })
    const order = []
    let release
    server.use(
      http.post(`${BASE}/auth/refresh/`, async () => {
        await new Promise((resolve) => {
          release = resolve
        })
        order.push('refresh answered')
        return HttpResponse.json({ access: 'late-access' })
      }),
      http.post(`${BASE}/auth/logout/`, () => {
        order.push('logout')
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(release).toBeTypeOf('function'))

    let signingOut
    act(() => {
      signingOut = result.current.logout()
    })
    // While the refresh is still out, the revocation must wait: sent now it
    // would revoke the old cookie and let the rotated one outlive the sign-out.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100))
    })
    expect(order).toEqual([])
    release()
    await act(async () => {
      await signingOut
    })

    await waitFor(() => expect(order).toEqual(['refresh answered', 'logout']))
    expect(result.current.user).toBeNull()
    expect(getAccessToken()).toBeNull()
    expect(qc.getQueryData(['me'])).toBeUndefined()
  })

  it('offline with a stale null user, it loads the user from the cache before deciding', async () => {
    // The refresh cannot go out; /auth/me/ is answered (by the service worker's
    // cache in the PWA). The stale null must not read as "nobody signed in".
    qc.setQueryData(['me'], null)
    server.use(http.post(`${BASE}/auth/refresh/`, () => HttpResponse.error()))
    const states = []
    const { result } = renderHook(
      () => {
        const auth = useAuth()
        states.push({ loading: auth.loading, user: auth.user })
        return auth
      },
      { wrapper },
    )
    await waitFor(() => expect(result.current.user).toEqual(expect.objectContaining({ username: 'testuser' })))
    expect(states.filter((s) => !s.loading && !s.user)).toEqual([])
  })

  it('keeps the persisted user when it starts offline', async () => {
    qc.setQueryData(['me'], { id: 1, username: 'cached-user', email: 'c@x.com' })
    server.use(
      http.post(`${BASE}/auth/refresh/`, () => HttpResponse.error()),
      http.get(`${BASE}/auth/me/`, () => HttpResponse.error()),
    )
    const { result } = renderHook(() => useAuth(), { wrapper })
    expect(result.current.loading).toBe(false) // shown at once, no waiting on the network
    await waitFor(() => expect(result.current.user).toEqual(expect.objectContaining({ username: 'cached-user' })))
  })

  it('a user restored from the saved cache is not live until it is loaded again (#212)', async () => {
    // Restored: saved before this page started.
    qc.setQueryData(
      ['me'],
      { id: 1, username: 'cached-user', email: 'c@x.com' },
      { updatedAt: performance.timeOrigin - 1 },
    )
    const { result } = renderHook(() => useAuth(), { wrapper })
    expect(result.current.user).toEqual(expect.objectContaining({ username: 'cached-user' }))
    expect(result.current.userIsLive).toBe(false)
    await waitFor(() => expect(result.current.user).toEqual(expect.objectContaining({ username: 'testuser' })))
    expect(result.current.userIsLive).toBe(true)
  })

  // The server is down and the service worker answers with its copy (#250).
  const swCopy = (theme) =>
    server.use(
      http.post(`${BASE}/auth/refresh/`, () => HttpResponse.error()),
      http.get(`${BASE}/auth/me/`, () =>
        HttpResponse.json({ ...mockUser, theme }, { headers: { 'X-From-Cache': 'offline' } }),
      ),
    )

  it('keeps the persisted profile over the older copy of the service worker (#250)', async () => {
    qc.setQueryData(['me'], { ...mockUser, theme: 'dark' }, { updatedAt: performance.timeOrigin - 1 })
    swCopy('light')
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(qc.getQueryState(['me']).status).toBe('error'))
    expect(result.current.user.theme).toBe('dark')
    expect(result.current.userIsLive).toBe(false)
    expect(result.current.loading).toBe(false)
  })

  it('waits for the persisted profile before asking for it (#250)', async () => {
    let restoring = true
    swCopy('light')
    const { result, rerender } = renderHook(() => useAuth(), {
      wrapper: ({ children }) => (
        <IsRestoringProvider value={restoring}>{createWrapper(qc)({ children })}</IsRestoringProvider>
      ),
    })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(qc.getQueryData(['me'])).toBeUndefined()

    await act(async () => {
      qc.setQueryData(['me'], { ...mockUser, theme: 'dark' }, { updatedAt: performance.timeOrigin - 1 })
      restoring = false
      rerender()
    })
    await waitFor(() => expect(qc.getQueryState(['me']).status).toBe('error'))
    expect(result.current.user.theme).toBe('dark')
  })

  it('drops the user when the server ends the session later', async () => {
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.user).not.toBeNull())
    noSession()
    server.use(http.get(`${BASE}/dashboard/`, () => new HttpResponse(null, { status: 401 })))
    setAccessToken('expired')

    await act(async () => {
      await api.get('/dashboard/')
    })

    await waitFor(() => expect(result.current.user).toBeNull())
  })

  it('after a sign-out, a start does not refresh: it retries the revocation instead', async () => {
    localStorage.setItem('nudge_signed_out', '1')
    const calls = []
    server.use(
      http.post(`${BASE}/auth/refresh/`, () => {
        calls.push('refresh')
        return HttpResponse.json({ access: 'should-not' })
      }),
      http.post(`${BASE}/auth/logout/`, () => {
        calls.push('logout')
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(localStorage.getItem('nudge_signed_out')).toBeNull())
    expect(calls).toEqual(['logout'])
    expect(result.current.user).toBeNull()
  })

  it('remains user=null when fetch fails on mount', async () => {
    server.use(http.get(`${BASE}/auth/me/`, () => HttpResponse.error()))
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.user).toBeNull()
  })

  it('remains user=null and captures the status when /auth/me/ returns a non-ok response', async () => {
    server.use(http.get(`${BASE}/auth/me/`, () => new HttpResponse(null, { status: 401 })))
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.user).toBeNull()
    expect(qc.getQueryState(['me']).error).toMatchObject({ status: 401 })
  })

  it('stays user=null when offline and no cached me is available', async () => {
    server.use(http.get(`${BASE}/auth/me/`, () => HttpResponse.error()))
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.user).toBeNull()
  })

  // ── allowSelfSignup (public auth config) ────────────────────────────────

  it('starts allowSelfSignup=null and resolves to the value returned by /auth/config/', async () => {
    server.use(http.get(`${BASE}/auth/config/`, () => HttpResponse.json({ allow_self_signup: true })))
    const { result } = renderHook(() => useAuth(), { wrapper })
    // Null until the first fetch resolves — callers rely on this to
    // render no copy at all while loading.
    expect(result.current.allowSelfSignup).toBeNull()
    await waitFor(() => expect(result.current.allowSelfSignup).toBe(true))
  })

  it('exposes allowSelfSignup=false when the server reports signup disabled', async () => {
    server.use(http.get(`${BASE}/auth/config/`, () => HttpResponse.json({ allow_self_signup: false })))
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.allowSelfSignup).toBe(false))
  })

  it('keeps allowSelfSignup=null when /auth/config/ fails', async () => {
    server.use(http.get(`${BASE}/auth/config/`, () => HttpResponse.error()))
    const { result } = renderHook(() => useAuth(), { wrapper })
    // Wait one frame to let the query settle.
    await waitFor(() => expect(qc.getQueryState(['auth-config']).status).toBe('error'))
    expect(result.current.allowSelfSignup).toBeNull()
  })

  it('keeps allowSelfSignup=null when /auth/config/ returns a non-ok status', async () => {
    // Distinct from the network-error case above: here the fetch
    // resolves but the server replied 5xx. Exercises the `!res.ok`
    // branch inside the queryFn that wraps the error with `err.status`.
    server.use(http.get(`${BASE}/auth/config/`, () => new HttpResponse(null, { status: 500 })))
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(qc.getQueryState(['auth-config']).status).toBe('error'))
    expect(result.current.allowSelfSignup).toBeNull()
    expect(qc.getQueryState(['auth-config']).error).toMatchObject({
      message: 'auth_config_failed',
      status: 500,
    })
  })

  // ── loginStart ──────────────────────────────────────────────────────────

  it('loginStart returns the method on a 200 response', async () => {
    server.use(http.post(`${BASE}/auth/login/start/`, () => HttpResponse.json({ method: 'otp' })))
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))

    let res
    await act(async () => {
      res = await result.current.loginStart('x@y.z')
    })
    expect(res).toEqual({ method: 'otp' })
    // start must NOT touch tokens
    expect(localStorage.getItem('access_token')).toBeNull()
  })

  it.each([
    ['user_not_found', 404],
    ['disposable_email', 400],
    ['method_off', 403],
  ])('loginStart rejects with the reason of the server: %s', async (error, status) => {
    server.use(http.post(`${BASE}/auth/login/start/`, () => HttpResponse.json({ error }, { status })))
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    await expect(result.current.loginStart('x@y.z')).rejects.toMatchObject({ message: error, status })
  })

  it('loginStart rejects with login_start_failed when it gives none', async () => {
    server.use(http.post(`${BASE}/auth/login/start/`, () => new HttpResponse(null, { status: 429 })))
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))

    await expect(
      act(async () => {
        await result.current.loginStart('x@y.z')
      }),
    ).rejects.toThrow('login_start_failed')
  })

  // ── loginVerify ─────────────────────────────────────────────────────────

  it('loginVerify keeps the access token in memory, caches me, and returns is_new', async () => {
    localStorage.setItem('access_token', 'left-behind')
    localStorage.setItem('refresh_token', 'left-behind')
    server.use(
      http.post(`${BASE}/auth/login/verify/`, () =>
        HttpResponse.json({ access: 'a-tok', refresh: 'r-tok', is_new: true }),
      ),
    )
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))

    let res
    await act(async () => {
      res = await result.current.loginVerify('x@y.z', { code: '123456' })
    })
    expect(res).toEqual({ is_new: true })
    // In memory only; the refresh token is the server's cookie (its body copy is ignored).
    expect(getAccessToken()).toBe('a-tok')
    expect(localStorage.getItem('access_token')).toBeNull()
    expect(localStorage.getItem('refresh_token')).toBeNull()
    await waitFor(() => expect(qc.getQueryData(['me'])).toEqual(expect.objectContaining({ email: mockUser.email })))
  })

  it('linkStart and linkAccount: the account of the cookie, then its session', async () => {
    noSession()
    let sent
    server.use(
      http.post(`${BASE}/auth/oidc/link/start/`, () => HttpResponse.json({ email: 'x@y.z', method: 'password' })),
      http.post(`${BASE}/auth/oidc/link/`, async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({ access: 'linked', is_new: false })
      }),
    )
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(await result.current.linkStart()).toEqual({ email: 'x@y.z', method: 'password' })
    await act(() => result.current.linkAccount({ password: 'pw' }))
    expect(sent).toEqual({ password: 'pw' })
    expect(getAccessToken()).toBe('linked')

    server.use(
      http.post(`${BASE}/auth/oidc/link/start/`, () => HttpResponse.json({ error: 'expired' }, { status: 400 })),
    )
    await expect(result.current.linkStart()).rejects.toMatchObject({ message: 'expired', status: 400 })
  })

  it('loginVerify rejects with login_verify_failed on non-2xx', async () => {
    server.use(http.post(`${BASE}/auth/login/verify/`, () => new HttpResponse(null, { status: 400 })))
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))

    let caught
    await act(async () => {
      try {
        await result.current.loginVerify('x@y.z', { code: 'bad' })
      } catch (e) {
        caught = e
      }
    })
    expect(caught).toBeInstanceOf(Error)
    expect(caught.message).toBe('login_verify_failed')
    expect(caught.status).toBe(400)
    expect(localStorage.getItem('access_token')).toBeNull()
  })

  // ── completeProfile ─────────────────────────────────────────────────────

  it('completeProfile patches /auth/me/ and refreshes the cache', async () => {
    const updated = { ...mockUser, first_name: 'Ada', last_name: 'Lovelace' }
    let patchedBody = null
    server.use(
      http.patch(`${BASE}/auth/me/`, async ({ request }) => {
        patchedBody = await request.json()
        return HttpResponse.json(updated)
      }),
    )

    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))

    await act(async () => {
      await result.current.completeProfile('Ada', 'Lovelace')
    })
    expect(patchedBody).toEqual({ first_name: 'Ada', last_name: 'Lovelace' })
    expect(qc.getQueryData(['me'])).toEqual(updated)
  })

  it('completeProfile rejects with complete_profile_failed and keeps the cached user on a non-2xx', async () => {
    server.use(http.patch(`${BASE}/auth/me/`, () => new HttpResponse(null, { status: 400 })))
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.user).not.toBeNull())
    const before = qc.getQueryData(['me'])

    await act(async () => {
      await expect(result.current.completeProfile('Ada', 'Lovelace')).rejects.toThrow('complete_profile_failed')
    })
    expect(qc.getQueryData(['me'])).toEqual(before)
  })

  // ── isNewUser derived flag ──────────────────────────────────────────────

  it('isNewUser is false when first/last name are set', async () => {
    server.use(
      http.get(`${BASE}/auth/me/`, () => HttpResponse.json({ ...mockUser, first_name: 'Ada', last_name: 'Lovelace' })),
    )
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.user).not.toBeNull())
    expect(result.current.isNewUser).toBe(false)
  })

  it('isNewUser is true when first AND last name are absent', async () => {
    // mockUser ships without first_name/last_name — the canonical "fresh
    // signup" shape post-T193.
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.user).not.toBeNull())
    expect(result.current.isNewUser).toBe(true)
  })

  it('isNewUser is false when only one of first/last is set', async () => {
    server.use(
      http.get(`${BASE}/auth/me/`, () => HttpResponse.json({ ...mockUser, first_name: 'Solo', last_name: '' })),
    )
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.user).not.toBeNull())
    expect(result.current.isNewUser).toBe(false)
  })

  // ── logout ──────────────────────────────────────────────────────────────

  it('logout clears storage and user', async () => {
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.user).not.toBeNull())

    await act(async () => {
      await result.current.logout()
    })

    await waitFor(() => expect(result.current.user).toBeNull())
    expect(getAccessToken()).toBeNull()
    expect(localStorage.getItem('refresh_token')).toBeNull()
  })

  it('logout asks the server to revoke the cookie, and forgets the sign-out once it did', async () => {
    let revoked = 0
    server.use(
      http.post(`${BASE}/auth/logout/`, () => {
        revoked += 1
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.user).not.toBeNull())

    await act(async () => {
      await result.current.logout()
    })

    await waitFor(() => expect(revoked).toBe(1))
    await waitFor(() => expect(localStorage.getItem('nudge_signed_out')).toBeNull())
    expect(getAccessToken()).toBeNull()
  })

  it('revokes under the cross-tab refresh lock, so a refresh in another tab lands first', async () => {
    const names = []
    Object.defineProperty(navigator, 'locks', {
      value: { request: (name, task) => (names.push(name), task()) },
      configurable: true,
    })
    try {
      const { result } = renderHook(() => useAuth(), { wrapper })
      await waitFor(() => expect(result.current.user).not.toBeNull())
      names.length = 0
      await act(async () => {
        await result.current.logout()
      })
      await waitFor(() => expect(localStorage.getItem('nudge_signed_out')).toBeNull())
      expect(names).toEqual(['nudge-auth-refresh'])
    } finally {
      delete navigator.locks
    }
  })

  it('logout keeps the sign-out mark when the server refuses the revocation', async () => {
    server.use(http.post(`${BASE}/auth/logout/`, () => new HttpResponse(null, { status: 500 })))
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.user).not.toBeNull())

    await act(async () => {
      await result.current.logout()
    })

    await waitFor(() => expect(result.current.user).toBeNull())
    expect(localStorage.getItem('nudge_signed_out')).toBe('1')
  })

  it('logout still cleans the device when the revocation cannot be sent', async () => {
    await enqueue(queueEntry('k-1'))
    server.use(http.post(`${BASE}/auth/logout/`, () => HttpResponse.error()))
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.user).not.toBeNull())

    await act(async () => {
      await result.current.logout()
    })

    await waitFor(() => expect(result.current.user).toBeNull())
    expect(getAccessToken()).toBeNull()
    // The cookie could not be revoked: the mark stays, so the next start retries
    // the revocation instead of signing the user back in.
    expect(localStorage.getItem('nudge_signed_out')).toBe('1')
    expect(await list()).toEqual([])
  })

  it('logout empties the offline queue', async () => {
    await enqueue(queueEntry('k-1'))
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.user).not.toBeNull())

    await act(async () => {
      await result.current.logout()
    })

    expect(await list()).toEqual([])
  })

  it('knows at once that nobody is signed in with nothing saved and no server', async () => {
    let asked = 0
    server.use(
      http.post(`${BASE}/auth/refresh/`, () => HttpResponse.error()),
      http.get(`${BASE}/auth/me/`, () => {
        asked += 1
        return HttpResponse.error()
      }),
    )
    // With the app's own retries, which take seconds.
    const appClient = new QueryClient({ defaultOptions: queryClient.getDefaultOptions() })
    const { result } = renderHook(() => useAuth(), { wrapper: createWrapper(appClient) })
    await waitFor(() => expect(result.current.loading).toBe(false), { timeout: 900 })
    expect(result.current.user).toBeNull()
    expect(asked).toBeLessThanOrEqual(2)
  })

  // The service worker's copies of the API's answers go with the session.
  describe('API copies of the service worker', () => {
    const copies = { delete: vi.fn() }
    beforeEach(() => {
      copies.delete.mockReset().mockResolvedValue(true)
      vi.stubGlobal('caches', copies)
    })
    afterEach(() => {
      vi.unstubAllGlobals()
      localStorage.removeItem(SIGNED_OUT_KEY)
    })

    const signedIn = async () => {
      const { result } = renderHook(() => useAuth(), { wrapper })
      await waitFor(() => expect(result.current.user).not.toBeNull())
      expect(copies.delete).not.toHaveBeenCalled()
      return result
    }

    it('are dropped by signing out', async () => {
      const result = await signedIn()
      await act(() => result.current.logout())
      expect(copies.delete).toHaveBeenCalledWith('nudge-api-cache')
    })

    it('are dropped when the server ends the session', async () => {
      const result = await signedIn()
      noSession()
      server.use(http.get(`${BASE}/dashboard/`, () => new HttpResponse(null, { status: 401 })))
      await act(() => api.get('/dashboard/'))
      await waitFor(() => expect(result.current.user).toBeNull())
      expect(copies.delete).toHaveBeenCalledWith('nudge-api-cache')
    })

    it('are dropped when another tab signs out', async () => {
      await signedIn()
      act(() => {
        window.dispatchEvent(new StorageEvent('storage', { key: SIGNED_OUT_KEY, newValue: '1' }))
      })
      expect(copies.delete).toHaveBeenCalledWith('nudge-api-cache')
    })

    it('are dropped at start when the last sign-out was left halfway', async () => {
      localStorage.setItem(SIGNED_OUT_KEY, '1')
      const { result } = renderHook(() => useAuth(), { wrapper })
      await waitFor(() => expect(result.current.loading).toBe(false))
      expect(copies.delete).toHaveBeenCalledWith('nudge-api-cache')
    })
  })

  // The server ends the session while the app is open: the next person to sign in on this device
  // finds nothing of the previous one.
  describe('session ended by the server', () => {
    afterEach(() => localStorage.removeItem(ENDED_USER_KEY))

    const endedSession = async () => {
      const { result } = renderHook(() => useAuth(), { wrapper })
      await waitFor(() => expect(result.current.user).not.toBeNull())
      qc.setQueryData(['routines'], [{ id: 7, name: 'Private routine' }])
      await enqueue(queueEntry('mine'))
      noSession()
      server.use(http.get(`${BASE}/dashboard/`, () => new HttpResponse(null, { status: 401 })))
      setAccessToken('expired')
      await act(() => api.get('/dashboard/'))
      await waitFor(() => expect(result.current.user).toBeNull())
      return result
    }

    const signInAs = async (result, me) => {
      server.use(
        http.post(`${BASE}/auth/login/verify/`, () => HttpResponse.json({ access: 'next', is_new: false })),
        http.get(`${BASE}/auth/me/`, () => HttpResponse.json(me)),
      )
      await act(() => result.current.loginVerify('someone@example.com', { password: 'x' }))
      await waitFor(() => expect(result.current.user?.id).toBe(me.id))
    }

    it('drops the cached data and keeps the sign-in options', async () => {
      const result = await endedSession()
      expect(qc.getQueryData(['routines'])).toBeUndefined()
      expect(result.current.allowSelfSignup).not.toBeNull()
    })

    it('drops at sign-in what was written back after the end', async () => {
      const result = await endedSession()
      qc.setQueryData(['routines'], [{ id: 7, name: 'Private routine' }])
      await signInAs(result, { ...mockUser, id: mockUser.id + 1 })
      expect(qc.getQueryData(['routines'])).toBeUndefined()
    })

    // Writes the server receives from the queue.
    const received = () => {
      const paths = []
      server.use(
        http.post(`${BASE}/routines/5/log/`, () => {
          paths.push('log')
          return HttpResponse.json({}, { status: 201 })
        }),
      )
      return paths
    }

    it('sends the queued writes when the same user signs in again', async () => {
      const sent = received()
      const result = await endedSession()
      await signInAs(result, mockUser)
      await waitFor(async () => expect(await list()).toEqual([]))
      expect(sent).toEqual(['log'])
      expect(localStorage.getItem(ENDED_USER_KEY)).toBeNull()
    })

    it('drops the queued writes when someone else signs in', async () => {
      const sent = received()
      const result = await endedSession()
      await signInAs(result, { ...mockUser, id: mockUser.id + 1 })
      await waitFor(() => expect(localStorage.getItem(ENDED_USER_KEY)).toBeNull())
      expect(await list()).toEqual([])
      expect(sent).toEqual([])
    })

    it('stops the notifications of whoever was here when someone else signs in, not of the same user', async () => {
      const { pushManager } = await navigator.serviceWorker.ready
      const unsubscribe = vi.fn().mockResolvedValue(true)
      pushManager.getSubscription.mockResolvedValue({ unsubscribe })
      onTestFinished(() => pushManager.getSubscription.mockResolvedValue(null))
      const result = await endedSession()
      await signInAs(result, mockUser)
      await waitFor(() => expect(localStorage.getItem(ENDED_USER_KEY)).toBeNull())
      expect(unsubscribe).not.toHaveBeenCalled()

      await signInAs(result, { ...mockUser, id: mockUser.id + 1 }) // over the open session
      await waitFor(() => expect(unsubscribe).toHaveBeenCalledOnce())
    })

    it('drops them too when someone else is found signed in at a start', async () => {
      const sent = received()
      localStorage.setItem(ENDED_USER_KEY, String(mockUser.id + 1))
      await enqueue(queueEntry('theirs'))
      renderHook(() => useAuth(), { wrapper })
      await waitFor(() => expect(localStorage.getItem(ENDED_USER_KEY)).toBeNull())
      expect(await list()).toEqual([])
      expect(sent).toEqual([])
    })

    it('ends the session in the other tabs', async () => {
      const { result } = renderHook(() => useAuth(), { wrapper })
      await waitFor(() => expect(result.current.user).not.toBeNull())
      act(() => {
        window.dispatchEvent(new StorageEvent('storage', { key: ENDED_USER_KEY, newValue: '1' }))
      })
      await waitFor(() => expect(result.current.user).toBeNull())
      expect(getAccessToken()).toBeNull()
    })
  })

  it('logout leaves no snapshot of the user in the persisted cache', async () => {
    // The app persists through PersistQueryClientProvider; subscribe the
    // same persister to this client so its writes happen here. Outside a
    // mutation the persister writes at most once per second
    // (query/queryClient.js), so each wait below spans two intervals: one
    // write may have just run, and the next waits a full interval behind it.
    const THROTTLE_MS = 1000
    const unsubscribe = persistQueryClientSubscribe({ queryClient: qc, persister })
    try {
      const { result } = renderHook(() => useAuth(), { wrapper })
      await waitFor(() => expect(result.current.user).not.toBeNull())
      qc.setQueryData(['routines'], [{ id: 7, name: 'Private routine' }])
      await waitFor(async () => expect(JSON.stringify(await persister.restoreClient())).toContain('Private routine'), {
        timeout: 2 * THROTTLE_MS,
      })

      await act(async () => {
        await result.current.logout()
        // A write scheduled during logout lands within the window; read
        // the snapshot only after it.
        await new Promise((resolve) => setTimeout(resolve, 2 * THROTTLE_MS))
      })

      const snapshot = await persister.restoreClient()
      const queries = snapshot?.clientState.queries ?? []
      expect(queries.map((q) => q.queryKey)).not.toContainEqual(['routines'])
      expect(queries.find((q) => q.queryKey[0] === 'me')?.state.data ?? null).toBeNull()
    } finally {
      unsubscribe()
      await persister.removeClient()
    }
  })

  it('logout unregisters the push subscription while still authenticated', async () => {
    const subscription = { endpoint: 'https://push.example.com/sub/9', unsubscribe: vi.fn().mockResolvedValue(true) }
    const { pushManager } = await navigator.serviceWorker.ready
    pushManager.getSubscription.mockResolvedValueOnce(subscription)
    const unsubscribeCalls = []
    server.use(
      http.delete(`${BASE}/push/unsubscribe/`, async ({ request }) => {
        unsubscribeCalls.push({ auth: request.headers.get('Authorization'), body: await request.json() })
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.user).not.toBeNull())

    await act(async () => {
      await result.current.logout()
    })

    expect(unsubscribeCalls).toEqual([
      { auth: 'Bearer new-access', body: { endpoint: 'https://push.example.com/sub/9' } },
    ])
    expect(subscription.unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('logout still signs out when unregistering push fails', async () => {
    const { pushManager } = await navigator.serviceWorker.ready
    pushManager.getSubscription.mockResolvedValueOnce({
      endpoint: 'https://push.example.com/sub/9',
      unsubscribe: vi.fn(),
    })
    server.use(http.delete(`${BASE}/push/unsubscribe/`, () => new HttpResponse(null, { status: 500 })))
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.user).not.toBeNull())

    await act(async () => {
      await result.current.logout()
    })

    expect(result.current.user).toBeNull()
    expect(getAccessToken()).toBeNull()
  })

  it('pendingChangesCount reads the number of queued offline writes', async () => {
    await enqueue(queueEntry('k-1'))
    await enqueue(queueEntry('k-2'))
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))

    await expect(result.current.pendingChangesCount()).resolves.toBe(2)
  })

  // ── public API shape ────────────────────────────────────────────────────

  it.each([
    ['setUp', 'setup', { email: 'a@x.com', new_password: 'p' }],
    ['choosePassword', 'password-link', { uid: '3', token: 't', password: 'p' }],
  ])('%s signs in with what the server answers', async (method, path, payload) => {
    noSession()
    let body
    server.use(
      http.post(`${BASE}/auth/${path}/`, async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ access: 'fresh', is_new: true })
      }),
    )
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => expect(await result.current[method](payload)).toEqual({ is_new: true }))
    expect(body).toEqual(payload)
    expect(getAccessToken()).toBe('fresh')
    expect(result.current.user).not.toBeNull()
  })

  it('a refusal carries the code, the reason and the status', async () => {
    noSession()
    server.use(
      http.post(`${BASE}/auth/password-link/`, () =>
        HttpResponse.json({ error: 'weak_password', detail: 'Too common.' }, { status: 400 }),
      ),
    )
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    await expect(result.current.choosePassword({})).rejects.toMatchObject({
      message: 'weak_password',
      detail: 'Too common.',
      status: 400,
    })
  })

  it('signing in where somebody else was does not send their queued writes', async () => {
    const sent = vi.fn()
    server.use(
      http.post(`${BASE}/auth/password-link/`, () => HttpResponse.json({ access: 'fresh', is_new: false })),
      http.post(`${BASE}/routines/5/log/`, () => {
        sent()
        return HttpResponse.json({}, { status: 201 })
      }),
    )
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.user).not.toBeNull())
    await enqueue(queueEntry('previous'))
    server.use(http.get(`${BASE}/auth/me/`, () => HttpResponse.json({ id: 77, username: 'other' })))
    await act(() => result.current.choosePassword({ uid: '77', token: 't', password: 'p' }))
    await waitFor(async () => expect(await list()).toEqual([]))
    expect(result.current.user.id).toBe(77)
    expect(sent).not.toHaveBeenCalled()
    await waitFor(() => expect(localStorage.getItem(ENDED_USER_KEY)).toBeNull())
  })

  it('knows whether there is an email form, and offers it when the server fails to say', async () => {
    server.use(http.get(`${BASE}/auth/config/`, () => HttpResponse.json({ email_form: false, sso_name: 'NAS' })))
    const first = renderHook(() => useAuth(), { wrapper })
    expect(first.result.current.emailForm).toBeNull()
    await waitFor(() => expect(first.result.current.emailForm).toBe(false))
    first.unmount()
    qc.clear()
    server.use(http.get(`${BASE}/auth/config/`, () => HttpResponse.error()))
    const second = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(second.result.current.emailForm).toBe(true))
  })

  it('useAuth exposes the new context shape', async () => {
    noSession()
    const { result } = renderHook(() => useAuth(), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current).toEqual(
      expect.objectContaining({
        user: null,
        loading: false,
        isNewUser: false,
        loginStart: expect.any(Function),
        loginVerify: expect.any(Function),
        completeProfile: expect.any(Function),
        logout: expect.any(Function),
        pendingChangesCount: expect.any(Function),
      }),
    )
    // Old `login(username, password)` is intentionally gone.
    expect(result.current).not.toHaveProperty('login')
  })
})
