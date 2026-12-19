import { useQueryClient } from '@tanstack/react-query'
import { registerRollback } from '../../offline/rollbacks'
import { useOfflineMutation } from '../useOfflineMutation'
import { restoreMatching, snapshotMatching } from './_optimisticHelpers'

// T114 — The optimistic patches every `['stock-consumptions', …]`
// query. Reverting the exact pre-patch fields would require persisting
// per-query snapshots; invalidate the prefix instead.
registerRollback('updateConsumption', (qc, _args) => {
  qc.invalidateQueries({ queryKey: ['stock-consumptions'] })
})

// Merges `fields` into consumption `id` across the pages of one cached list.
function patchPages(prev, id, fields) {
  if (!prev?.pages) return prev
  return {
    ...prev,
    pages: prev.pages.map((page) => ({
      ...page,
      items: page.items.map((c) => (c.id === id ? { ...c, ...fields } : c)),
    })),
  }
}

/**
 * PATCH /api/stock-consumptions/{id}/ — edits the note on a standalone
 * stock consumption. Optimistic: patches every page of every cached
 * `['stock-consumptions', …]` query so the note appears instantly on
 * every open HistoryPage view.
 */
export function useUpdateConsumption() {
  const qc = useQueryClient()
  return useOfflineMutation({
    resourceKey: ({ consumptionId }) => `consumption:${consumptionId}`,
    label: ({ stockName }) => ({
      key: 'offline.label.updateConsumption',
      args: { stockName: stockName ?? '?' },
    }),
    rollback: ({ consumptionId }) => ({ type: 'updateConsumption', args: { consumptionId } }),
    request: ({ consumptionId, patch, updatedAt }) => ({
      method: 'PATCH',
      path: `/stock-consumptions/${consumptionId}/`,
      body: patch,
      ifUnmodifiedSince: updatedAt,
    }),
    optimistic: (client, { consumptionId, patch }) => {
      const id = Number(consumptionId)
      const snap = snapshotMatching(client, { queryKey: ['stock-consumptions'] })
      client.setQueriesData({ queryKey: ['stock-consumptions'] }, (prev) => patchPages(prev, id, patch))
      return () => restoreMatching(client, snap)
    },
    onSuccess: (data) => {
      if (data && !data.__queued && data.id) {
        qc.setQueriesData({ queryKey: ['stock-consumptions'] }, (prev) => patchPages(prev, data.id, data))
      } else {
        qc.invalidateQueries({ queryKey: ['stock-consumptions'] })
      }
    },
  })
}
