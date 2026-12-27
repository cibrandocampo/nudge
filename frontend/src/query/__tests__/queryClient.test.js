import 'fake-indexeddb/auto'
import { QueryClient, QueryObserver, dehydrate, hydrate, onlineManager } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPersistedCache, persistOptions, queryClient, refreshRestoredCache } from '../queryClient'

describe('queryClient', () => {
  afterEach(async () => {
    vi.restoreAllMocks()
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

  it('does not retry an answer of the service worker cache (#250)', () => {
    expect(queryClient.getDefaultOptions().queries.retry(0, { fromCache: true })).toBe(false)
  })

  it('still saves a profile kept over the service worker copy, reopen after reopen (#250)', async () => {
    const saved = async (client, error) => {
      const fails = () => Promise.reject(error)
      await client.fetchQuery({ queryKey: ['me'], queryFn: fails, retry: false, staleTime: 0 }).catch(() => {})
      return JSON.parse(JSON.stringify(dehydrate(client, persistOptions.dehydrateOptions)))
    }
    const fromCache = () => Object.assign(new Error('copy'), { fromCache: true })
    const first = new QueryClient()
    first.setQueryData(['me'], { theme: 'dark' }, { updatedAt: 1 })
    const snapshot = await saved(first, fromCache())

    const second = new QueryClient()
    hydrate(second, snapshot)
    // Written before the profile is asked for again, and after.
    expect(dehydrate(second, persistOptions.dehydrateOptions).queries).toHaveLength(1)
    const [me] = (await saved(second, fromCache())).queries
    expect(me.state.data).toEqual({ theme: 'dark' })
    // Any other failure keeps TanStack's rule.
    expect((await saved(second, new Error('other'))).queries).toHaveLength(0)
  })

  it('never saves what administrators see', () => {
    const client = new QueryClient()
    client.setQueryData(['accounts'], [{ id: 1, email: 'ana@example.com' }])
    client.setQueryData(['access'], { levels: {} })
    client.setQueryData(['contacts'], [])
    const saved = dehydrate(client, persistOptions.dehydrateOptions).queries
    expect(saved.map((query) => query.queryKey)).toEqual([['contacts']])
  })

  it('does not retry when the query says it is no use', () => {
    expect(queryClient.getDefaultOptions().queries.retry(0, { noRetry: true })).toBe(false)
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
    persistOptions.persister.persistClient(snapshot)
    await flushPersistedCache()
    const restored = await persistOptions.persister.restoreClient()
    expect(restored).toEqual(snapshot)
  })

  it('removes the snapshot when removeClient is called', async () => {
    const snapshot = { clientState: { queries: [], mutations: [] }, timestamp: Date.now() }
    persistOptions.persister.persistClient(snapshot)
    await flushPersistedCache()
    await persistOptions.persister.removeClient()
    const restored = await persistOptions.persister.restoreClient()
    expect(restored).toBeUndefined()
  })

  // #212, #245: a reload or a reopen right after a change restored the cache from before it.
  describe('when the cache is saved', () => {
    const snapshot = (n) => ({ clientState: { queries: [], mutations: [] }, timestamp: n })
    const saved = async () => (await persistOptions.persister.restoreClient())?.timestamp

    it('gathers the changes and saves the last one within a second', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      try {
        persistOptions.persister.persistClient(snapshot(1))
        persistOptions.persister.persistClient(snapshot(2))
        expect(await saved()).toBeUndefined()
        vi.advanceTimersByTime(1000)
      } finally {
        vi.useRealTimers()
      }
      await vi.waitFor(async () => expect(await saved()).toBe(2))
    })

    it('saves at once when a mutation succeeds or fails', async () => {
      for (const [n, mutationFn] of [
        [3, async () => 'ok'],
        [4, async () => Promise.reject(new Error('refused'))],
      ]) {
        persistOptions.persister.persistClient(snapshot(n))
        await queryClient
          .getMutationCache()
          .build(queryClient, { mutationFn })
          .execute()
          .catch(() => {})
        await vi.waitFor(async () => expect(await saved()).toBe(n), { timeout: 500 })
      }
    })

    it('saves at once when the page is hidden or left', async () => {
      persistOptions.persister.persistClient(snapshot(5))
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
      document.dispatchEvent(new Event('visibilitychange'))
      await vi.waitFor(async () => expect(await saved()).toBe(5), { timeout: 500 })

      persistOptions.persister.persistClient(snapshot(6))
      window.dispatchEvent(new Event('pagehide'))
      await vi.waitFor(async () => expect(await saved()).toBe(6), { timeout: 500 })
    })

    it('a visible page waits', async () => {
      persistOptions.persister.persistClient(snapshot(7))
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
      document.dispatchEvent(new Event('visibilitychange'))
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(await saved()).toBeUndefined()
      await persistOptions.persister.removeClient()
    })

    it('a removed cache is not written back by a save still waiting', async () => {
      persistOptions.persister.persistClient(snapshot(8))
      await persistOptions.persister.removeClient()
      await flushPersistedCache()
      expect(await saved()).toBeUndefined()
    })
  })

  it('configures a 30-day max age for the persisted snapshot', () => {
    expect(persistOptions.maxAge).toBe(30 * 24 * 60 * 60 * 1000)
  })
})
