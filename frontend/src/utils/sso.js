/** Where the trip to the identity provider starts: a page load, not a request of the app. */
export const SSO_START_URL = '/api/auth/oidc/start/'

const TRIP_KEY = 'nudge_sso_trip'

/** This tab leaves for the provider. */
export function markSsoTrip() {
  sessionStorage.setItem(TRIP_KEY, '1')
}

/**
 * How the trip ended, from `/login?sso=<result>`, or null. `done` counts only
 * in the tab that left: a link from elsewhere must not undo a sign-out.
 */
export function readSsoResult() {
  const result = new URLSearchParams(window.location.search).get('sso')
  if (result === 'done' && !sessionStorage.getItem(TRIP_KEY)) return null
  return result
}

/** So that a reload does not tell the same result again. */
export function forgetSsoTrip() {
  sessionStorage.removeItem(TRIP_KEY)
  const url = new URL(window.location.href)
  if (!url.searchParams.has('sso')) return
  url.searchParams.delete('sso')
  window.history.replaceState(window.history.state, '', url)
}
