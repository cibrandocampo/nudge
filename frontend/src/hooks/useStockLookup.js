import { api } from '../api/client'
import { lookupQuery } from '../utils/stockLookup'

/**
 * What the server knows about a product before its stock exists
 * (`GET /stock/lookup/`: CIMA for medicines, Open Food Facts otherwise).
 *
 * A plain function, not a cached query: each scan is a one-off, and an answer
 * must never be replayed from the offline cache for another pack. `signal`
 * lets "Fill in by hand" stop waiting. Rejects on any non-2xx with its
 * `status`; an upstream that is off or down is a 200 with `unavailable`.
 */
export async function lookupProduct({ category, gtin, cn, signal }) {
  const res = await api.get(`/stock/lookup/?${lookupQuery({ category, gtin, cn })}`, { signal })
  if (!res.ok) {
    const err = new Error(`GET stock lookup failed (${res.status})`)
    err.status = res.status
    throw err
  }
  return res.json()
}
