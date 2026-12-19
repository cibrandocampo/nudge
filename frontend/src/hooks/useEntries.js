import { useInfiniteQuery } from '@tanstack/react-query'
import { api } from '../api/client'

async function getJson(path) {
  const res = await api.get(path)
  if (!res.ok) {
    const err = new Error(`GET ${path} failed`)
    err.status = res.status
    throw err
  }
  return res.json()
}

// A paginated list read page by page: each page is `{ items, next, page }`,
// and `fetchNextPage` asks for the next one while the API reports `next`.
function usePagedList(key, path, params, enabled) {
  return useInfiniteQuery({
    queryKey: key,
    queryFn: async ({ pageParam }) => {
      const qs = new URLSearchParams({ ...params, page: String(pageParam) })
      const data = await getJson(`${path}?${qs}`)
      return {
        items: data.results ?? data,
        next: data.next ?? null,
        page: pageParam,
      }
    },
    initialPageParam: 1,
    getNextPageParam: (lastPage) => (lastPage.next ? lastPage.page + 1 : undefined),
    enabled,
  })
}

export function useEntries(filters = {}) {
  const params = {}
  if (filters.routine) params.routine = filters.routine
  if (filters.dateFrom) params.date_from = filters.dateFrom
  if (filters.dateTo) params.date_to = filters.dateTo
  return usePagedList(['entries', filters], '/entries/', params, filters.enabled !== false)
}

export function useStockConsumptions(filters = {}) {
  const params = {}
  if (filters.stock) params.stock = filters.stock
  if (filters.dateFrom) params.date_from = filters.dateFrom
  if (filters.dateTo) params.date_to = filters.dateTo
  if (filters.direct) params.direct = 'true'
  // 'paged' keeps these pages apart from the plain array a cache persisted before
  // #216 holds under ['stock-consumptions', filters]: an infinite query restored
  // from that array throws. The ['stock-consumptions'] invalidations still match.
  return usePagedList(
    ['stock-consumptions', 'paged', filters],
    '/stock-consumptions/',
    params,
    filters.enabled !== false,
  )
}
