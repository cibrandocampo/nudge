import { createContext, useContext, useEffect, useState } from 'react'
import { useIsRestoring, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  api,
  BASE_URL,
  dropLegacySession,
  ENDED_USER_KEY,
  endLocalSession,
  onSessionEnd,
  refreshSession,
  refreshSettled,
  sessionEpoch,
  SessionEndedError,
  setAccessToken,
  SIGNED_OUT_KEY,
  withRefreshLock,
} from '../api/client'
import { OfflineError } from '../api/errors'
import { FROM_CACHE_HEADER } from '../swCacheFallback'
import { clear as clearQueue, list as listQueue } from '../offline/queue'
import { forceSync } from '../offline/sync'
import { persister } from '../query/queryClient'
import { clearApiCache } from '../swCacheFallback'
import { forgetPushSubscription, unsubscribeFromPush } from '../utils/push'
import { forgetSsoTrip, readSsoResult } from '../utils/sso'

export const AuthContext = createContext(null)

async function fetchMe({ client, queryKey }) {
  const res = await api.get('/auth/me/').catch((err) => {
    // Nothing saved and no server: nobody is signed in as far as this device can tell. Retrying
    // only holds the login screen back; the query runs again when the server answers.
    if (err instanceof OfflineError && !client.getQueryData(queryKey)) err.noRetry = true
    throw err
  })
  if (!res.ok) {
    const err = new Error(`GET /auth/me/ failed (${res.status})`)
    err.status = res.status
    throw err
  }
  // The service worker's copy is from the last time the server was asked: a profile saved on this
  // device since then is newer. A failed fetch keeps that one; the copy is only for a device with
  // none (#250).
  if (res.headers.get(FROM_CACHE_HEADER) && client.getQueryData(queryKey)) {
    const err = new Error('GET /auth/me/ answered from the service worker cache')
    err.fromCache = true
    throw err
  }
  return res.json()
}

// Under the refresh lock: a refresh another tab has on its way lands first, so
// the revocation carries the newest cookie and no rotated one outlives it.
function revokeOnServer() {
  return withRefreshLock(() =>
    fetch(`${BASE_URL}/auth/logout/`, { method: 'POST', credentials: 'same-origin', keepalive: true }).then((res) => {
      if (res.ok) localStorage.removeItem(SIGNED_OUT_KEY)
    }),
  ).catch(() => {})
}

// Drops the user's data from memory and from the persisted snapshot. The two
// queries this provider observes stay: removing one would strand its observer.
const KEPT_QUERIES = new Set(['me', 'auth-config'])
function dropUserQueries(queryClient) {
  // First: it cancels a save still waiting, and the removal asks for a new one.
  const removed = persister.removeClient()
  queryClient.removeQueries({ predicate: (query) => !KEPT_QUERIES.has(query.queryKey[0]) })
  return removed
}

// Somebody signs in where a person already was: that person's writes still queued
// are theirs (see `claimQueue`), and their other tabs end too.
function endPreviousUser(queryClient) {
  const previous = queryClient.getQueryData(['me'])
  if (previous) localStorage.setItem(ENDED_USER_KEY, String(previous.id))
  endLocalSession()
  clearApiCache()
  queryClient.setQueryData(['me'], null)
}

// Source of truth for the authenticated user. Reads from the TanStack
// Query cache key ['me']; any mutation that writes or invalidates that
// key is automatically reflected here — do not recreate a standalone
// `useMe` hook.
export function AuthProvider({ children }) {
  const queryClient = useQueryClient()
  // checking: the boot refresh is on its way; active: there is a session (or,
  // offline, the persisted user stands in for it); none: signed out.
  const [session, setSession] = useState('checking')
  const restoring = useIsRestoring()
  // How a trip to the identity provider ended, until the login screen has told
  // it. `done` stays while the session it left in the cookie is picked up.
  const [arrival] = useState(readSsoResult)
  const [ssoResult, setSsoResult] = useState(arrival)
  useEffect(forgetSsoTrip, [])

  // The server ended the session (refresh refused with 401): drop the user and
  // their data; ProtectedRoute sends them to the login screen. The queued writes
  // stay, for the same user signing in again (below).
  useEffect(() => {
    onSessionEnd(() => {
      const me = queryClient.getQueryData(['me'])
      if (me) localStorage.setItem(ENDED_USER_KEY, String(me.id))
      clearApiCache()
      queryClient.setQueryData(['me'], null)
      setSession('none')
      dropUserQueries(queryClient)
    })
  }, [queryClient])

  // The session ended in another tab, by signing out or by the server: end it
  // here too, and drop what this tab holds in memory (the other tab already
  // emptied the persisted snapshot; this one must not write the user's data
  // back).
  useEffect(() => {
    const onStorage = (event) => {
      if (![SIGNED_OUT_KEY, ENDED_USER_KEY].includes(event.key) || !event.newValue) return
      endLocalSession()
      clearApiCache()
      queryClient.setQueryData(['me'], null)
      setSession('none')
      queryClient.clear()
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [queryClient])

  // The access token is not stored anywhere: every start asks for one with the
  // refresh cookie (or hands over a pre-cookie session once). Offline or on a
  // temporary server error the persisted user stays, as before, and the first
  // request that reaches the server refreshes through its 401.
  useEffect(() => {
    // The persisted user first: `fetchMe` needs to know whether there is one.
    if (restoring) return
    const fromSso = arrival === 'done'
    if (fromSso) {
      // A new session, whoever was here before. Before the check below, which
      // would revoke it.
      endPreviousUser(queryClient)
      localStorage.removeItem(SIGNED_OUT_KEY)
      dropLegacySession()
      dropUserQueries(queryClient)
    }
    if (localStorage.getItem(SIGNED_OUT_KEY)) {
      clearApiCache()
      revokeOnServer()
      setSession('none')
      return
    }
    // The user is loaded before the session counts as active: a persisted
    // `me` may be the null a previous session end left, and it must not pass
    // for "nobody is signed in" (ProtectedRoute would send them to /login).
    // A sign-out while this runs bumps the epoch: then nothing here may
    // reactivate the session.
    const startEpoch = sessionEpoch()
    const activate = () => {
      if (sessionEpoch() === startEpoch) setSession('active')
    }
    // Offline too: the service worker answers /auth/me/ from its cache, which
    // is how the PWA reopened with no network before the token left storage.
    // `networkMode: 'always'`: the boot must not wait for the server to answer
    // (offline/reachability.js pauses the other queries while it does not).
    const loadMe = () =>
      queryClient
        // The null just written above is not an answer: ask.
        .fetchQuery({ queryKey: ['me'], queryFn: fetchMe, networkMode: 'always', ...(fromSso && { staleTime: 0 }) })
        .catch(() => {})
    refreshSession()
      .then(loadMe)
      .then(activate)
      .catch((err) => {
        if (!(err instanceof SessionEndedError)) return loadMe().then(activate)
      })
      .then(() => {
        if (fromSso) setSsoResult(queryClient.getQueryData(['me']) ? null : 'failed')
      })
  }, [queryClient, restoring, arrival])

  const query = useQuery({ queryKey: ['me'], queryFn: fetchMe, enabled: session === 'active', networkMode: 'always' })

  // Public, unauthenticated server-side feature flags. They say
  // which ways in /login shows. Inherits the global `staleTime: 30_000`
  // (see query/queryClient.js): the persisted snapshot in IndexedDB is
  // always older than 30 s on a fresh page load, so the query refetches
  // and picks up server-side flips after a restart without needing to
  // clear the cache by hand.
  const configQuery = useQuery({
    queryKey: ['auth-config'],
    queryFn: async () => {
      const res = await fetch(`${BASE_URL}/auth/config/`)
      if (!res.ok) {
        const err = new Error('auth_config_failed')
        err.status = res.status
        throw err
      }
      return res.json()
    },
  })
  // `null` until the first fetch resolves so callers can render no
  // copy at all while loading instead of flickering between the two
  // alternatives.
  const allowSelfSignup = configQuery.data?.allow_self_signup ?? null
  // Whether signing in starts with an email. Unknown until the server answers;
  // if it fails to, the form is there all the same.
  const emailForm = configQuery.data?.email_form ?? (configQuery.failureCount > 0 ? true : null)
  // The identity provider's name, or null when there is none to sign in with.
  const ssoName = configQuery.data?.sso_name ?? null

  // `data` survives a failed refetch when the persister rehydrated it
  // from IndexedDB, so reopening the PWA offline still exposes the last
  // known user without a /login redirect.
  const user = query.data ?? null
  // While the boot refresh runs, a persisted user is shown at once (offline
  // first); only a device with nothing persisted waits.
  const loading = session === 'checking' ? !query.data : session === 'active' && query.isPending
  // Derived from the canonical `me` payload. Frontend gates the
  // onboarding step on this; backend never persists a separate
  // `is_new` flag (the verify endpoint returns it as a convenience).
  const isNewUser = Boolean(user) && !user.first_name && !user.last_name
  // The user was loaded during this page's life (server, login, a saved profile), not restored
  // from the persisted cache: that copy comes from this device and can be up to a save behind
  // what it applied last (#212).
  const userIsLive = Boolean(user) && query.dataUpdatedAt >= performance.timeOrigin

  // The first user known after the server ended a session, by signing in or at
  // a start: the queued writes go out if they are theirs and are dropped if
  // not, and the push subscription too. Until then the queue sends nothing (offline/sync.js).
  const userId = session === 'active' ? user?.id : undefined
  useEffect(() => {
    const endedUser = localStorage.getItem(ENDED_USER_KEY)
    if (userId === undefined || !endedUser) return
    const claimQueue = async () => {
      if (endedUser !== String(userId)) {
        forgetPushSubscription().catch(() => {}) // not awaited: the service worker may take its time
        await clearQueue()
      }
      localStorage.removeItem(ENDED_USER_KEY)
      await forceSync()
    }
    claimQueue().catch(() => {})
  }, [userId])

  // What the server answered instead of what was asked: its code as the message.
  const refusal = async (res, fallback) => {
    const { error, detail } = await res.json().catch(() => ({}))
    return Object.assign(new Error(error ?? fallback), { status: res.status, detail })
  }

  // Step 1 of the email form. Returns `{ method: 'otp' | 'password' | 'sso' }`, how
  // that account signs in, or throws why it cannot: `user_not_found`,
  // `disposable_email`, `approval_pending`, `method_off` or `not_activated`.
  const loginStart = async (email) => {
    const res = await fetch(`${BASE_URL}/auth/login/start/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    })
    if (!res.ok) throw await refusal(res, 'login_start_failed')
    return res.json()
  }

  // The account to link to the identity the person came back with, which travels in
  // a cookie: `{ email, method: 'otp' | 'password' }`. Throws `expired` without one.
  const linkStart = async () => {
    const res = await fetch(`${BASE_URL}/auth/oidc/link/start/`, { method: 'POST' })
    if (!res.ok) throw await refusal(res, 'link_start_failed')
    return res.json()
  }

  // `{ code }` or `{ password }`: from now on that account signs in with the provider.
  const linkAccount = (payload) => signInWith('/auth/oidc/link/', payload)

  // Step 2. `payload` is either `{ code }` (OTP user) or `{ password }`
  // (password user). On success persists tokens, primes the `me` cache,
  // and resolves with `{ is_new }` so the caller can route to the
  // onboarding step when appropriate. Throws `approval_pending` when a new account
  // has to wait for an administrator, and `setup_required` for the first
  // administrator, who goes on with `setUp`.
  const loginVerify = (email, payload) => signInWith('/auth/login/verify/', { email, ...payload })

  // The first administrator's details and password, with those of `.env`.
  const setUp = (payload) => signInWith('/auth/setup/', payload)

  // `{ uid, token, password }`, from the link of the email.
  const choosePassword = (payload) => signInWith('/auth/password-link/', payload)

  const signInWith = async (path, payload) => {
    const res = await fetch(`${BASE_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    if (!res.ok) throw await refusal(res, 'login_verify_failed')
    // The refresh token arrives as an httpOnly cookie; the body's copy (kept
    // for installed PWAs a version behind) is ignored.
    const { access, is_new } = await res.json()
    if (queryClient.getQueryData(['me'])) {
      await refreshSettled() // one on its way would bring the previous session back
      endPreviousUser(queryClient)
    }
    // Whatever a session the server ended left or wrote back late (a rollback).
    await dropUserQueries(queryClient)
    setAccessToken(access)
    localStorage.removeItem(SIGNED_OUT_KEY)
    dropLegacySession() // a pre-cookie session left behind must not linger
    setSession('active')
    const me = await api.get('/auth/me/').then((r) => r.json())
    queryClient.setQueryData(['me'], me)
    return { is_new }
  }

  // Onboarding step. PATCHes /auth/me/ with first/last name and
  // refreshes the cache so `isNewUser` flips to false immediately.
  const completeProfile = async (first_name, last_name) => {
    const res = await api.patch('/auth/me/', { first_name, last_name })
    if (!res.ok) throw new Error('complete_profile_failed')
    const updated = await res.json()
    queryClient.setQueryData(['me'], updated)
  }

  // How many offline writes would be lost by signing out now. Read from the
  // queue at the moment of asking, never from a cached count.
  const pendingChangesCount = async () => (await listQueue()).length

  // Leaves the device without the user's data: tokens, offline queue, and
  // the query cache both in memory and in IndexedDB, and the service worker's
  // copies of the API's answers. Device preferences (scanner camera, collapsed
  // inventory groups) live in localStorage under their own keys and stay.
  // Callers navigate to /login afterwards.
  const logout = async () => {
    // Still authenticated: the backend call needs the token.
    await unsubscribeFromPush().catch(() => {})
    // The mark first (other tabs end their session on seeing it, and no tab
    // refreshes while it is set), then this tab's session: a refresh still on
    // its way is discarded when it lands.
    localStorage.setItem(SIGNED_OUT_KEY, '1')
    endLocalSession()
    setSession('none')
    // Before anything that may wait: closing the app halfway must not leave them.
    await clearApiCache()
    // A refresh in flight rotates the cookie: wait for it, so the revocation
    // carries the newest cookie and the rotated one does not outlive the
    // sign-out. Then revoke on the server, which also clears the cookie. A plain
    // `fetch`: `api` would retry a 401. Not awaited, and `keepalive` so it
    // survives the navigation; offline, the mark keeps the user signed out until
    // a later start gets the revocation through.
    await refreshSettled()
    revokeOnServer()
    // Null before any cache removal, so the active observer sees user=null
    // this render while its query still exists. Removing the query first
    // (clear / removeQueries) would leave the observer on a destroyed Query
    // that never reports the change, and — because the re-render that flips
    // `enabled` to false hasn't run yet — a fresh one would refetch the old
    // session.
    queryClient.setQueryData(['me'], null)
    // Otherwise the next user on this device would replay these writes
    // with their own token.
    await clearQueue()
    localStorage.removeItem(ENDED_USER_KEY)
    // Memory first, then the persisted snapshot: the persister writes on
    // every cache change, so removing the snapshot before clearing would
    // let that write bring it back with the old data. `removeClient` also
    // cancels a save still waiting (query/queryClient.js).
    queryClient.clear()
    await persister.removeClient()
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        userIsLive,
        loading,
        isNewUser,
        emailForm,
        allowSelfSignup,
        ssoName,
        ssoResult,
        clearSsoResult: () => setSsoResult(null),
        loginStart,
        loginVerify,
        linkStart,
        linkAccount,
        setUp,
        choosePassword,
        completeProfile,
        logout,
        pendingChangesCount,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
