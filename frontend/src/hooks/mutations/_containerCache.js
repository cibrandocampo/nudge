/**
 * Cache helpers shared by the container-stock mutations (open a bottle, set
 * its level, finish it): the same stock lives in the list (`['stock']`) and
 * the detail (`['stock', id]`), and both must move together.
 */

/** What is left in quarters, as the server computes it: sealed × 4 + open levels (Reserve = ½). */
export function remainingQuarters(stock) {
  const sealed = stock.quantity_available ?? stock.quantity ?? 0
  const open = (stock.open_containers ?? []).reduce((sum, c) => sum + (c.level === 0 ? 0.5 : c.level), 0)
  return sealed * 4 + open
}

/** Apply `change` to the stock in both caches, keeping `remaining_quarters` consistent. */
export function patchStock(qc, stockId, change) {
  const id = Number(stockId)
  const apply = (stock) => {
    if (!stock) return stock
    const next = change(stock)
    return next.remaining_quarters == null ? next : { ...next, remaining_quarters: remainingQuarters(next) }
  }
  qc.setQueryData(['stock'], (prev) => (Array.isArray(prev) ? prev.map((s) => (s.id === id ? apply(s) : s)) : prev))
  qc.setQueryData(['stock', id], (prev) => apply(prev))
}

/** Put the server's answer (the whole stock) in both caches; a queued answer leaves the optimistic state. */
export function storeStock(qc, data, stockId) {
  if (!data || data.__queued || !data.id) return
  qc.setQueryData(['stock'], (prev = []) => prev.map((s) => (s.id === data.id ? data : s)))
  qc.setQueryData(['stock', Number(stockId)], data)
}

/** Rollback of every container mutation: the server is the truth, refetch the stock. */
export function refetchStock(qc, { stockId }) {
  qc.invalidateQueries({ queryKey: ['stock'] })
  qc.invalidateQueries({ queryKey: ['stock', Number(stockId)] })
}
