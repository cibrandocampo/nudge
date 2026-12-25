import { useQueryClient } from '@tanstack/react-query'
import { useOfflineMutation } from '../useOfflineMutation'

/** Approve or reject a waiting account (`action`). Needs the server. */
export function useSettleSignupRequest() {
  const qc = useQueryClient()
  return useOfflineMutation({
    queueable: false,
    request: ({ id, action }) => ({ method: 'POST', path: `/auth/signup-requests/${id}/${action}/` }),
    onSuccess: (_data, { id }) => {
      qc.setQueryData(['signup-requests'], (prev = []) => prev.filter((r) => r.id !== id))
    },
    // Another administrator may have settled it: show what is really waiting.
    onError: () => qc.invalidateQueries({ queryKey: ['signup-requests'] }),
  })
}
