import { useTranslation } from 'react-i18next'
import layout from '../styles/layout.module.css'
import cx from '../utils/cx'
import { useServerReachable } from '../hooks/useServerReachable'
import OfflineLockedPlaceholder from './OfflineLockedPlaceholder'
import Spinner from './Spinner'

/**
 * Wraps the common `isLoading / isError / !data` guard pattern from
 * detail and form pages. Returns:
 *   - <Spinner /> when isLoading.
 *   - <OfflineLockedPlaceholder /> when the server is unreachable and the
 *     query ended with nothing to show (an error, or no data: no copy on
 *     the device either). A 404 is a live answer, so it never lands here.
 *   - notFoundKey-translated message when isError && error.status===404
 *     (the resource is definitively gone — show even if `data` is still
 *     present in cache from a previous fetch).
 *   - children (degraded mode) when isError but `data` is still
 *     available — TanStack Query keeps the last successful payload in
 *     cache (rehydrated from IndexedDB). The global OfflineBanner
 *     conveys the staleness; rendering data is preferable to a wall of
 *     error text the user can't act on.
 *   - errorKey-translated message when isError and there is no `data`.
 *   - notFoundKey message when notFound is true (no error, no data).
 *   - children when the query has resolved successfully.
 */
export default function QueryHandler({
  isLoading,
  isError,
  error,
  data,
  notFound = false,
  notFoundKey,
  errorKey = 'common.error',
  children,
}) {
  const { t } = useTranslation()
  const reachable = useServerReachable()
  const hasData = data !== undefined && data !== null
  if (isLoading) return <Spinner />
  if (!reachable && !hasData && (isError || notFound)) return <OfflineLockedPlaceholder />
  if (isError && error?.status === 404 && notFoundKey) {
    return <h1 className={cx(layout.muted, layout.pageMessage)}>{t(notFoundKey)}</h1>
  }
  if (isError && hasData) {
    return children
  }
  if (isError) return <h1 className={cx(layout.muted, layout.pageMessage)}>{t(errorKey)}</h1>
  if (notFound && notFoundKey) {
    return <h1 className={cx(layout.muted, layout.pageMessage)}>{t(notFoundKey)}</h1>
  }
  return children
}
