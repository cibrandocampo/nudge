import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  API_CACHE,
  CLEAR_API_CACHE,
  clearApiCache,
  createSessionGuard,
  FROM_CACHE_GATEWAY,
  markFromCache,
  offlineFallbackMarkerPlugin,
} from '../swCacheFallback'

describe('markFromCache', () => {
  it('copies the response with the marker and keeps status, headers and body', async () => {
    const cached = new Response(JSON.stringify({ id: 7 }), {
      status: 200,
      statusText: 'OK',
      headers: { 'Content-Type': 'application/json', 'X-App-Version': '1.2.3' },
    })
    const marked = await markFromCache(cached, FROM_CACHE_GATEWAY)
    expect(marked.status).toBe(200)
    expect(marked.statusText).toBe('OK')
    expect(marked.headers.get('X-From-Cache')).toBe('1')
    expect(marked.headers.get('X-App-Version')).toBe('1.2.3')
    expect(await marked.json()).toEqual({ id: 7 })
  })
})

describe('offlineFallbackMarkerPlugin', () => {
  it('marks a cached response NetworkFirst falls back to as an offline copy', async () => {
    const cachedResponse = new Response('{}', { status: 200 })
    const used = await offlineFallbackMarkerPlugin.cachedResponseWillBeUsed({ cachedResponse })
    expect(used.headers.get('X-From-Cache')).toBe('offline')
  })

  it('passes a cache miss through (no response to mark)', async () => {
    const used = await offlineFallbackMarkerPlugin.cachedResponseWillBeUsed({ cachedResponse: null })
    expect(used).toBeNull()
  })
})

describe('clearApiCache', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('deletes the copies and tells the controlling worker', async () => {
    const postMessage = vi.fn()
    const remove = vi.fn().mockResolvedValue(true)
    vi.stubGlobal('navigator', { serviceWorker: { controller: { postMessage } } })
    vi.stubGlobal('caches', { delete: remove })
    await clearApiCache()
    expect(postMessage).toHaveBeenCalledWith({ type: CLEAR_API_CACHE })
    expect(remove).toHaveBeenCalledWith(API_CACHE)
  })

  it('does not fail a sign-out where the browser refuses or lacks the Cache API', async () => {
    vi.stubGlobal('caches', { delete: vi.fn().mockRejectedValue(new Error('denied')) })
    await expect(clearApiCache()).resolves.toBeUndefined()
    vi.stubGlobal('caches', undefined)
    await expect(clearApiCache()).resolves.toBeUndefined()
  })
})

describe('createSessionGuard', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('stores the answers of the current session only', async () => {
    const remove = vi.fn().mockResolvedValue(true)
    vi.stubGlobal('caches', { delete: remove })
    const { clear, plugin } = createSessionGuard()
    const response = new Response('{}')
    const before = {}
    await plugin.handlerWillStart({ state: before })
    expect(await plugin.cacheWillUpdate({ response, state: before })).toBe(response)

    await clear()
    expect(remove).toHaveBeenCalledWith(API_CACHE)
    // Asked before the session ended, answered after it: not stored.
    expect(await plugin.cacheWillUpdate({ response, state: before })).toBeNull()

    const after = {}
    await plugin.handlerWillStart({ state: after })
    expect(await plugin.cacheWillUpdate({ response, state: after })).toBe(response)
  })
})
