import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { getAccessToken, setAccessToken, SIGNED_OUT_KEY } from '../../api/client'
import { server } from '../../test/mocks/server'
import { markSsoTrip } from '../../utils/sso'
import { AuthProvider, useAuth } from '../AuthContext'

const BASE = 'http://localhost/api'

describe('AuthContext — back from the identity provider', () => {
  let qc
  let calls

  beforeEach(() => {
    // The app's `staleTime` (query/queryClient.js): what was just written counts as fresh.
    qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } })
    calls = []
    server.use(
      http.post(`${BASE}/auth/refresh/`, () => {
        calls.push('refresh')
        return HttpResponse.json({ access: 'sso-access' })
      }),
      http.post(`${BASE}/auth/logout/`, () => {
        calls.push('logout')
        return new HttpResponse(null, { status: 204 })
      }),
    )
  })

  afterEach(() => {
    setAccessToken(null)
    sessionStorage.clear()
    window.history.replaceState(null, '', '/')
  })

  const arriveWith = (result, { marked = true } = {}) => {
    if (marked) markSsoTrip()
    window.history.replaceState({ idx: 3 }, '', `/login?sso=${result}&x=1`)
    return renderHook(() => useAuth(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={qc}>
          <AuthProvider>{children}</AuthProvider>
        </QueryClientProvider>
      ),
    })
  }

  it('«done» picks up the session, even after a sign-out that never reached the server', async () => {
    localStorage.setItem(SIGNED_OUT_KEY, '1')
    const { result } = arriveWith('done')
    expect(result.current.ssoResult).toBe('done')
    await waitFor(() => expect(result.current.ssoResult).toBeNull())
    expect(result.current.user).toEqual(expect.objectContaining({ username: 'testuser' }))
    expect(getAccessToken()).toBe('sso-access')
    expect(calls).toEqual(['refresh']) // a logout would have revoked the new session
    expect(localStorage.getItem(SIGNED_OUT_KEY)).toBeNull()
  })

  it('«done» leaves nothing of whoever was here before', async () => {
    qc.setQueryData(['me'], { id: 99, username: 'before' })
    qc.setQueryData(['routines'], [{ id: 1, name: 'theirs' }])
    const copies = { delete: vi.fn().mockResolvedValue(true) } // the service worker's
    vi.stubGlobal('caches', copies)
    onTestFinished(() => vi.unstubAllGlobals())
    const { result } = arriveWith('done')
    await waitFor(() => expect(result.current.ssoResult).toBeNull())
    expect(result.current.user.username).toBe('testuser')
    expect(qc.getQueryData(['routines'])).toBeUndefined()
    expect(copies.delete).toHaveBeenCalledWith('nudge-api-cache')
  })

  it('«done» with the server gone meanwhile does not bring back whoever was here before', async () => {
    qc.setQueryData(['me'], { id: 99, username: 'before' })
    server.use(
      http.post(`${BASE}/auth/refresh/`, () => HttpResponse.error()),
      http.get(`${BASE}/auth/me/`, () => HttpResponse.error()),
    )
    const { result } = arriveWith('done')
    await waitFor(() => expect(result.current.ssoResult).toBe('failed'))
    expect(result.current.user).toBeNull()
  })

  it('«done» without a session behind it is a failure', async () => {
    server.use(http.post(`${BASE}/auth/refresh/`, () => new HttpResponse(null, { status: 401 })))
    const { result } = arriveWith('done')
    await waitFor(() => expect(result.current.ssoResult).toBe('failed'))
    expect(result.current.user).toBeNull()
  })

  it('«done» in a tab that did not leave is ignored: a link must not undo a sign-out', async () => {
    localStorage.setItem(SIGNED_OUT_KEY, '1')
    const { result } = arriveWith('done', { marked: false })
    expect(result.current.ssoResult).toBeNull()
    await waitFor(() => expect(calls).toEqual(['logout']))
    expect(result.current.user).toBeNull()
  })

  it('is told once: neither the address nor the mark stay, and the rest of the address does', async () => {
    const { result } = arriveWith('denied')
    expect(result.current.ssoResult).toBe('denied')
    expect(window.location.search).toBe('?x=1')
    expect(window.history.state).toEqual({ idx: 3 })
    expect(sessionStorage).toHaveLength(0)
    act(() => result.current.clearSsoResult())
    expect(result.current.ssoResult).toBeNull()
    await waitFor(() => expect(result.current.user).not.toBeNull())
  })

  it('names the provider the server offers', async () => {
    server.use(
      http.get(`${BASE}/auth/config/`, () => HttpResponse.json({ allow_self_signup: false, sso_name: 'Synology' })),
    )
    const { result } = arriveWith('failed')
    expect(result.current.ssoName).toBeNull()
    await waitFor(() => expect(result.current.ssoName).toBe('Synology'))
    await waitFor(() => expect(result.current.user).not.toBeNull())
  })

  it('loginLink sends the code and starts the session', async () => {
    let body
    server.use(
      http.post(`${BASE}/auth/oidc/link/`, async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ access: 'link-access', refresh: 'r', is_new: true })
      }),
      http.post(`${BASE}/auth/refresh/`, () => new HttpResponse(null, { status: 401 })),
    )
    const { result } = arriveWith('code')
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => expect(await result.current.loginLink('123456')).toEqual({ is_new: true }))
    expect(body).toEqual({ code: '123456' })
    expect(getAccessToken()).toBe('link-access')
    expect(result.current.user.username).toBe('testuser')
  })

  it.each([
    ['expired', 400, 'expired'],
    ['approval_pending', 403, 'approval_pending'],
    ['invalid', 400, 'login_verify_failed'],
  ])('loginLink refused with %s', async (error, status, message) => {
    server.use(http.post(`${BASE}/auth/oidc/link/`, () => HttpResponse.json({ error }, { status })))
    const { result } = arriveWith('code')
    await waitFor(() => expect(result.current.user).not.toBeNull())
    await expect(result.current.loginLink('123456')).rejects.toMatchObject({ message, status })
  })

  it('loginStart tells that the account waits for approval', async () => {
    server.use(
      http.post(`${BASE}/auth/login/start/`, () => HttpResponse.json({ error: 'approval_pending' }, { status: 403 })),
    )
    const { result } = arriveWith('failed')
    await waitFor(() => expect(result.current.user).not.toBeNull())
    await expect(result.current.loginStart('ana@example.com')).rejects.toThrow('approval_pending')
  })
})
