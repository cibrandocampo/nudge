import { useQueryClient } from '@tanstack/react-query'
import { registerRollback } from '../../offline/rollbacks'
import { useOfflineMutation } from '../useOfflineMutation'
import { restoreKeys, snapshotKeys } from './_optimisticHelpers'
import { patchStock, refetchStock, storeStock } from './_containerCache'

registerRollback('setContainerLevel', refetchStock)

/**
 * PATCH /api/stock/{id}/containers/{cid}/ — say how full an open bottle is.
 *
 * The reading carries the time it was taken (`client_created_at`): the server
 * keeps the latest reading by that time, so one queued offline while someone
 * else set the bottle later is refused (`level_outdated`) and the pending
 * panel says why.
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
    request: ({ stockId, containerId, level }) => ({
      method: 'PATCH',
      path: `/stock/${stockId}/containers/${containerId}/`,
      body: { level, client_created_at: new Date().toISOString() },
    }),
    optimistic: (client, { stockId, containerId, level }) => {
      const id = Number(stockId)
      const snap = snapshotKeys(client, [['stock'], ['stock', id]])
      patchStock(client, id, (stock) => ({
        ...stock,
        open_containers: (stock.open_containers ?? []).map((c) => (c.id === containerId ? { ...c, level } : c)),
      }))
      return () => restoreKeys(client, snap)
    },
    onError: () => qc.invalidateQueries({ queryKey: ['stock'] }),
    onSuccess: (data, { stockId }) => storeStock(qc, data, stockId),
  })
}
