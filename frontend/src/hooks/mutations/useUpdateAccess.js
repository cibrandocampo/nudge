import { useMutationState, useQueryClient } from '@tanstack/react-query'
import { useOfflineMutation } from '../useOfflineMutation'

const UPDATE_ACCESS_KEY = ['access', 'update']

/**
 * Set what one sign-in method allows: `{ method, level }`. Needs the server.
 * `onError` is given here and not to `mutate`, which only tells about the last one.
 */
export function useUpdateAccess({ onError }) {
  const qc = useQueryClient()
  return useOfflineMutation({
    mutationKey: UPDATE_ACCESS_KEY,
    queueable: false,
    scope: { id: 'access' }, // in the order they were chosen
    request: ({ method, level }) => ({ method: 'PATCH', path: '/auth/access/', body: { [method]: level } }),
    onError,
    onSuccess: (access) => {
      qc.setQueryData(['access'], access)
      qc.invalidateQueries({ queryKey: ['auth-config'] }) // what the sign-in screen offers
    },
    // What there really is, whatever happened: a refusal may come from what another
    // administrator changed, and an error may hide a change that was saved.
    onSettled: () => qc.invalidateQueries({ queryKey: ['access'] }),
  })
}

/**
 * The changes on their way, `{ method: level }`. The page shows them over what
 * the server last said, so a refused one just goes away.
 */
export function usePendingLevels() {
  const pending = useMutationState({
    filters: { mutationKey: UPDATE_ACCESS_KEY, status: 'pending' },
    select: (mutation) => mutation.state.variables,
  })
  return Object.fromEntries(pending.map(({ method, level }) => [method, level]))
}
