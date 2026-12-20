import { useQueryClient } from '@tanstack/react-query'
import { useOfflineMutation } from '../useOfflineMutation'
import { restoreKeys, snapshotKeys } from './_optimisticHelpers'
import { patchStock, storeStock } from './_containerCache'

/**
 * PATCH /api/stock/{id}/containers/{cid}/ with `label` — rename an open
 * bottle; an empty label leaves it named by the day it was opened.
 *
 * Renaming is an edit, so it needs the server (#258): offline it is refused
 * with the `OfflineError`, and the optimistic name is undone. The level's
 * time is not touched by a rename.
 */
export function useRenameContainer() {
  const qc = useQueryClient()
  return useOfflineMutation({
    queueable: false,
    request: ({ stockId, containerId, label }) => ({
      method: 'PATCH',
      path: `/stock/${stockId}/containers/${containerId}/`,
      body: { label },
    }),
    optimistic: (client, { stockId, containerId, label }) => {
      const id = Number(stockId)
      const snap = snapshotKeys(client, [['stock'], ['stock', id]])
      patchStock(client, id, (stock) => ({
        ...stock,
        open_containers: (stock.open_containers ?? []).map((c) => (c.id === containerId ? { ...c, label } : c)),
      }))
      return () => restoreKeys(client, snap)
    },
    onSuccess: (data, { stockId }) => storeStock(qc, data, stockId),
  })
}
