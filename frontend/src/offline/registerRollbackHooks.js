/**
 * Side-effect imports: every queueable hook with a rollback factory needs
 * to be loaded before `discard(id, qc)` fires for the first time, so its
 * `registerRollback(...)` call runs and the registry is populated. Without
 * this, a user who reaches the pending panel without having visited the
 * page that uses the hook would only get the invalidate-only fallback
 * instead of the proper inverse.
 *
 * Only queueable hooks belong here: an online-only one never leaves an entry
 * in the queue to discard (#258).
 */
import '../hooks/mutations/useLogRoutine'
import '../hooks/mutations/useConsumeStock'
import '../hooks/mutations/useOpenContainer'
import '../hooks/mutations/useSetContainerLevel'
import '../hooks/mutations/useEmptyContainer'
