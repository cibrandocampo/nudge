import { useQueryClient } from '@tanstack/react-query'
import { registerRollback } from '../../offline/rollbacks'
import { useOfflineMutation } from '../useOfflineMutation'
import { restoreKeys, snapshotKeys } from './_optimisticHelpers'
import { patchStock, refetchStock, storeStock } from './_containerCache'

registerRollback('emptyContainer', refetchStock)

/**
 * POST /api/stock/{id}/containers/{cid}/empty/ — the bottle is finished.
 *
 * Idempotent on the server, so a replayed queue entry is harmless.
 * Optimistic: the bottle leaves the open list.
 */
export function useEmptyContainer() {
  const qc = useQueryClient()
  return useOfflineMutation({
    resourceKey: ({ stockId }) => `stock:${stockId}`,
    label: ({ stockName }) => ({ key: 'offline.label.emptyContainer', args: { name: stockName ?? '?' } }),
    rollback: ({ stockId }) => ({ type: 'emptyContainer', args: { stockId } }),
    request: ({ stockId, containerId }) => ({
      method: 'POST',
      path: `/stock/${stockId}/containers/${containerId}/empty/`,
      body: { client_created_at: new Date().toISOString() },
    }),
    optimistic: (client, { stockId, containerId }) => {
      const id = Number(stockId)
      const snap = snapshotKeys(client, [['stock'], ['stock', id]])
      patchStock(client, id, (stock) => ({
        ...stock,
        open_containers: (stock.open_containers ?? []).filter((c) => c.id !== containerId),
      }))
      return () => restoreKeys(client, snap)
    },
    onError: () => qc.invalidateQueries({ queryKey: ['stock'] }),
    onSuccess: (data, { stockId }) => {
      storeStock(qc, data, stockId)
      qc.invalidateQueries({ queryKey: ['dashboard'] })
    },
  })
}
