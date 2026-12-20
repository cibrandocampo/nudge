import { useQueryClient } from '@tanstack/react-query'
import { useOfflineMutation } from '../useOfflineMutation'
import { restoreKeys, snapshotKeys } from './_optimisticHelpers'

/**
 * PATCH /api/stock/{id}/ — partial update (name, group, shared_with, …).
 *
 * Optimistic: patches the stock in both `['stock']` and `['stock', id]`.
 * On success also invalidates `['entries']` and `['stock-consumptions']`
 * because both carry `stock_name` (`routine.stock.name` on entries); a
 * rename otherwise leaves the audit page showing the old label.
 */
export function useUpdateStock() {
  const qc = useQueryClient()
  return useOfflineMutation({
    // Creating, editing and deleting need the server: only completing a routine and consuming
    // stock queue offline (#258).
    queueable: false,
    request: ({ stockId, patch, updatedAt }) => ({
      method: 'PATCH',
      path: `/stock/${stockId}/`,
      body: patch,
      ifUnmodifiedSince: updatedAt,
    }),
    optimistic: (client, { stockId, patch }) => {
      const id = Number(stockId)
      const snap = snapshotKeys(client, [['stock'], ['stock', id]])

      client.setQueryData(['stock'], (prev) => {
        if (!Array.isArray(prev)) return prev
        return prev.map((s) => (s.id === id ? { ...s, ...patch } : s))
      })
      client.setQueryData(['stock', id], (prev) => (prev ? { ...prev, ...patch } : prev))

      return () => restoreKeys(client, snap)
    },
    onSuccess: (data, { stockId }) => {
      qc.setQueryData(['stock'], (prev = []) => prev.map((s) => (s.id === data.id ? data : s)))
      qc.setQueryData(['stock', Number(stockId)], data)
      qc.invalidateQueries({ queryKey: ['dashboard'] })
      // Audit caches — `stock_name` appears on routine entries (via
      // `routine.stock.name`) and on every StockConsumption.
      qc.invalidateQueries({ queryKey: ['entries'] })
      qc.invalidateQueries({ queryKey: ['stock-consumptions'] })
    },
  })
}
