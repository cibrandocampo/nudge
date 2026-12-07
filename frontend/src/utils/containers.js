/** Container stocks (bottles, tubes): the open bottles' levels as the API stores them. */

/** Levels from empty to full: 0 Reserve … 4 Full. */
export const LEVELS = [0, 1, 2, 3, 4]
export const RESERVE = 0
export const FULL = 4

/** The translation key of a level's name ("Reserve", "¼", …, "Full"). */
export const levelKey = (level) => `container.level.${level}`

/** Units the "use within" period is typed in, with their length in days. */
export const PERIOD_UNITS = { months: 30, weeks: 7, days: 1 }

/**
 * A period in days shown in the largest unit that divides it: 60 → 2 months,
 * 28 → 4 weeks, 15 → 15 days. Null days → an empty amount in weeks.
 */
export function splitPeriod(days) {
  if (!days) return { amount: '', unit: 'weeks' }
  // Units run largest first, and whole days always divide by a day.
  const unit = Object.keys(PERIOD_UNITS).find((name) => days % PERIOD_UNITS[name] === 0)
  return { amount: String(days / PERIOD_UNITS[unit]), unit }
}

/** Days of a typed period; null when the amount is not a positive whole number. */
export function periodDays(amount, unit) {
  const n = Number(amount)
  if (!Number.isInteger(n) || n < 1) return null
  return n * PERIOD_UNITS[unit]
}

/**
 * The API fields of a "use within" value (`{ days, noLimit }`):
 * a period, "no limit" (set, no days), or not known yet (not set).
 */
export function periodBody(useWithin) {
  if (useWithin?.noLimit) return { use_within_days: null, use_within_set: true }
  if (useWithin?.days) return { use_within_days: useWithin.days, use_within_set: true }
  return { use_within_days: null, use_within_set: false }
}

/** The `{ days, noLimit }` value of a stock's stored period. */
export function periodOf(stock) {
  return {
    days: stock?.use_within_days ?? null,
    noLimit: Boolean(stock?.use_within_set && stock?.use_within_days == null),
  }
}

/**
 * What the agency's container suggestion still asks of a stock: the kind (only
 * while it can change — no lots, no open bottles) and the period after opening
 * (only for a stock that is, or would become, a bottle, and whose period is not
 * already confirmed). Nothing to ask → the offer is answered without showing it.
 */
export function containerOfferAsks(stock, offer) {
  const kindLocked = (stock.lots ?? []).length > 0 || (stock.open_containers ?? []).length > 0
  const kind = offer.suggested_kind !== stock.kind && !kindLocked
  const becomesContainer = kind ? offer.suggested_kind === 'container' : stock.kind === 'container'
  return { kind, period: becomesContainer && !stock.use_within_set }
}
