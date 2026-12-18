import {
  formatAbsoluteDate,
  formatRelativeTime,
  formatShortDate,
  formatTimeAgo,
  localIsoDate,
  routineStatus,
} from '../time'

describe('formatAbsoluteDate', () => {
  it('returns dash for null', () => {
    expect(formatAbsoluteDate(null)).toBe('—')
  })

  it('returns dash for undefined', () => {
    expect(formatAbsoluteDate(undefined)).toBe('—')
  })

  it('returns dash for empty string', () => {
    expect(formatAbsoluteDate('')).toBe('—')
  })

  it('formats a date in the current year without year', () => {
    const now = new Date()
    const iso = new Date(now.getFullYear(), 1, 25, 14, 30).toISOString()
    const result = formatAbsoluteDate(iso)
    expect(result).toBeTruthy()
    expect(result).not.toBe('—')
  })

  it('formats a date in a different year with year', () => {
    const iso = '2020-03-15T09:00:00Z'
    const result = formatAbsoluteDate(iso)
    expect(result).toContain('2020')
  })
})

describe('formatRelativeTime', () => {
  it('returns "Never logged" for null', () => {
    expect(formatRelativeTime(null)).toBe('Never logged')
  })

  it('returns "Due now" for a time slightly in the past (< 1h)', () => {
    const thirtyMinAgo = new Date(Date.now() - 30 * 60000).toISOString()
    expect(formatRelativeTime(thirtyMinAgo)).toBe('Due now')
  })

  it('returns overdue for a time more than 1h in the past', () => {
    const threeHoursAgo = new Date(Date.now() - 3 * 3600000).toISOString()
    expect(formatRelativeTime(threeHoursAgo)).toMatch(/Overdue by 3h/)
  })

  it('returns minutes for < 1h in the future', () => {
    const inThirtyMin = new Date(Date.now() + 30 * 60000).toISOString()
    expect(formatRelativeTime(inThirtyMin)).toMatch(/In 30 min/)
  })

  it('returns hours for < 24h in the future', () => {
    const inFiveHours = new Date(Date.now() + 5 * 3600000).toISOString()
    expect(formatRelativeTime(inFiveHours)).toMatch(/In 5h/)
  })

  it('returns "In 1 day" for ~24h in the future', () => {
    const inOneDay = new Date(Date.now() + 24 * 3600000).toISOString()
    expect(formatRelativeTime(inOneDay)).toBe('In 1 day')
  })

  it('returns N days for multiple days in the future', () => {
    const inThreeDays = new Date(Date.now() + 72 * 3600000).toISOString()
    expect(formatRelativeTime(inThreeDays)).toMatch(/In 3 days/)
  })

  // Bucketing past hours → days when overdue exceeds 48h. Without this, raw
  // hour counts like "Overdue by 174h" become unreadable. 1-decimal precision
  // (e.g. 1.5 days) keeps the signal accurate.
  it('returns hours for overdue between 1h and 48h', () => {
    const overdue40h = new Date(Date.now() - 40 * 3600000).toISOString()
    expect(formatRelativeTime(overdue40h)).toMatch(/Overdue by 40h/)
  })

  it('returns "Overdue by 2 days" for overdue exactly at 48h boundary', () => {
    // 48h is the bucket cutoff (inclusive — still hours), 49h flips to days.
    const overdue49h = new Date(Date.now() - 49 * 3600000).toISOString()
    expect(formatRelativeTime(overdue49h)).toMatch(/Overdue by 2 days/)
  })

  it('rounds to integer days for overdue beyond 48h', () => {
    // 174h / 24 = 7.25 → 7. Days are always integer; decimals stop being
    // useful once the user is more than two days off.
    const overdue174h = new Date(Date.now() - 174 * 3600000).toISOString()
    expect(formatRelativeTime(overdue174h)).toMatch(/Overdue by 7 days/)
  })

  it('rounds the half-day case up — 60h overdue → "Overdue by 3 days"', () => {
    // 60h / 24 = 2.5. Math.round(2.5) === 3 in JS — the rounding rule is
    // explicit: nearest integer, ties round up. Freeze the clock so the
    // diff is EXACTLY 2.5 days: with the real clock, the µs of latency
    // between capturing Date.now() and formatRelativeTime's own new Date()
    // drops it to 2.4999… → rounds to 2 → flaky (fails under CI latency).
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const overdue60h = new Date(Date.now() - 60 * 3600000).toISOString()
    expect(formatRelativeTime(overdue60h)).toMatch(/Overdue by 3 days/)
    vi.useRealTimers()
  })

  it('rounds non-integer days to integer in the future direction too', () => {
    // 36h / 24 = 1.5 → Math.round = 2 → "In 2 days". Freeze the clock so the
    // diff lands EXACTLY on 1.5 (see the 60h case above for why).
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const inOneAndAHalfDays = new Date(Date.now() + 36 * 3600000).toISOString()
    expect(formatRelativeTime(inOneAndAHalfDays)).toMatch(/In 2 days/)
    vi.useRealTimers()
  })
})

describe('formatShortDate', () => {
  it('returns empty string for null/undefined/empty', () => {
    expect(formatShortDate(null)).toBe('')
    expect(formatShortDate(undefined)).toBe('')
    expect(formatShortDate('')).toBe('')
  })

  it('returns empty string for an invalid date string', () => {
    expect(formatShortDate('not-a-date')).toBe('')
  })

  it('formats a YYYY-MM-DD date with day, short month and year by default', () => {
    const out = formatShortDate('2025-03-15')
    expect(out).toContain('2025')
    expect(out).toContain('15')
    expect(out.toLowerCase()).toMatch(/mar/)
  })

  it('omits the year when withYear is false', () => {
    const out = formatShortDate('2025-03-15', { withYear: false })
    expect(out).not.toContain('2025')
    expect(out).toContain('15')
  })

  it('omits the day when withDay is false', () => {
    const out = formatShortDate('2025-03-15', { withDay: false })
    expect(out).not.toContain('15')
    expect(out).toContain('2025')
  })

  it('accepts a full ISO datetime string', () => {
    const out = formatShortDate('2020-03-15T09:00:00Z')
    expect(out).toContain('2020')
  })
})

describe('formatTimeAgo', () => {
  const ago = (ms) => Date.now() - ms

  it('returns "just now" under a minute', () => {
    expect(formatTimeAgo(ago(30_000))).toBe('just now')
  })

  it('returns "just now" for a moment slightly in the future (clock skew)', () => {
    expect(formatTimeAgo(Date.now() + 5_000)).toBe('just now')
  })

  it('returns whole minutes under an hour', () => {
    expect(formatTimeAgo(ago(5 * 60_000 + 40_000))).toBe('5 min ago')
  })

  it('returns whole hours under 48h', () => {
    expect(formatTimeAgo(ago(3 * 3_600_000 + 50 * 60_000))).toBe('3h ago')
  })

  it('returns whole days from 48h on', () => {
    expect(formatTimeAgo(ago(3 * 86_400_000 + 3_600_000))).toBe('3 days ago')
  })

  it('accepts an ISO string', () => {
    expect(formatTimeAgo(new Date(ago(10 * 60_000)).toISOString())).toBe('10 min ago')
  })
})

describe('localIsoDate', () => {
  it('uses the local calendar day, padded', () => {
    expect(localIsoDate(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
    expect(localIsoDate(new Date(2026, 11, 31, 0, 1))).toBe('2026-12-31')
  })

  it('defaults to today', () => {
    expect(localIsoDate()).toBe(localIsoDate(new Date()))
  })
})

describe('routineStatus', () => {
  // 18 Dec 2026, 22:30 UTC: 23:30 in Madrid, 17:30 in New York.
  const now = new Date('2026-12-18T22:30:00Z')
  const at = (next_due_at, user_timezone = 'UTC') => routineStatus({ next_due_at, user_timezone }, now)

  it('a routine never logged is due and overdue', () => {
    expect(at(null)).toEqual({ is_due: true, is_overdue: true })
  })

  it('past its due time it is due and overdue', () => {
    expect(at('2026-12-18T21:30:00Z')).toEqual({ is_due: true, is_overdue: true })
    expect(at('2026-12-10T08:00:00Z')).toEqual({ is_due: true, is_overdue: true })
  })

  it('exactly at its due time it is overdue', () => {
    expect(at('2026-12-18T22:30:00Z')).toEqual({ is_due: true, is_overdue: true })
  })

  it('later today it is due, not overdue', () => {
    expect(at('2026-12-18T23:30:00Z')).toEqual({ is_due: true, is_overdue: false })
  })

  it('on a later day it is neither', () => {
    expect(at('2026-12-20T09:00:00Z')).toEqual({ is_due: false, is_overdue: false })
  })

  // 00:30 UTC on the 19th: tomorrow in UTC and in Madrid (01:30), still the 18th in New York (19:30).
  it.each([
    ['UTC', false],
    ['Europe/Madrid', false],
    ['America/New_York', true],
  ])("'today' is the owner's day: in %s is_due is %s", (timeZone, isDue) => {
    expect(at('2026-12-19T00:30:00Z', timeZone)).toEqual({ is_due: isDue, is_overdue: false })
  })
})
