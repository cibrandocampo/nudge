import { useQueryClient } from '@tanstack/react-query'
import { registerRollback } from '../../offline/rollbacks'
import { localIsoDate } from '../../utils/time'
import { useOfflineMutation } from '../useOfflineMutation'
import { restoreKeys, snapshotKeys } from './_optimisticHelpers'
import { patchStock, refetchStock, storeStock } from './_containerCache'

registerRollback('openContainer', refetchStock)

/**
 * POST /api/stock/{id}/containers/ — open a bottle of a container stock.
 *
 * One sealed unit leaves the lots (the server applies the consumption order,
 * or `lotSelections` when the user picked one) and becomes an open bottle at
 * Full. The answer carries `consumption_id`: Undo is the existing undo of
 * that consumption. Queued offline there is no id yet, so no Undo.
 *
 * Optimistic: one sealed unit less and a Full bottle, dated today, marked
 * `pending` until the server answers with the real one.
 */
export function useOpenContainer() {
  const qc = useQueryClient()
  return useOfflineMutation({
    resourceKey: ({ stockId }) => `stock:${stockId}`,
    label: ({ stockName }) => ({ key: 'offline.label.openContainer', args: { name: stockName ?? '?' } }),
    rollback: ({ stockId }) => ({ type: 'openContainer', args: { stockId } }),
    request: ({ stockId, label = '', lotSelections }) => ({
      method: 'POST',
      path: `/stock/${stockId}/containers/`,
      body: { label, lot_selections: lotSelections, client_created_at: new Date().toISOString() },
    }),
    optimistic: (client, { stockId, label = '' }) => {
      const id = Number(stockId)
      const snap = snapshotKeys(client, [['stock'], ['stock', id]])
      patchStock(client, id, (stock) => ({
        ...stock,
        quantity: Math.max(0, (stock.quantity ?? 0) - 1),
        ...(stock.quantity_available != null && { quantity_available: Math.max(0, stock.quantity_available - 1) }),
        open_containers: [
          ...(stock.open_containers ?? []),
          { id: `pending-${Date.now()}`, label, level: 4, opened_on: localIsoDate(), discard_by: null, pending: true },
        ],
      }))
      return () => restoreKeys(client, snap)
    },
    onError: () => qc.invalidateQueries({ queryKey: ['stock'] }),
    onSuccess: (data, { stockId }) => {
      storeStock(qc, data, stockId)
      qc.invalidateQueries({ queryKey: ['stock-consumptions'] })
      qc.invalidateQueries({ queryKey: ['dashboard'] })
    },
  })
}
