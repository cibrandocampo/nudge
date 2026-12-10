import { useQueryClient } from '@tanstack/react-query'
import { periodBody } from '../../utils/containers'
import { useOfflineMutation } from '../useOfflineMutation'

export function useCreateStock() {
  const qc = useQueryClient()
  return useOfflineMutation({
    queueable: false,
    request: ({ name, category, myGroups, gtin, nationalCode, defaultLotQuantity, kind, useWithin }) => ({
      method: 'POST',
      path: '/stock/',
      body: {
        name,
        // Medical or other (step ①); the server decides what a code means by it.
        category,
        my_groups: myGroups ?? [],
        // Optional product identity. `''` and `null` are what the serializer
        // treats as "not known yet", so an untouched form sends exactly that.
        gtin: gtin ?? '',
        national_code: nationalCode ?? '',
        default_lot_quantity: defaultLotQuantity ?? null,
        // Counted in units unless said otherwise; a bottle may carry its
        // period after opening (`periodBody`).
        kind: kind ?? 'units',
        ...periodBody(useWithin),
      },
    }),
    onSuccess: (data) => {
      if (data && !data.__queued) {
        // Append the server's response directly — the response body IS the
        // canonical new resource. Avoid a follow-up invalidate+refetch that
        // would just race this setQueryData.
        qc.setQueryData(['stock'], (prev = []) => {
          if (prev.some((s) => s.id === data.id)) return prev
          return [...prev, data].sort((a, b) => a.name.localeCompare(b.name))
        })
      } else {
        qc.invalidateQueries({ queryKey: ['stock'] })
      }
    },
  })
}
