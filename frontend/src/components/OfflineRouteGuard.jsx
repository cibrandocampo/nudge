import { Activity, useState } from 'react'
import { useServerReachable } from '../hooks/useServerReachable'
import OfflineLockedPlaceholder from './OfflineLockedPlaceholder'

/**
 * Route-level offline gate. Renders ``children`` while the backend is
 * reachable; shows ``<OfflineLockedPlaceholder>`` while it isn't.
 *
 * Used to wrap routes whose actions are not queueable (settings save,
 * password change, push subscribe) or whose UX assumes fresh server
 * data (history with paginated fetches). The user gets a clear "not
 * available offline" page instead of a half-broken view.
 *
 * A page that was already open is hidden, not unmounted: what the user was
 * typing is there when the server answers again (#260). ``Activity`` stops
 * its effects (listeners, queries) meanwhile. A page opened with the server
 * down is never mounted (so each route gives its guard a `key`).
 */
export default function OfflineRouteGuard({ children }) {
  const reachable = useServerReachable()
  const [opened, setOpened] = useState(reachable)
  if (reachable && !opened) setOpened(true)
  return (
    <>
      {!reachable && <OfflineLockedPlaceholder />}
      {opened && <Activity mode={reachable ? 'visible' : 'hidden'}>{children}</Activity>}
    </>
  )
}
