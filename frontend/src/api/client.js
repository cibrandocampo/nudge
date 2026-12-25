import { publishRemoteVersion } from '../contexts/appVersionBridge'
import { noteServerError, setReachable } from '../offline/reachability'
import { FROM_CACHE_GATEWAY, FROM_CACHE_HEADER, FROM_CACHE_OFFLINE } from '../swCacheFallback'
import { ConflictError, OfflineError } from './errors'
import { randomUuid } from '../utils/uuid'

// Same origin only: the refresh token is an httpOnly cookie scoped to
// /api/auth/ (S1 phase 2). VITE_API_BASE_URL is deprecated and ignored.
const BASE_URL = '/api'

const MUTATION_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE'])

// The session before T082 lived in localStorage. An installed PWA that updates
// with one still there hands its refresh token over once, in the body; the
// answer sets the cookie and both keys are removed. TODO(v2.11): drop it.
const LEGACY_ACCESS = 'access_token'
const LEGACY_REFRESH = 'refresh_token'
const REFRESH_TIMEOUT_MS = 15_000
// Set when the user signs out, kept until the server has revoked the refresh
// cookie (JavaScript cannot delete an httpOnly cookie). While it is set no tab
// refreshes, and other tabs end their session on seeing it (storage event).
export const SIGNED_OUT_KEY = 'nudge_signed_out'
// Set when the server ends the session, to the id of its user, and kept until
// someone signs in (AuthProvider). Other tabs end their session on seeing it
// (storage event), and while it is set the offline queue sends nothing: its
// writes are that user's.
export const ENDED_USER_KEY = 'nudge_session_ended'

// The access token lives in this module's memory only: never in storage, so a
// script injected into the page cannot read a token that outlives the page.
let accessToken = null
let refreshing = null
// Bumped when this tab's session ends (sign-out, here or in another tab, or the
// server refusing the refresh): a refresh that started before must not bring the
// session back, nor a request be sent again with the next one.
let epoch = 0
let sessionEndHandler = () => {}

export const getAccessToken = () => accessToken
export const setAccessToken = (token) => {
  accessToken = token
}
// Set by AuthProvider: what to do when the server says the session is over.
export const onSessionEnd = (handler) => {
  sessionEndHandler = handler
}

export const sessionEpoch = () => epoch

/** Ends the session in this tab; a refresh in flight is discarded. */
export function endLocalSession() {
  epoch += 1
  accessToken = null
}

/** Resolves once no refresh is running, whatever its outcome. */
export const refreshSettled = () =>
  refreshing
    ? refreshing.then(
        () => {},
        () => {},
      )
    : Promise.resolve()

/** The refresh was refused with 401: the session is over. */
export class SessionEndedError extends Error {
  constructor() {
    super('session_ended')
    this.name = 'SessionEndedError'
  }
}

/** A temporary refresh failure (429, 500): the session stays. */
export class RefreshFailedError extends Error {
  constructor(status) {
    super(`Refresh failed (${status})`)
    this.name = 'RefreshFailedError'
    this.status = status
  }
}

export function dropLegacySession() {
  localStorage.removeItem(LEGACY_ACCESS)
  localStorage.removeItem(LEGACY_REFRESH)
}

async function refreshOnce() {
  const startEpoch = epoch
  if (localStorage.getItem(SIGNED_OUT_KEY)) throw new SessionEndedError()
  const legacy = localStorage.getItem(LEGACY_REFRESH)
  let res
  try {
    res = await fetch(`${BASE_URL}/auth/refresh/`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(legacy ? { refresh: legacy } : {}),
      // A reload mid-refresh must not lose the rotated cookie: the request
      // outlives the page and the browser still stores its Set-Cookie.
      keepalive: true,
      // A hung refresh would hold the cross-tab lock: give up, as if offline.
      signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
    })
  } catch (err) {
    setReachable(false)
    throw new OfflineError(err)
  }
  if (res.status === 502 || res.status === 503 || res.status === 504) {
    noteServerError()
    throw new OfflineError(new Error(`Gateway ${res.status}`))
  }
  if (res.ok) {
    const { access } = await res.json()
    // Signed out while it was on its way: do not bring the session back.
    if (epoch !== startEpoch) throw new SessionEndedError()
    accessToken = access
    dropLegacySession()
    return access
  }
  if (res.status === 401) {
    endLocalSession()
    dropLegacySession()
    throw new SessionEndedError()
  }
  // A 429 or a 500: a temporary failure, the session stays.
  throw new RefreshFailedError(res.status)
}

// One refresh at a time: shared by the requests of this tab and, where the
// browser has Web Locks, serialised across tabs (the second tab then sends the
// cookie the first one just received). Only a 401 ends the session.
// The cross-tab lock every refresh, and the sign-out's revocation, run under.
export function withRefreshLock(task) {
  const locks = globalThis.navigator?.locks
  return locks ? locks.request('nudge-auth-refresh', task) : task()
}

export function refreshSession() {
  if (!refreshing) {
    const run = withRefreshLock(refreshOnce)
    refreshing = run
      .catch((err) => {
        if (err instanceof SessionEndedError) sessionEndHandler()
        throw err
      })
      .finally(() => {
        refreshing = null
      })
  }
  return refreshing
}

async function request(path, options = {}, retry = true) {
  const method = (options.method || 'GET').toUpperCase()
  const token = accessToken
  const startEpoch = epoch

  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...options.headers,
  }

  // Idempotency-Key is pre-generated by the mutation helpers (post/patch/
  // delete) and passed via `options.idempotencyKey` so a retry after a 401
  // token refresh re-sends the SAME key — guaranteed at-most-once semantics.
  if (MUTATION_METHODS.has(method) && options.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey
  }

  // Optimistic concurrency: when the caller knows the `updated_at` it read
  // from the server, pass it as `options.ifUnmodifiedSince` and we translate
  // to the HTTP-date header the backend's OptimisticLockingMixin expects.
  if ((method === 'PATCH' || method === 'DELETE' || method === 'PUT') && options.ifUnmodifiedSince) {
    headers['If-Unmodified-Since'] = new Date(options.ifUnmodifiedSince).toUTCString()
  }

  // Strip the client-only options before forwarding to fetch so they don't
  // leak into RequestInit.
  const { idempotencyKey: _k, ifUnmodifiedSince: _s, ...fetchOptions } = options

  let res
  try {
    res = await fetch(`${BASE_URL}${path}`, {
      ...fetchOptions,
      method,
      headers,
    })
  } catch (err) {
    // `fetch` rejects for three reasons: a genuine network failure, a
    // CORS violation, or an explicit `AbortController.abort()` by the
    // caller. Keep the two cases separate:
    //   - `AbortError` means the caller (typically the sync worker, T065)
    //     cancelled on purpose — re-throw verbatim so they can react.
    //   - Anything else is treated as offline: flip the reachability
    //     signal (boots the health poll, T057) and wrap in OfflineError
    //     so the offline queue can enqueue the mutation.
    if (err?.name === 'AbortError') throw err
    setReachable(false)
    throw new OfflineError(err)
  }
  // Gateway-level errors mean the proxy reached us but the upstream
  // (Django container) is not responding. Treat this as offline so the
  // existing infrastructure (banner, queue, SW cache fallback) kicks in.
  // `noteServerError()` only flips reachability after SERVER_ERROR_THRESHOLD
  // consecutive hits without a 2xx — prevents banner flicker during fast
  // upstream restarts. 500 is intentionally NOT in this set: it usually
  // signals a bug on a single endpoint, not "everything is down".
  if (res.status === 502 || res.status === 503 || res.status === 504) {
    noteServerError()
    throw new OfflineError(new Error(`Gateway ${res.status}`))
  }
  // Any other HTTP response (2xx, 3xx, 4xx, 500) proves the backend
  // itself is reachable and answering — unless the service worker served
  // it from its cache (X-From-Cache, see swCacheFallback.js). A cached
  // read is the last copy, not an answer: counting it as "reachable" made
  // the offline state flicker and re-offered online-only prompts (UX-044).
  // Only a network response or the health poll flip back to reachable.
  const servedFrom = res.headers?.get?.(FROM_CACHE_HEADER)
  if (servedFrom === FROM_CACHE_OFFLINE) setReachable(false)
  else if (servedFrom === FROM_CACHE_GATEWAY) noteServerError()
  else setReachable(true)

  // Surface the backend's version (X-App-Version, set by the
  // AppVersionHeaderMiddleware) to the AppVersionProvider via the
  // imperative bridge. The provider compares it to VITE_APP_VERSION
  // and the AutoUpdater triggers a silent reload on the next safe
  // navigation when they diverge. Header is absent in tests that
  // don't emit it — silently skip in that case.
  //
  // Skip when the service worker served the response from its cache
  // (X-From-Cache, either marker): the cached X-App-Version may belong
  // to a previous deploy, and feeding it to the AppVersionProvider
  // would trigger a spurious forceReload() during a backend outage.
  if (!servedFrom) {
    const remoteVersion = res.headers?.get?.('X-App-Version')
    if (remoteVersion) publishRemoteVersion(remoteVersion)
  }

  // An expired or missing access token: refresh once through the cookie and
  // resend. If the session is over, AuthProvider's handler takes the user to
  // the login screen and the caller gets this 401; an offline or temporary
  // refresh failure propagates and the session stays.
  if (res.status === 401 && retry) {
    // Its session is over, and whoever signed in since is not its user.
    if (epoch !== startEpoch) return res
    try {
      await refreshSession()
    } catch (err) {
      if (err instanceof SessionEndedError) return res
      throw err
    }
    return request(path, options, false)
  }

  if (res.status === 412) {
    const body = await res.json().catch(() => ({}))
    throw new ConflictError(body?.current)
  }

  return res
}

function makeMutationOptions(method, body, opts) {
  const idempotencyKey = opts.idempotencyKey ?? opts.headers?.['Idempotency-Key'] ?? randomUuid()
  return {
    ...opts,
    method,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    idempotencyKey,
  }
}

export const api = {
  get: (path, opts = {}) => request(path, { ...opts, method: 'GET' }),
  post: (path, body, opts = {}) => request(path, makeMutationOptions('POST', body, opts)),
  patch: (path, body, opts = {}) => request(path, makeMutationOptions('PATCH', body, opts)),
  put: (path, body, opts = {}) => request(path, makeMutationOptions('PUT', body, opts)),
  delete: (path, body, opts = {}) => request(path, makeMutationOptions('DELETE', body, opts)),
}

export { BASE_URL }
