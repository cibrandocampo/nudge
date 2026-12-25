import { useQuery } from '@tanstack/react-query'
import { api } from '../api/client'
import { useAuth } from '../contexts/AuthContext'

/** The accounts waiting for an administrator. Nobody else asks for them. */
export function useSignupRequests() {
  const { user } = useAuth()
  return useQuery({
    // Other people's emails: never saved on the device (query/queryClient.js, sw.js).
    queryKey: ['signup-requests'],
    queryFn: async () => {
      const res = await api.get('/auth/signup-requests/')
      if (!res.ok) {
        const err = new Error(`GET /auth/signup-requests/ failed (${res.status})`)
        err.status = res.status
        throw err
      }
      return res.json()
    },
    enabled: Boolean(user?.is_staff),
    // The count lives in the bottom bar, which never remounts: coming back to
    // the app is when it has to be right.
    refetchOnWindowFocus: true,
  })
}
