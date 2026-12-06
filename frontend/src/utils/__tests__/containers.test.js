import { describe, expect, it } from 'vitest'
import { containerOfferAsks, periodBody, periodDays, periodOf, splitPeriod } from '../containers'

describe('splitPeriod', () => {
  it('shows a period in the largest unit that divides it', () => {
    expect(splitPeriod(60)).toEqual({ amount: '2', unit: 'months' })
    expect(splitPeriod(28)).toEqual({ amount: '4', unit: 'weeks' })
    expect(splitPeriod(15)).toEqual({ amount: '15', unit: 'days' })
  })

  it('starts empty, in weeks, with no period', () => {
    expect(splitPeriod(null)).toEqual({ amount: '', unit: 'weeks' })
  })
})

describe('periodDays', () => {
  it('converts a whole positive amount', () => {
    expect(periodDays('2', 'months')).toBe(60)
    expect(periodDays('4', 'weeks')).toBe(28)
    expect(periodDays('10', 'days')).toBe(10)
  })

  it('refuses empty, zero, negative and fractional amounts', () => {
    for (const amount of ['', '0', '-3', '1.5', 'x']) expect(periodDays(amount, 'days')).toBeNull()
  })
})

describe('periodBody / periodOf', () => {
  it('a period, no limit, or not known', () => {
    expect(periodBody({ days: 28, noLimit: false })).toEqual({ use_within_days: 28, use_within_set: true })
    expect(periodBody({ days: null, noLimit: true })).toEqual({ use_within_days: null, use_within_set: true })
    expect(periodBody({ days: null, noLimit: false })).toEqual({ use_within_days: null, use_within_set: false })
    expect(periodBody(null)).toEqual({ use_within_days: null, use_within_set: false })
  })

  it('reads a stock back into the same shape', () => {
    expect(periodOf({ use_within_days: 28, use_within_set: true })).toEqual({ days: 28, noLimit: false })
    expect(periodOf({ use_within_days: null, use_within_set: true })).toEqual({ days: null, noLimit: true })
    expect(periodOf({ use_within_days: null, use_within_set: false })).toEqual({ days: null, noLimit: false })
    expect(periodOf(undefined)).toEqual({ days: null, noLimit: false })
  })
})

describe('containerOfferAsks', () => {
  const offer = { suggested_kind: 'container' }

  it('asks the kind and the period of a units stock with nothing recorded', () => {
    expect(containerOfferAsks({ kind: 'units', lots: [] }, offer)).toEqual({ kind: true, period: true })
  })

  it('a units stock with lots can no longer change: nothing to ask', () => {
    expect(containerOfferAsks({ kind: 'units', lots: [{ id: 1 }] }, offer)).toEqual({ kind: false, period: false })
  })

  it('a bottle with open bottles is only asked its period', () => {
    expect(containerOfferAsks({ kind: 'container', open_containers: [{ id: 1 }] }, offer)).toEqual({
      kind: false,
      period: true,
    })
  })

  it('a bottle whose period is already confirmed is not asked it again', () => {
    expect(containerOfferAsks({ kind: 'container', lots: [{ id: 1 }], use_within_set: true }, offer)).toEqual({
      kind: false,
      period: false,
    })
  })

  it('a bottle the agency calls units, still free, is asked to become units: no period', () => {
    expect(containerOfferAsks({ kind: 'container' }, { suggested_kind: 'units' })).toEqual({
      kind: true,
      period: false,
    })
  })
})
