import { QueryClient, defaultShouldDehydrateQuery, onlineManager } from '@tanstack/react-query'
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister'
import { del, get, set } from 'idb-keyval'

// Storage key used to persist the TanStack Query cache in IndexedDB. A
// single key holds the whole serialized client snapshot.
const IDB_KEY = 'nudge-query-cache'

// `gcTime: Infinity` keeps data in memory so the persister can write the
// full snapshot on every change; eviction happens when the persister's
// `maxAge` expires (configured by the provider). Instant paint offline
// comes from this + the persister.
//
// `staleTime: 30s` — during typical page-to-page navigation the same
// queries would refetch instantly under the default staleTime of 0,
// producing visible network noise (routines/stock/contacts fired 3×+ on
// a single session). 30 s keeps the data fresh enough after a mutation
// while silencing the navigation-path refetch storm; mutations still
// invalidate caches explicitly, so we don't hide stale writes.
//
// `refetchOnWindowFocus: false` — window-focus refetches stacked on top
// of the per-mount refetch and felt redundant in practice. The offline
// sync worker + explicit invalidations cover the intent.
//
// Retry policy: do NOT retry 4xx (client bugs / auth failures). Retry up to
// 2 times on network / 5xx errors so intermittent connectivity doesn't flap
// the UI. Mutations don't retry here — the offline queue (T024) owns retry
// for writes.
//
// While the server is unreachable TanStack Query is offline
// (offline/reachability.js), and a query's network mode depends on what it
// holds (#244):
// - with data it waits for the server (`online`): a refetch would be answered
//   by the service worker's cached copy, older than what the user changed
//   offline (the optimistic state of a queued action);
// - with none it asks anyway (`always`): the service worker's copy, if there
//   is one, is all there is to show.
// A query that sets its own `networkMode` keeps it. `refetchOnReconnect` is
// set so that the queries that asked anyway refresh when the server is back
// (TanStack turns it off by default for `always`).
export class NudgeQueryClient extends QueryClient {
  defaultQueryOptions(options) {
    const defaulted = super.defaultQueryOptions(options)
    if (defaulted.networkMode && !defaulted.networkModeFromData) return defaulted
    // By hash: getQueryData would call this method again.
    const hasData = this.getQueryCache().get(defaulted.queryHash)?.state.data !== undefined
    return { ...defaulted, networkMode: hasData ? 'online' : 'always', networkModeFromData: true }
  }
}

export const queryClient = new NudgeQueryClient({
  defaultOptions: {
    queries: {
      gcTime: Infinity,
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      refetchOnReconnect: true,
      retry: (failureCount, error) => {
        // Answered by the service worker, not the server: asking again gets the same copy.
        if (error?.fromCache) return false
        // The query knows that retrying is no use (contexts/AuthContext.jsx).
        if (error?.noRetry) return false
        const status = error?.status ?? error?.response?.status
        if (status >= 400 && status < 500) return false
        return failureCount < 2
      },
    },
    mutations: {
      retry: false,
      // Not paused while the server is unreachable (offline/reachability.js):
      // queueable actions go through useOfflineMutation, and the rest must
      // fail and say so, as they always did, not wait silently.
      networkMode: 'always',
    },
  },
})

// Async persister backed by IndexedDB via idb-keyval. Survives tab reloads
// and full browser restarts. Works on iOS Safari PWAs subject to the
// 7-day-inactivity eviction rule documented in docs/configuration.md.
const storagePersister = createAsyncStoragePersister({
  storage: {
    getItem: async (key) => {
      const value = await get(key)
      return value ?? null
    },
    setItem: async (key, value) => {
      await set(key, value)
    },
    removeItem: async (key) => {
      await del(key)
    },
  },
  key: IDB_KEY,
  // The wait between writes is ours (below), so it can be cut short.
  throttleTime: 0,
})

// Every cache change asks for a write; they are gathered for up to a second, as TanStack's own
// throttle did. A reload or a reopen inside that second used to restore the cache from before the
// last change: the old theme, an answered name offer back, or — with the server down, where nothing
// refetches — a routine just done back under Today (#212, #245). So a finished mutation and the
// page being hidden or left write at once.
const SAVE_DELAY_MS = 1000
let pendingClient = null
let saveTimer = null

export function flushPersistedCache() {
  clearTimeout(saveTimer)
  saveTimer = null
  const client = pendingClient
  pendingClient = null
  return client ? storagePersister.persistClient(client) : Promise.resolve()
}

export const persister = {
  persistClient(client) {
    pendingClient = client
    saveTimer ??= setTimeout(flushPersistedCache, SAVE_DELAY_MS)
  },
  restoreClient: () => storagePersister.restoreClient(),
  removeClient() {
    clearTimeout(saveTimer)
    saveTimer = null
    pendingClient = null
    return storagePersister.removeClient()
  },
}

// A mutation's `onSuccess` / `onError` have already patched the cache when it settles.
queryClient.getMutationCache().subscribe((event) => {
  const status = event.type === 'updated' ? event.action.type : null
  if (status === 'success' || status === 'error') flushPersistedCache()
})
window.addEventListener('pagehide', flushPersistedCache)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushPersistedCache()
})

// Called once the persisted snapshot has been restored (the provider's
// `onSuccess`). Outside a mutation the persister writes at most once per second, so a reload
// right after a write can restore a snapshot from before it — e.g. the
// optimistic dashboard of a completion, the routine in neither Today nor
// Upcoming — with a recent `dataUpdatedAt`. Under `staleTime` that snapshot
// counts as fresh and nothing refetches it for 30 s. Marking every restored
// query stale makes the mounted ones refetch now; offline, the fetch pauses
// and the restored data keeps painting (T108 QA, 2026-11-07).
//
// Until the server has answered (offline/reachability.js starts offline) the
// queries are only marked stale: a refetch now would run with the options of
// the render before the restore, when they had no data (`always`), and take
// the service worker's copy over the restored state. TanStack refetches the
// stale queries when the server answers.
export function refreshRestoredCache() {
  return queryClient.invalidateQueries({ refetchType: onlineManager.isOnline() ? 'active' : 'none' })
}

export const persistOptions = {
  persister,
  // Throw away persisted cache older than 30 days — stale enough that a
  // full refetch is cheaper than trusting the snapshot.
  maxAge: 30 * 24 * 60 * 60 * 1000,
  // TanStack saves only the queries that succeeded. The profile kept over the service worker's
  // copy (`fromCache`, contexts/AuthContext.jsx) is in error with its data good: dropping it
  // would leave the next reopen with that older copy alone (#250).
  dehydrateOptions: {
    // What administrators see never stays on the device: the accounts carry other people's emails.
    shouldDehydrateQuery: (query) =>
      !['accounts', 'access'].includes(query.queryKey[0]) &&
      (defaultShouldDehydrateQuery(query) || Boolean(query.state.data && query.state.error?.fromCache)),
  },
}
