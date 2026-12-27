import { useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../../contexts/AuthContext'
import { useOfflineMutation } from '../useOfflineMutation'

const REQUESTS = {
  create: ({ body }) => ({ method: 'POST', path: '/auth/users/', body }),
  update: ({ id, body }) => ({ method: 'PATCH', path: `/auth/users/${id}/`, body }),
  delete: ({ id }) => ({ method: 'DELETE', path: `/auth/users/${id}/` }),
  approve: ({ id }) => ({ method: 'POST', path: `/auth/users/${id}/approve/` }),
  reject: ({ id }) => ({ method: 'POST', path: `/auth/users/${id}/reject/` }),
  sendLink: ({ id }) => ({ method: 'POST', path: `/auth/users/${id}/send-link/` }),
}

/** What an administrator does to an account: `{ action, id, body }`. Needs the server. */
export function useAccountMutation() {
  const qc = useQueryClient()
  const { user } = useAuth()
  return useOfflineMutation({
    queueable: false,
    request: (vars) => REQUESTS[vars.action](vars),
    onSuccess: (account, { action, id }) => {
      if (action === 'sendLink') return
      qc.setQueryData(['accounts'], (accounts = []) => {
        const others = accounts.filter((other) => other.id !== (account?.id ?? id))
        return account ? [...others, account] : others
      })
      if (id === user?.id) qc.invalidateQueries({ queryKey: ['me'] })
    },
    // Another administrator may have changed it: show what there really is.
    onError: () => qc.invalidateQueries({ queryKey: ['accounts'] }),
  })
}
