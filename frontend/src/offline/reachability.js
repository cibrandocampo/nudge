/**
 * Observable "can we reach the backend right now?" signal.
 *
 * The source of truth is NOT `navigator.onLine` — captive portals, hotel
 * WiFi, a crashed backend and a broken VPN all report `onLine: true` while
 * being unable to reach the API. Instead:
 *
 * - Every real `api.*` call updates this state: OfflineError -> false,
 *   any HTTP response (other than gateway errors) -> true. See `api/client.js`.
 * - Gateway-level errors (502/503/504) call `noteServerError()` from
 *   `api/client.js`. A threshold of `SERVER_ERROR_THRESHOLD` consecutive
 *   hits without a 2xx in between is required to flip to `false`, which
 *   prevents banner flicker during fast upstream restarts.
 * - While the state is `false`, a poll to `/api/health/` runs every
 *   `HEALTH_POLL_INTERVAL_MS`. As soon as it returns 2xx, we flip back to
 *   `true` and fire `forceSync()` so the queue drains without waiting for
 *   the next user interaction.
 *
 * The poll uses a raw `fetch` (NOT the project's `api` client) so its
 * success/failure does not recursively update the same state.
 */

import { forceSync } from './sync'
import { FROM_CACHE_HEADER } from '../swCacheFallback'

export const HEALTH_POLL_INTERVAL_MS = 20_000
export const SERVER_ERROR_THRESHOLD = 2

// Same origin, as the API client (VITE_API_BASE_URL is deprecated and ignored).
const HEALTH_URL = '/api/health/'

/**
 * Read the poll interval, letting tests override it via
 * `window.__NUDGE_REACHABILITY_POLL_MS__` (T068). Production leaves it
 * undefined and the default 20s interval kicks in.
 */
function getPollIntervalMs() {
  if (typeof window !== 'undefined' && typeof window.__NUDGE_REACHABILITY_POLL_MS__ === 'number') {
    return window.__NUDGE_REACHABILITY_POLL_MS__
  }
  return HEALTH_POLL_INTERVAL_MS
}

// Initialise from the native network signal so a page that boots while the
// browser already reports offline starts with the banner visible instead
// of waiting on the first failed api call.
let reachable = typeof navigator !== 'undefined' ? navigator.onLine : true
const listeners = new Set()
let pollTimer = null
// Counter of consecutive gateway-level errors (502/503/504) observed by
// the api client. Reset on any successful flip to `true`. The flip to
// `false` only happens after `SERVER_ERROR_THRESHOLD` hits.
let consecutiveServerErrors = 0
// Timestamp (ms epoch) of the last `setReachable(true)` observation —
// the freshest moment we know the backend was reachable. Surfaced by
// `OfflineBanner` as a "Last sync hace X" hint when offline. Stays
// non-null after the flip to false on purpose: we want to show "the
// last time we were online" precisely when we are not online any more.
let lastReachableAt = null

// The native `offline` event is a lower-bound signal: when it fires the
// browser knows there is no network at all, which is strictly worse than
// "backend not responding". Fold it into the same reachable flag so the
// banner appears even when the Service Worker is able to serve cached
// reads. We deliberately DO NOT handle `online`: coming back to network
// does not prove the backend is up, so let the health poll (started by
// setReachable(false)) verify it.
if (typeof window !== 'undefined') {
  window.addEventListener('offline', () => setReachable(false))
}

function notify() {
  for (const listener of listeners) {
    try {
      listener()
    } catch {
      // A broken listener must not prevent others from being notified.
    }
  }
}

export function getReachable() {
  return reachable
}

export function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

async function probeHealth() {
  try {
    const res = await fetch(HEALTH_URL, { method: 'GET', cache: 'no-store' })
    // The service worker answers /api/health/ from its cache when the server
    // is down (marked X-From-Cache, see swCacheFallback.js): not a live server.
    if (res.ok && !res.headers.get(FROM_CACHE_HEADER)) {
      // The poll is our authoritative reconnection signal: drain the
      // queue in addition to flipping the state. Passive observations
      // from `api/client` only flip state — they can't trigger a drain
      // because the in-flight user action is already doing the work.
      setReachable(true)
      void forceSync()
    }
  } catch {
    // Still unreachable — keep polling.
  }
}

function startPoll() {
  if (pollTimer !== null) return
  pollTimer = setInterval(probeHealth, getPollIntervalMs())
}

function stopPoll() {
  if (pollTimer === null) return
  clearInterval(pollTimer)
  pollTimer = null
}

export function setReachable(value) {
  // Dev-only E2E lock: when tests need to force a stable reachability
  // state they set `window.__NUDGE_REACHABILITY_LOCK__ = true` so
  // subsequent passive observations (SW-cached 200s, health poll
  // success, api-client success paths) can't flip the state back. No
  // effect in production — the global simply isn't set.
  if (typeof window !== 'undefined' && window.__NUDGE_REACHABILITY_LOCK__ === true) {
    return
  }
  // Cannot be reachable while the browser itself reports offline — the
  // Service Worker can serve cached 200s and make callers believe the
  // backend is up. Reject the flip; the native `online` event + health
  // poll will flip it back the moment the network recovers.
  if (value === true && typeof navigator !== 'undefined' && navigator.onLine === false) {
    return
  }
  const next = Boolean(value)
  // Always reset the gateway-error counter on a "reachable" signal so a
  // single 2xx between two 5xx hits prevents a spurious flip later.
  // Doing it before the idempotency guard keeps the reset working even
  // when the state is already `true`. Same for ``lastReachableAt`` — we
  // want every successful observation to bump the timestamp, not only
  // the false→true transition.
  if (next === true) {
    consecutiveServerErrors = 0
    lastReachableAt = Date.now()
  }
  if (next === reachable) return
  reachable = next
  if (reachable) {
    stopPoll()
  } else {
    startPoll()
  }
  notify()
}

/**
 * Called by `api/client.js` when a fetch resolves with 502/503/504
 * (proxy reached us but the upstream is not responding). Increments a
 * counter; only flips to unreachable after `SERVER_ERROR_THRESHOLD`
 * consecutive hits without a 2xx in between. The threshold prevents the
 * offline banner from flickering during fast upstream restarts.
 */
/**
 * Returns the ms-epoch of the last `setReachable(true)` observation, or
 * `null` when the page hasn't seen a successful API response yet (cold
 * start offline). Used by `OfflineBanner` to render the "last sync hace X"
 * hint without each consumer needing its own subscription.
 */
export function getLastReachableAt() {
  return lastReachableAt
}

export function noteServerError() {
  consecutiveServerErrors += 1
  if (consecutiveServerErrors >= SERVER_ERROR_THRESHOLD) {
    setReachable(false)
  }
}

export function __resetForTests() {
  stopPoll()
  listeners.clear()
  reachable = true
  consecutiveServerErrors = 0
  lastReachableAt = null
}

// Expose a setter on `window` in dev or when a preview build was made for
// E2E (VITE_E2E_MODE=true). Playwright helpers use it to force the
// reachability flag without waiting on a poll or simulating fetch failures.
// Stripped in regular production builds — both `import.meta.env.DEV` and
// the flag resolve to falsy so Rollup eliminates the dead branch.
if (typeof window !== 'undefined' && (import.meta.env.DEV || import.meta.env.VITE_E2E_MODE === 'true')) {
  window.__NUDGE_REACHABILITY_SET__ = setReachable
}
