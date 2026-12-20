import { useQueryClient } from '@tanstack/react-query'
import { registerRollback } from '../../offline/rollbacks'
import { useOfflineMutation } from '../useOfflineMutation'
import { restoreKeys, snapshotKeys } from './_optimisticHelpers'
import { patchStock, refetchStock, storeStock } from './_containerCache'

registerRollback('reopenContainer', refetchStock)

/** The server's order: by opening day, then by creation (ids grow with it). */
const byOpening = (a, b) => a.opened_on.localeCompare(b.opened_on) || a.id - b.id

/**
 * POST /api/stock/{id}/containers/{cid}/reopen/ — the Undo of a finished bottle.
 *
 * Queueable like the other undos (an undo of a consumption queues too); the
 * server action is idempotent, so a replayed entry is harmless. Keyed on the
 * stock, so it replays after the "empty" it undoes.
 * Optimistic: the bottle (as it was when emptied) is back in the open list.
 */
export function useReopenContainer() {
  const qc = useQueryClient()
  return useOfflineMutation({
    resourceKey: ({ stockId }) => `stock:${stockId}`,
    label: ({ stockName }) => ({ key: 'offline.label.reopenContainer', args: { name: stockName ?? '?' } }),
    rollback: ({ stockId }) => ({ type: 'reopenContainer', args: { stockId } }),
    request: ({ stockId, containerId }) => ({
      method: 'POST',
      path: `/stock/${stockId}/containers/${containerId}/reopen/`,
    }),
    optimistic: (client, { stockId, bottle }) => {
      const id = Number(stockId)
      const snap = snapshotKeys(client, [['stock'], ['stock', id]])
      patchStock(client, id, (stock) => ({
        ...stock,
        open_containers: [...(stock.open_containers ?? []).filter((c) => c.id !== bottle.id), bottle].sort(byOpening),
      }))
      return () => restoreKeys(client, snap)
    },
    onError: () => qc.invalidateQueries({ queryKey: ['stock'] }),
    onSuccess: (data, { stockId }) => {
      if (data?.__queued) return
      storeStock(qc, data, stockId)
      qc.invalidateQueries({ queryKey: ['dashboard'] })
    },
  })
}
