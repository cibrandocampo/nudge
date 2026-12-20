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
    // The response is the new product: add it to the list instead of a
    // refetch that would race this update.
    onSuccess: (data) => {
      qc.setQueryData(['stock'], (prev = []) => {
        if (prev.some((s) => s.id === data.id)) return prev
        return [...prev, data].sort((a, b) => a.name.localeCompare(b.name))
      })
    },
  })
}
