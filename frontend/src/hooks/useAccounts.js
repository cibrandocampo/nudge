import { useQuery } from '@tanstack/react-query'
import { api } from '../api/client'
import { useAuth } from '../contexts/AuthContext'

async function getJson(path) {
  const res = await api.get(path)
  if (!res.ok) {
    const err = new Error(`GET ${path} failed (${res.status})`)
    err.status = res.status
    throw err
  }
  return res.json()
}

/** Every account, for administrators. Nobody else asks for them. */
export function useAccounts(options) {
  const { user } = useAuth()
  return useQuery({
    // Other people's emails: never saved on the device (query/queryClient.js, sw.js).
    queryKey: ['accounts'],
    queryFn: () => getJson('/auth/users/'),
    enabled: Boolean(user?.is_staff),
    // The count of those waiting lives in the bottom bar, which never remounts:
    // coming back to the app is when it has to be right.
    refetchOnWindowFocus: true,
    ...options,
  })
}

const countWaiting = (accounts) => accounts.filter((account) => account.state === 'waiting').length

/** How many wait for an administrator; undefined until known. */
export function useWaitingCount() {
  return useAccounts({ select: countWaiting }).data
}

/** What each sign-in method allows. */
export function useAccess() {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['access'],
    queryFn: () => getJson('/auth/access/'),
    enabled: Boolean(user?.is_staff),
  })
}
