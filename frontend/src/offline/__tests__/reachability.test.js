import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { onlineManager } from '@tanstack/react-query'

// `reachability` imports `forceSync` from `./sync`. The real module boots
// the sync worker (window listeners, IDB access) — mock it so the suite
// stays hermetic and we can assert on the drain trigger.
const forceSyncMock = vi.fn()
const processQueueMock = vi.fn()
vi.mock('../sync', () => ({
  forceSync: (...args) => forceSyncMock(...args),
  processQueue: (...args) => processQueueMock(...args),
}))

import {
  HEALTH_POLL_INTERVAL_MS,
  SERVER_ERROR_THRESHOLD,
  __resetForTests,
  getLastReachableAt,
  getReachable,
  noteServerError,
  setReachable,
  startReachability,
  subscribe,
} from '../reachability'

describe('offline/reachability', () => {
  let fetchSpy

  beforeEach(() => {
    vi.useFakeTimers()
    forceSyncMock.mockReset()
    processQueueMock.mockReset()
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }))
  })

  afterEach(() => {
    fetchSpy.mockRestore()
    __resetForTests()
    vi.useRealTimers()
  })

  it('starts reachable', () => {
    expect(getReachable()).toBe(true)
  })

  it('setReachable(false) flips state and notifies subscribers', () => {
    const listener = vi.fn()
    subscribe(listener)
    setReachable(false)
    expect(getReachable()).toBe(false)
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('setReachable(value) is idempotent when value is already current', () => {
    const listener = vi.fn()
    subscribe(listener)
    setReachable(true) // already true
    expect(listener).not.toHaveBeenCalled()
  })

  it('starts a health poll only when flipping to false and stops it on true', async () => {
    expect(fetchSpy).not.toHaveBeenCalled()

    setReachable(false)
    // Poll has been scheduled but not yet fired — the first tick is one interval in.
    await vi.advanceTimersByTimeAsync(HEALTH_POLL_INTERVAL_MS)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const firstCallArgs = fetchSpy.mock.calls[0]
    expect(firstCallArgs[0]).toMatch(/\/api\/health\/$/)

    // After the 200 lands, the module flips back to true itself.
    await vi.runOnlyPendingTimersAsync()
    expect(getReachable()).toBe(true)

    // No more polls once we're reachable again.
    await vi.advanceTimersByTimeAsync(HEALTH_POLL_INTERVAL_MS * 2)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('two setReachable(false) calls do not duplicate the poll timer', async () => {
    setReachable(false)
    setReachable(false)
    await vi.advanceTimersByTimeAsync(HEALTH_POLL_INTERVAL_MS)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('a passive recovery drains the queue, once per flip (#255)', () => {
    setReachable(false)
    expect(processQueueMock).not.toHaveBeenCalled()
    // An ordinary api response flips it back before the poll does, and stops the poll: without a
    // drain here, the queued entries waited for the next `online` event or reload.
    setReachable(true)
    expect(processQueueMock).toHaveBeenCalledTimes(1)
    // Already reachable: every later response is not a reconnection.
    setReachable(true)
    expect(processQueueMock).toHaveBeenCalledTimes(1)
    // Only the poll and startup retry the entries in `error` (forceSync): a replay that just ended
    // in `error` flips reachability too, and must stay `error`.
    expect(forceSyncMock).not.toHaveBeenCalled()
  })

  it('health poll recovery triggers forceSync', async () => {
    setReachable(false)
    await vi.advanceTimersByTimeAsync(HEALTH_POLL_INTERVAL_MS)
    await vi.runOnlyPendingTimersAsync()
    expect(getReachable()).toBe(true)
    expect(forceSyncMock).toHaveBeenCalledTimes(1)
  })

  it.each(['offline', '1'])(
    'keeps polling when the 200 comes from the service worker cache (X-From-Cache: %s)',
    async (marker) => {
      // NetworkFirst answers /api/health/ from its cache when the server is
      // down: that 200 says nothing about the server.
      fetchSpy.mockResolvedValue(new Response('{"ok":true}', { status: 200, headers: { 'X-From-Cache': marker } }))
      setReachable(false)

      await vi.advanceTimersByTimeAsync(HEALTH_POLL_INTERVAL_MS)
      await vi.advanceTimersByTimeAsync(HEALTH_POLL_INTERVAL_MS)

      expect(fetchSpy).toHaveBeenCalledTimes(2)
      expect(getReachable()).toBe(false)
      expect(forceSyncMock).not.toHaveBeenCalled()
    },
  )

  it('keeps polling while health check returns errors', async () => {
    fetchSpy.mockResolvedValue(new Response(null, { status: 503 }))
    setReachable(false)

    await vi.advanceTimersByTimeAsync(HEALTH_POLL_INTERVAL_MS)
    await vi.advanceTimersByTimeAsync(HEALTH_POLL_INTERVAL_MS)

    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(getReachable()).toBe(false)
  })

  it('keeps polling when fetch rejects (network error)', async () => {
    fetchSpy.mockRejectedValue(new TypeError('Failed to fetch'))
    setReachable(false)

    await vi.advanceTimersByTimeAsync(HEALTH_POLL_INTERVAL_MS)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(getReachable()).toBe(false)
  })

  it('unsubscribe removes the listener', () => {
    const listener = vi.fn()
    const unsubscribe = subscribe(listener)
    unsubscribe()
    setReachable(false)
    expect(listener).not.toHaveBeenCalled()
  })

  it('__NUDGE_REACHABILITY_LOCK__ blocks setReachable side effects', () => {
    const listener = vi.fn()
    subscribe(listener)
    window.__NUDGE_REACHABILITY_LOCK__ = true
    setReachable(false)
    expect(getReachable()).toBe(true)
    expect(listener).not.toHaveBeenCalled()
    delete window.__NUDGE_REACHABILITY_LOCK__
  })

  it('refuses to flip to true while navigator reports offline', () => {
    const onLineSpy = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    try {
      setReachable(false)
      expect(getReachable()).toBe(false)
      // Passive setReachable(true) must be ignored while the native flag is offline.
      setReachable(true)
      expect(getReachable()).toBe(false)
    } finally {
      onLineSpy.mockRestore()
    }
  })

  // ── noteServerError (T154): gateway-error threshold ──────────────────────
  describe('noteServerError', () => {
    it('SERVER_ERROR_THRESHOLD is exported as 2 (anti-flicker)', () => {
      expect(SERVER_ERROR_THRESHOLD).toBe(2)
    })

    it('does not flip on the first hit', () => {
      const listener = vi.fn()
      subscribe(listener)
      noteServerError()
      expect(getReachable()).toBe(true)
      expect(listener).not.toHaveBeenCalled()
    })

    it('flips to false on the second consecutive hit and notifies subscribers', () => {
      const listener = vi.fn()
      subscribe(listener)
      noteServerError()
      noteServerError()
      expect(getReachable()).toBe(false)
      expect(listener).toHaveBeenCalledTimes(1)
    })

    it('a successful setReachable(true) between hits resets the counter', () => {
      noteServerError()
      // Simulate a 2xx response in between — flip is idempotent on the
      // observable state but resets the counter regardless.
      setReachable(true)
      noteServerError()
      // Still on the first hit of a fresh streak.
      expect(getReachable()).toBe(true)
    })

    it('setReachable(true) after a flip resets the counter so it does not carry over', () => {
      noteServerError()
      noteServerError()
      expect(getReachable()).toBe(false)
      // Recovery (e.g. the health poll's 2xx).
      setReachable(true)
      expect(getReachable()).toBe(true)
      // A single new 5xx must not immediately flip again.
      noteServerError()
      expect(getReachable()).toBe(true)
    })
  })

  // ── lastReachableAt timestamp (T180) ───────────────────────────────────────

  describe('getLastReachableAt', () => {
    beforeEach(() => {
      // Use a deterministic clock so we can assert exact timestamps.
      vi.setSystemTime(new Date('2026-05-07T12:00:00Z'))
    })

    it('returns null on a fresh module state', () => {
      expect(getLastReachableAt()).toBeNull()
    })

    it('records the timestamp on every setReachable(true) — including idempotent ones', () => {
      // Module starts reachable → first call is idempotent but should still
      // bump the timestamp so consumers can render "last sync now" right
      // after a successful API observation.
      setReachable(true)
      const first = getLastReachableAt()
      expect(first).toBe(Date.parse('2026-05-07T12:00:00Z'))

      vi.setSystemTime(new Date('2026-05-07T12:05:00Z'))
      setReachable(true)
      expect(getLastReachableAt()).toBe(Date.parse('2026-05-07T12:05:00Z'))
    })

    it('does NOT clear the timestamp when flipping to unreachable', () => {
      setReachable(true)
      const stamped = getLastReachableAt()
      expect(stamped).not.toBeNull()
      setReachable(false)
      // The timestamp survives — that's exactly what the OfflineBanner needs
      // to render "last sync hace X" once the user is offline.
      expect(getLastReachableAt()).toBe(stamped)
    })

    it('__resetForTests resets the timestamp to null', () => {
      setReachable(true)
      expect(getLastReachableAt()).not.toBeNull()
      __resetForTests()
      expect(getLastReachableAt()).toBeNull()
    })
  })

  describe('poll interval override', () => {
    it('uses `window.__NUDGE_REACHABILITY_POLL_MS__` when set as a number', () => {
      // T068 escape hatch — e2e specs lower the poll interval so the
      // banner reacts within a single test step instead of the default
      // 20 s. Without this branch, going offline in a test would never
      // observe the recovery flip.
      window.__NUDGE_REACHABILITY_POLL_MS__ = 50
      try {
        setReachable(false)
        // Advance to just past the override; the health poll fires.
        vi.advanceTimersByTime(60)
        expect(fetchSpy).toHaveBeenCalled()
      } finally {
        delete window.__NUDGE_REACHABILITY_POLL_MS__
      }
    })
  })

  describe('listener safety', () => {
    it('keeps notifying remaining listeners when one throws', () => {
      // The notify loop wraps each listener in try/catch so a broken
      // subscriber cannot starve the rest. Without this branch the
      // visible-banner state could drift if any consumer had a bug.
      const good = vi.fn()
      const bad = vi.fn(() => {
        throw new Error('boom')
      })
      subscribe(bad)
      subscribe(good)
      setReachable(false)
      expect(bad).toHaveBeenCalled()
      expect(good).toHaveBeenCalled()
    })
  })
})

// #244: TanStack Query asks this module, not navigator.onLine, whether it is online.
describe('offline/reachability drives TanStack Query', () => {
  let fetchSpy

  beforeEach(() => {
    vi.useFakeTimers()
    forceSyncMock.mockReset()
    processQueueMock.mockReset()
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }))
  })

  afterEach(() => {
    fetchSpy.mockRestore()
    __resetForTests()
    vi.useRealTimers()
  })

  it('follows the reachable flag both ways', () => {
    setReachable(false)
    expect(onlineManager.isOnline()).toBe(false)
    setReachable(true)
    expect(onlineManager.isOnline()).toBe(true)
  })

  it('ignores the browser events: network back does not mean the server is back', () => {
    setReachable(false)
    window.dispatchEvent(new Event('online'))
    expect(onlineManager.isOnline()).toBe(false)
    expect(getReachable()).toBe(false)
  })

  it('a gateway error streak takes it offline too', () => {
    noteServerError()
    noteServerError()
    expect(onlineManager.isOnline()).toBe(false)
  })

  describe('startReachability', () => {
    it('is offline until the server answers, then online', async () => {
      startReachability()
      expect(onlineManager.isOnline()).toBe(false)
      await vi.runOnlyPendingTimersAsync()
      expect(fetchSpy.mock.calls[0][0]).toMatch(/\/api\/health\/$/)
      expect(onlineManager.isOnline()).toBe(true)
      expect(getReachable()).toBe(true)
    })

    it.each([
      ['a network error', () => Promise.reject(new TypeError('Failed to fetch'))],
      [
        'the service worker copy',
        () => Promise.resolve(new Response(null, { status: 200, headers: { 'X-From-Cache': 'offline' } })),
      ],
      ['a server error', () => Promise.resolve(new Response(null, { status: 503 }))],
    ])('stays offline and polls after %s', async (_, answer) => {
      fetchSpy.mockImplementationOnce(answer)
      startReachability()
      await vi.advanceTimersByTimeAsync(0)
      expect(onlineManager.isOnline()).toBe(false)
      expect(getReachable()).toBe(false)

      await vi.advanceTimersByTimeAsync(HEALTH_POLL_INTERVAL_MS)
      expect(fetchSpy).toHaveBeenCalledTimes(2)
      expect(onlineManager.isOnline()).toBe(true)
    })

    it('polls when the page loads with the browser offline', async () => {
      // The module starts unreachable without a poll (navigator.onLine false at load): the start
      // check must start it, or nothing would ask again while every query waits.
      vi.resetModules()
      const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
      const fresh = await import('../reachability')
      fetchSpy.mockImplementationOnce(() => Promise.reject(new TypeError('Failed to fetch')))
      fresh.startReachability()
      await vi.advanceTimersByTimeAsync(0)
      expect(fetchSpy).toHaveBeenCalledTimes(1)

      onLine.mockReturnValue(true)
      await vi.advanceTimersByTimeAsync(HEALTH_POLL_INTERVAL_MS)
      expect(fetchSpy).toHaveBeenCalledTimes(2)
      expect(fresh.getReachable()).toBe(true)
      expect(onlineManager.isOnline()).toBe(true)
      fresh.__resetForTests()
      onLine.mockRestore()
    })

    it('asks the server at once when the network comes back', async () => {
      fetchSpy.mockImplementationOnce(() => Promise.reject(new TypeError('Failed to fetch')))
      startReachability()
      await vi.advanceTimersByTimeAsync(0)
      expect(onlineManager.isOnline()).toBe(false)

      window.dispatchEvent(new Event('online'))
      await vi.advanceTimersByTimeAsync(0)
      expect(onlineManager.isOnline()).toBe(true)
      // At least once: a module loaded by another test of this file listens too.
      expect(forceSyncMock).toHaveBeenCalled()
    })
  })
})
