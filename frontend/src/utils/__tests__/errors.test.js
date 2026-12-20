import { describe, expect, it, vi } from 'vitest'
import { ConflictError, OfflineError } from '../../api/errors'
import { errorToastMessage, lotDecisionError, queueErrorMessage } from '../errors'

describe('errorToastMessage', () => {
  it('returns the offline message when the error is an OfflineError', () => {
    const t = vi.fn((key) => key)
    expect(errorToastMessage(new OfflineError(), t)).toBe('offline.actionUnavailable')
    expect(t).toHaveBeenCalledWith('offline.actionUnavailable')
  })

  it('returns the default fallback for any non-OfflineError', () => {
    const t = vi.fn((key) => key)
    expect(errorToastMessage(new Error('boom'), t)).toBe('common.actionError')
    expect(t).toHaveBeenCalledWith('common.actionError')
  })

  it('uses the provided fallbackKey when not an OfflineError', () => {
    const t = vi.fn((key) => key)
    expect(errorToastMessage(new Error('save failed'), t, 'settings.errorSave')).toBe('settings.errorSave')
    expect(t).toHaveBeenCalledWith('settings.errorSave')
  })

  it('still returns the offline message when fallbackKey is provided but error is offline', () => {
    const t = vi.fn((key) => key)
    expect(errorToastMessage(new OfflineError(), t, 'settings.errorSave')).toBe('offline.actionUnavailable')
  })

  it('translates the body.code "insufficient_stock" with the i18n key + body args', () => {
    const t = vi.fn((key, args) => `[${key}] required=${args?.required} available=${args?.available}`)
    const err = new Error('HTTP 422')
    err.status = 422
    err.body = {
      detail: 'Insufficient stock to log this routine.',
      code: 'insufficient_stock',
      required: 5,
      available: 0,
    }
    expect(errorToastMessage(err, t)).toBe('[errors.insufficientStock] required=5 available=0')
    expect(t).toHaveBeenCalledWith('errors.insufficientStock', err.body)
  })

  it('translates the body.code "lot_unavailable" instead of showing its English detail', () => {
    const t = vi.fn((key) => `[${key}]`)
    const err = new Error('HTTP 422')
    err.body = { detail: 'Lot no longer available.', code: 'lot_unavailable', lot_ids: [10] }
    expect(errorToastMessage(err, t)).toBe('[errors.lotUnavailable]')
  })

  it('falls back to body.detail when the code is unknown but a detail string exists', () => {
    const t = vi.fn((key) => key)
    const err = new Error('HTTP 400')
    err.body = { detail: 'Invalid stock item.', code: 'unknown_code_not_in_map' }
    expect(errorToastMessage(err, t)).toBe('Invalid stock item.')
  })

  it('falls back to body.detail when the body has no code at all', () => {
    const t = vi.fn((key) => key)
    const err = new Error('HTTP 400')
    err.body = { detail: 'Cannot be in the future.' }
    expect(errorToastMessage(err, t)).toBe('Cannot be in the future.')
  })

  it('falls back to fallbackKey when body has no detail string and no recognised code', () => {
    const t = vi.fn((key) => key)
    const err = new Error('HTTP 500')
    err.body = { code: 'mystery' }
    expect(errorToastMessage(err, t)).toBe('common.actionError')
  })
})

describe('queueErrorMessage', () => {
  it('translates a mapped code with the stored body as args', () => {
    const t = vi.fn((key, args) => `[${key}] available=${args.available}`)
    const entry = { errorMessage: 'insufficient_stock', errorArgs: { code: 'insufficient_stock', available: 1 } }
    expect(queueErrorMessage(entry, t)).toBe('[errors.insufficientStock] available=1')
  })

  it('passes empty args when a mapped code was stored without a body', () => {
    const t = vi.fn((key) => key)
    expect(queueErrorMessage({ errorMessage: 'insufficient_stock' }, t)).toBe('errors.insufficientStock')
    expect(t).toHaveBeenCalledWith('errors.insufficientStock', {})
  })

  it('says someone else changed it when the server refused a stale edit (412)', () => {
    const t = vi.fn((key) => key)
    expect(errorToastMessage(new ConflictError({ id: 1 }), t)).toBe('errors.editedElsewhere')
  })

  it('translates a queued bottle reading refused as outdated', () => {
    const t = vi.fn((key) => key)
    expect(queueErrorMessage({ errorMessage: 'level_outdated' }, t)).toBe('errors.levelOutdated')
  })

  it('translates a bottle reading refused as outdated in a toast', () => {
    const t = vi.fn((key) => key)
    expect(errorToastMessage({ body: { code: 'level_outdated' } }, t)).toBe('errors.levelOutdated')
  })

  it('translates a queued action on a bottle already finished', () => {
    const t = vi.fn((key) => key)
    expect(queueErrorMessage({ errorMessage: 'container_finished' }, t)).toBe('errors.containerFinished')
  })

  it('translates an action on a bottle already finished in a toast', () => {
    const t = vi.fn((key) => key)
    expect(errorToastMessage({ body: { code: 'container_finished' } }, t)).toBe('errors.containerFinished')
  })

  it('shows an unmapped message as stored, untranslated', () => {
    const t = vi.fn((key) => key)
    expect(queueErrorMessage({ errorMessage: 'HTTP 400' }, t)).toBe('HTTP 400')
    expect(t).not.toHaveBeenCalled()
  })
})

describe('lot_expired', () => {
  const body = { detail: 'Lot expired.', code: 'lot_expired', lot_ids: [3] }

  it('translates a live lot_expired refusal instead of showing its English detail', () => {
    const t = vi.fn((key) => `[${key}]`)
    const err = new Error('HTTP 422')
    err.body = body
    expect(errorToastMessage(err, t)).toBe('[errors.lotExpired]')
  })

  it('translates a queue entry refused with lot_expired', () => {
    const t = vi.fn((key) => `[${key}]`)
    expect(queueErrorMessage({ errorMessage: 'lot_expired', errorArgs: body }, t)).toBe('[errors.lotExpired]')
  })
})

describe('routine_consumption', () => {
  // A routine's consumption is undone and annotated from the routine only: a
  // stale client that still offers it gets the 409, said in the user's language.
  const body = { detail: 'Undo it from the routine.', code: 'routine_consumption' }

  it('translates a live refusal instead of showing its English detail', () => {
    const t = vi.fn((key) => `[${key}]`)
    const err = new Error('HTTP 409')
    err.body = body
    expect(errorToastMessage(err, t)).toBe('[errors.routineConsumption]')
  })

  it('translates a queue entry refused with routine_consumption', () => {
    const t = vi.fn((key) => `[${key}]`)
    expect(queueErrorMessage({ errorMessage: 'routine_consumption', errorArgs: body }, t)).toBe(
      '[errors.routineConsumption]',
    )
  })
})

describe('lotDecisionError', () => {
  it('reads nothing consumable as insufficient stock, with the routine usage as required', () => {
    const t = vi.fn((key, args) => `[${key}] required=${args.required} available=${args.available}`)
    expect(lotDecisionError({ action: 'insufficient' }, { stock_usage: 2 }, t)).toBe(
      '[errors.insufficientStock] required=2 available=0',
    )
  })

  it('falls back to the generic message when the lots are not known', () => {
    const t = vi.fn((key) => key)
    expect(lotDecisionError({ action: 'unavailable' }, { stock_usage: 2 }, t)).toBe('common.actionError')
  })
})
