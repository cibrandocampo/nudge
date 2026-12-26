import { describe, expect, it } from 'vitest'
import { isCacheableApiRequest, notificationTargetUrl } from '../swRouting'

describe('notificationTargetUrl', () => {
  it('opens a routine, as before', () => {
    expect(notificationTargetUrl({ routine_id: 5 })).toBe('/routines/5')
  })

  it('marks a routine done from its action, as before', () => {
    expect(notificationTargetUrl({ routine_id: 5 }, 'mark-done')).toBe('/routines/5?action=mark-done')
  })

  it('a dismiss action on a routine still opens it, as before', () => {
    expect(notificationTargetUrl({ routine_id: 5 }, 'dismiss')).toBe('/routines/5')
  })

  it('opens the product of a one-product digest', () => {
    expect(notificationTargetUrl({ stock_id: 42 })).toBe('/inventory/42')
  })

  it('opens an in-app path', () => {
    expect(notificationTargetUrl({ path: '/inventory' })).toBe('/inventory')
  })

  it('never follows a protocol-relative path to another site', () => {
    expect(notificationTargetUrl({ path: '//evil.com' })).toBe('/')
  })

  it('ignores a path without a leading slash', () => {
    expect(notificationTargetUrl({ path: 'https://evil.com/x' })).toBe('/')
    expect(notificationTargetUrl({ path: 'inventory' })).toBe('/')
  })

  it('opens the app with nothing to go on', () => {
    expect(notificationTargetUrl({})).toBe('/')
    expect(notificationTargetUrl(undefined)).toBe('/')
    expect(notificationTargetUrl({}, 'mark-done')).toBe('/')
    expect(notificationTargetUrl({ path: 42 })).toBe('/')
  })
})

describe('isCacheableApiRequest', () => {
  const ask = (path, { method = 'GET', mode = 'cors' } = {}) =>
    isCacheableApiRequest({ url: new URL(path, 'http://localhost'), request: { method, mode } })

  it('keeps the answers the app reads offline', () => {
    expect(ask('/api/routines/')).toBe(true)
    expect(ask('/api/auth/me/')).toBe(true)
  })

  it('leaves out writes and other paths', () => {
    expect(ask('/api/routines/', { method: 'POST' })).toBe(false)
    expect(ask('/icons/badge.svg')).toBe(false)
  })

  it('leaves page loads to the browser: signing in redirects through the API', () => {
    expect(ask('/api/auth/oidc/start/', { mode: 'navigate' })).toBe(false)
  })

  it('never keeps what administrators see', () => {
    expect(ask('/api/auth/users/')).toBe(false)
    expect(ask('/api/auth/access/')).toBe(false)
  })
})
