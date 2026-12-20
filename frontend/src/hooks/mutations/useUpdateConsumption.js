import { useQueryClient } from '@tanstack/react-query'
import { useOfflineMutation } from '../useOfflineMutation'
import { restoreMatching, snapshotMatching } from './_optimisticHelpers'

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
    // Creating, editing and deleting need the server: only completing a routine and consuming
    // stock queue offline (#258).
    queueable: false,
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
      qc.setQueriesData({ queryKey: ['stock-consumptions'] }, (prev) => patchPages(prev, data.id, data))
    },
  })
}
