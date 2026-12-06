import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '../../api/client'

/**
 * Answer the CIMA container offer of a stock: accept with the values the owner
 * confirms (`kind`, `useWithinDays` or `noLimit`), or decline (`accept: false`).
 *
 * **Online-only, like `useAnswerNameOffer`**: the question is answered with the
 * agency's sentence on screen; a queued answer could land after newer data
 * raised a different suggestion. Callers show the offer only while the server
 * is reachable.
 */
export function useAnswerContainerOffer() {
  const qc = useQueryClient()

  return useMutation({
    mutationFn: async ({ stockId, accept, kind, useWithinDays, noLimit }) => {
      const body = { accept }
      if (accept) {
        if (kind) body.kind = kind
        if (noLimit) body.no_limit = true
        else if (useWithinDays != null) body.use_within_days = useWithinDays
      }
      const res = await api.post(`/stock/${stockId}/container-offer/`, body)
      if (!res.ok) {
        const err = new Error(`Container offer ${stockId} failed`)
        err.status = res.status
        err.body = await res.json().catch(() => null)
        throw err
      }
      return res.json()
    },
    onSuccess: (data) => {
      qc.setQueryData(['stock', data.id], data)
      qc.setQueryData(['stock'], (prev = []) => prev.map((s) => (s.id === data.id ? data : s)))
      qc.invalidateQueries({ queryKey: ['stock'] })
      qc.invalidateQueries({ queryKey: ['dashboard'] })
    },
  })
}
