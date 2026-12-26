import { ConflictError, OfflineError } from '../api/errors'

// Map of backend `body.code` values to i18n keys. Add an entry here
// (plus the 3-language string) whenever a viewset starts returning a new
// `code` literal so the UI surfaces a translated, contextual message
// instead of the generic fallback. Codes without an entry fall through
// to `body.detail` (always English) → fallbackKey.
const ERROR_CODE_I18N_KEYS = {
  insufficient_stock: 'errors.insufficientStock',
  lot_unavailable: 'errors.lotUnavailable',
  lot_expired: 'errors.lotExpired',
  routine_consumption: 'errors.routineConsumption',
  level_outdated: 'errors.levelOutdated',
  container_finished: 'errors.containerFinished',
  method_off: 'errors.methodOff',
  last_admin: 'errors.lastAdmin',
  no_site_url: 'errors.noSiteUrl',
}

/**
 * Returns a translated, user-facing message for an error caught from a
 * mutation/fetch. Resolution order:
 *
 *   1. ``OfflineError`` → ``offline.actionUnavailable``; ``ConflictError`` (412) →
 *      ``errors.editedElsewhere`` (the caller's mutation has reloaded the data).
 *   2. ``err.body.code`` matches an entry in ``ERROR_CODE_I18N_KEYS`` →
 *      translated message with ``err.body`` passed as i18n args (so the
 *      string can interpolate fields like ``required`` / ``available``).
 *   3. ``err.body.detail`` (a human string the backend already crafted) →
 *      shown verbatim. English-only; consumers wanting localisation must
 *      add the code to ``ERROR_CODE_I18N_KEYS``.
 *   4. ``fallbackKey`` (default ``common.actionError``) — generic.
 */
export function errorToastMessage(err, t, fallbackKey = 'common.actionError') {
  if (err instanceof OfflineError) return t('offline.actionUnavailable')
  if (err instanceof ConflictError) return t('errors.editedElsewhere')
  const body = err?.body
  if (body && typeof body === 'object') {
    const key = ERROR_CODE_I18N_KEYS[body.code]
    if (key) return t(key, body)
    if (typeof body.detail === 'string' && body.detail.length > 0) return body.detail
  }
  return t(fallbackKey)
}

/**
 * Message for a queue entry that ended in `status: 'error'`. The sync worker
 * stores a backend `code` as `errorMessage` (with the response body as
 * `errorArgs`) when the refusal carried one; a mapped code is translated like
 * `errorToastMessage` does. Anything else (`HTTP 400`, a thrown message) is
 * technical detail with no translation, shown as stored.
 */
export function queueErrorMessage(entry, t) {
  const key = ERROR_CODE_I18N_KEYS[entry.errorMessage]
  if (key) return t(key, entry.errorArgs ?? {})
  return entry.errorMessage
}

/**
 * Toast message when confirming a routine cannot go ahead (see
 * `routineLotDecision`): nothing consumable left in the cached stock reads as
 * the server's `insufficient_stock` would; a stock that is not cached at all
 * — no lots to offer in the picker — gets the generic message.
 */
export function lotDecisionError(decision, routine, t) {
  if (decision.action === 'insufficient') {
    return t('errors.insufficientStock', { required: routine.stock_usage, available: 0 })
  }
  return t('common.actionError')
}
