import { useQueryClient } from '@tanstack/react-query'
import { registerRollback } from '../../offline/rollbacks'
import { useOfflineMutation } from '../useOfflineMutation'
import { restoreKeys, snapshotKeys } from './_optimisticHelpers'
import { patchStock, refetchStock, storeStock } from './_containerCache'

registerRollback('setContainerLevel', refetchStock)

/**
 * PATCH /api/stock/{id}/containers/{cid}/ — say how full an open bottle is
 * (and/or rename it with `label`).
 *
 * Sends the bottle's `updated_at` as the precondition: a stale edit of a
 * shared bottle (someone else set it meanwhile) comes back as a conflict.
 *
 * `levelName` is only for the pending panel's label ("Eye drops: ¾ left").
 */
export function useSetContainerLevel() {
  const qc = useQueryClient()
  return useOfflineMutation({
    resourceKey: ({ stockId }) => `stock:${stockId}`,
    label: ({ stockName, levelName }) => ({
      key: 'offline.label.setContainerLevel',
      args: { name: stockName ?? '?', level: levelName ?? '?' },
    }),
    rollback: ({ stockId }) => ({ type: 'setContainerLevel', args: { stockId } }),
    request: ({ stockId, containerId, level, label, updatedAt }) => ({
      method: 'PATCH',
      path: `/stock/${stockId}/containers/${containerId}/`,
      body: {
        ...(level != null && { level }),
        ...(label != null && { label }),
        client_created_at: new Date().toISOString(),
      },
      ifUnmodifiedSince: updatedAt,
    }),
    optimistic: (client, { stockId, containerId, level, label }) => {
      const id = Number(stockId)
      const snap = snapshotKeys(client, [['stock'], ['stock', id]])
      patchStock(client, id, (stock) => ({
        ...stock,
        open_containers: (stock.open_containers ?? []).map((c) =>
          c.id === containerId ? { ...c, ...(level != null && { level }), ...(label != null && { label }) } : c,
        ),
      }))
      return () => restoreKeys(client, snap)
    },
    onError: () => qc.invalidateQueries({ queryKey: ['stock'] }),
    onSuccess: (data, { stockId }) => storeStock(qc, data, stockId),
  })
}
