import i18next from 'i18next'

const LOCALE_MAP = { en: 'en-GB', es: 'es-ES', gl: 'gl-ES' }

export function getLocale() {
  return LOCALE_MAP[i18next.language] ?? i18next.language
}

/**
 * Formats a UTC ISO datetime string as a short absolute local date+time.
 * e.g. "25 Feb, 14:30" or "3 Jan 2025, 09:00" (year shown if different from current)
 */
export function formatAbsoluteDate(isoString) {
  if (!isoString) return '—'
  const d = new Date(isoString)
  const sameYear = d.getFullYear() === new Date().getFullYear()
  return d.toLocaleString(getLocale(), {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
    hour: '2-digit',
    minute: '2-digit',
  })
}

/**
 * Formats an ISO date or `YYYY-MM-DD` string as a short locale date.
 * Date-only strings are anchored at local midnight to avoid TZ drift.
 */
export function formatShortDate(isoString, { withYear = true, withDay = true } = {}) {
  if (!isoString) return ''
  const anchored =
    typeof isoString === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(isoString) ? `${isoString}T00:00:00` : isoString
  const d = new Date(anchored)
  if (Number.isNaN(d.getTime())) return ''
  const options = { month: 'short' }
  if (withDay) options.day = 'numeric'
  if (withYear) options.year = 'numeric'
  return d.toLocaleDateString(getLocale(), options)
}

/**
 * Formats a UTC ISO datetime string as a human-readable relative label.
 * The browser's local timezone is used automatically via the Date API.
 *
 * Bucketing strategy:
 *   - |diff| ≤ 1h overdue → "Due now"
 *   - |diff| ≤ 48h        → hours, rounded to integer
 *   - |diff| > 48h        → days, rounded to integer
 *   - 0 ≤ diff < 1h       → minutes (rounded)
 *
 * Days are always integers — once the user is more than two days off the
 * fractional part stops being useful information.
 */
export function formatRelativeTime(isoString) {
  if (!isoString) return i18next.t('time.neverLogged')
  const diffHours = (new Date(isoString) - new Date()) / 3_600_000

  if (diffHours < 0) {
    const absHours = Math.abs(diffHours)
    if (absHours <= 1) return i18next.t('time.dueNow')
    if (absHours <= 48) return i18next.t('time.overdueBy', { n: Math.round(absHours) })
    return i18next.t('time.overdueByDays', { n: Math.round(absHours / 24) })
  }
  if (diffHours < 1) return i18next.t('time.inMin', { n: Math.round(diffHours * 60) })
  // Use the rounded hour count for the bucket cutoff so a value that
  // rounds to 24h (e.g. 23.9999... after a few µs of test latency)
  // bumps into the "days" branch and renders as "In 1 day", not "In 24h".
  const roundedHours = Math.round(diffHours)
  if (roundedHours < 24) return i18next.t('time.inHours', { n: roundedHours })
  const days = Math.round(diffHours / 24)
  return days === 1 ? i18next.t('time.inDay') : i18next.t('time.inDays', { n: days })
}

/**
 * Formats a past moment (ms timestamp or ISO string) as "N ago", for
 * "when did this last happen" labels. Not `formatRelativeTime`: that one
 * reads a past time as a missed due date ("Due now", "Overdue by 3h").
 *
 *   - < 1 min (or in the future, clock skew) → "just now"
 *   - < 1h  → whole minutes
 *   - < 48h → whole hours
 *   - else  → whole days
 */
export function formatTimeAgo(value) {
  const minutes = Math.floor((Date.now() - new Date(value).getTime()) / 60_000)
  if (minutes < 1) return i18next.t('time.justNow')
  if (minutes < 60) return i18next.t('time.minAgo', { n: minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return i18next.t('time.hoursAgo', { n: hours })
  return i18next.t('time.daysAgo', { n: Math.floor(hours / 24) })
}

/** A date as `YYYY-MM-DD` in the device's own time zone (not UTC, unlike `toISOString`). */
export function localIsoDate(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

// The calendar date of `date` in `timeZone` (YYYY-MM-DD); en-CA formats it so.
function isoDateIn(date, timeZone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(date)
}

/**
 * A routine's `is_due` / `is_overdue` at `now`, by the server's rule
 * (`Routine.is_due` / `is_overdue`): never logged is both; overdue once the
 * due time has passed; due when that time falls today or earlier in the
 * owner's timezone. The server's flags are frozen when the response is
 * fetched, so a cached one (offline, or a page left open) goes stale while
 * `next_due_at` stays right.
 */
export function routineStatus(routine, now = new Date()) {
  if (!routine.next_due_at) return { is_due: true, is_overdue: true }
  const due = new Date(routine.next_due_at)
  const timeZone = routine.user_timezone || undefined
  return {
    is_due: isoDateIn(now, timeZone) >= isoDateIn(due, timeZone),
    is_overdue: now >= due,
  }
}
