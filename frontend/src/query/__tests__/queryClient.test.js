import 'fake-indexeddb/auto'
import { QueryClient, QueryObserver, onlineManager } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { persistOptions, queryClient, refreshRestoredCache } from '../queryClient'

describe('queryClient', () => {
  afterEach(async () => {
    await persistOptions.persister.removeClient()
  })

  it('exports a QueryClient instance', () => {
    expect(queryClient).toBeInstanceOf(QueryClient)
  })

  it('has offline-friendly defaults', () => {
    const defaults = queryClient.getDefaultOptions()
    expect(defaults.queries.gcTime).toBe(Infinity)
    // staleTime: 30 s dampens the navigation-path refetch storm while
    // keeping data fresh after mutations (which still invalidate
    // explicitly). Offline instant-paint comes from the persister +
    // `gcTime: Infinity`, not from staleTime.
    expect(defaults.queries.staleTime).toBe(30_000)
    expect(defaults.queries.refetchOnWindowFocus).toBe(false)
    expect(defaults.mutations.retry).toBe(false)
    // Mutations are never paused by reachability: they queue or fail.
    expect(defaults.mutations.networkMode).toBe('always')
    expect(defaults.queries.refetchOnReconnect).toBe(true)
  })

  it('skips retry for 4xx', () => {
    const retry = queryClient.getDefaultOptions().queries.retry
    expect(retry(0, { status: 401 })).toBe(false)
    expect(retry(0, { status: 404 })).toBe(false)
  })

  it('retries network / 5xx errors up to 2 times', () => {
    const retry = queryClient.getDefaultOptions().queries.retry
    expect(retry(0, { status: 500 })).toBe(true)
    expect(retry(1, { status: 503 })).toBe(true)
    expect(retry(2, { status: 503 })).toBe(false)
    // Network error (no status)
    expect(retry(0, new TypeError('fetch failed'))).toBe(true)
  })

  it('reads status from response fallback when error.status is missing', () => {
    // Axios-style errors put the status on `error.response.status`
    const retry = queryClient.getDefaultOptions().queries.retry
    expect(retry(0, { response: { status: 404 } })).toBe(false)
    expect(retry(0, { response: { status: 500 } })).toBe(true)
  })

  it('marks restored queries stale so a recent snapshot is refetched', async () => {
    // A snapshot written just before a reload carries a recent
    // dataUpdatedAt; under staleTime it would paint as fresh and never
    // refetch. After the restore hook it must count as stale.
    const key = ['restored-snapshot-test']
    queryClient.setQueryData(key, { stale: 'optimistic' })
    expect(queryClient.getQueryState(key).isInvalidated).toBe(false)
    expect(queryClient.getQueryCache().find({ queryKey: key }).isStale()).toBe(false)

    await refreshRestoredCache()

    expect(queryClient.getQueryState(key).isInvalidated).toBe(true)
    expect(queryClient.getQueryCache().find({ queryKey: key }).isStale()).toBe(true)
    queryClient.removeQueries({ queryKey: key })
  })

  it('until the server answers, restored queries are marked stale and refetched when it does', async () => {
    const key = ['restored-offline-test']
    const queryFn = vi.fn(() => 'live')
    queryClient.setQueryData(key, 'restored')
    // The provider mounts the client (it listens to the online state); a screen shows the data.
    queryClient.mount()
    const observer = new QueryObserver(queryClient, { queryKey: key, queryFn })
    const unsubscribe = observer.subscribe(() => undefined)
    onlineManager.setOnline(false)

    await refreshRestoredCache()

    expect(queryClient.getQueryState(key).isInvalidated).toBe(true)
    expect(queryFn).not.toHaveBeenCalled()
    expect(queryClient.getQueryData(key)).toBe('restored')

    onlineManager.setOnline(true)
    await vi.waitFor(() => expect(queryClient.getQueryData(key)).toBe('live'))
    unsubscribe()
    queryClient.unmount()
    queryClient.removeQueries({ queryKey: key })
  })

  describe('network mode by what the query holds', () => {
    it('a query with data waits for the server, one with none asks anyway', () => {
      const empty = queryClient.defaultQueryOptions({ queryKey: ['mode-empty'] })
      expect(empty.networkMode).toBe('always')
      queryClient.setQueryData(['mode-held'], 1)
      const held = queryClient.defaultQueryOptions({ queryKey: ['mode-held'] })
      expect(held.networkMode).toBe('online')
      queryClient.removeQueries({ queryKey: ['mode-held'] })
    })

    it('decides again on options it defaulted before', () => {
      const before = queryClient.defaultQueryOptions({ queryKey: ['mode-again'] })
      queryClient.setQueryData(['mode-again'], 1)
      expect(queryClient.defaultQueryOptions(before).networkMode).toBe('online')
      queryClient.removeQueries({ queryKey: ['mode-again'] })
    })

    it('keeps a network mode the query sets itself', () => {
      queryClient.setQueryData(['mode-own'], 1)
      const own = queryClient.defaultQueryOptions({ queryKey: ['mode-own'], networkMode: 'always' })
      expect(own.networkMode).toBe('always')
      queryClient.removeQueries({ queryKey: ['mode-own'] })
    })
  })

  it('persists a client snapshot to IndexedDB and restores it', async () => {
    const snapshot = { clientState: { queries: [], mutations: [] }, timestamp: Date.now() }
    await persistOptions.persister.persistClient(snapshot)
    const restored = await persistOptions.persister.restoreClient()
    expect(restored).toEqual(snapshot)
  })

  it('removes the snapshot when removeClient is called', async () => {
    const snapshot = { clientState: { queries: [], mutations: [] }, timestamp: Date.now() }
    await persistOptions.persister.persistClient(snapshot)
    await persistOptions.persister.removeClient()
    const restored = await persistOptions.persister.restoreClient()
    expect(restored).toBeUndefined()
  })

  it('configures a 30-day max age for the persisted snapshot', () => {
    expect(persistOptions.maxAge).toBe(30 * 24 * 60 * 60 * 1000)
  })
})
