import { useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import EmptyCard from '../components/EmptyCard'
import Icon from '../components/Icon'
import LotConsumeModal from '../components/LotConsumeModal'
import OfflineLockedPlaceholder from '../components/OfflineLockedPlaceholder'
import RoutineCard from '../components/RoutineCard'
import Spinner from '../components/Spinner'
import { useToast } from '../components/useToast'
import { useRoutines } from '../hooks/useRoutines'
import { useDashboard } from '../hooks/useDashboard'
import { useNow } from '../hooks/useNow'
import { useServerReachable } from '../hooks/useServerReachable'
import { useStockList } from '../hooks/useStock'
import { useLogRoutine } from '../hooks/mutations/useLogRoutine'
import { useUndoLogRoutine } from '../hooks/mutations/useUndoLogRoutine'
import cx from '../utils/cx'
import { errorToastMessage, lotDecisionError } from '../utils/errors'
import { vibrateIfOutOfStock, vibrateRefused } from '../utils/haptics'
import { expiryToday, findCachedStock, routineLotDecision } from '../utils/lotsForSelection'
import { routineStatus } from '../utils/time'
import buttons from '../styles/buttons.module.css'
import layout from '../styles/layout.module.css'
import s from './DashboardPage.module.css'
import ContainerSheet from '../components/ContainerSheet'

// How long a just-completed routine stays highlighted in its new place. The
// card's flash animation lasts the same (`--highlight-ms`).
export const HIGHLIGHT_MS = 1200

export default function DashboardPage() {
  const { t } = useTranslation()
  const { showToast } = useToast()
  const { data, isLoading, isError } = useDashboard()
  const reachable = useServerReachable()
  const queryClient = useQueryClient()
  // Keep full routine list warm so the router detail page loads instantly.
  // Also feeds the dashboard's empty-state decision: the server's `due` +
  // `upcoming` lists may be both empty because the user just completed a
  // routine (positive "all caught up") or because they've never created
  // one (suggest creating) — we tell them apart from the full list count.
  const { data: allRoutinesData = [] } = useRoutines()
  // Keep the stock cache warm so the lot-selection modal can derive its
  // list from `['stock', id].lots` without an extra HTTP call — and still
  // work offline if the user hasn't visited the inventory page yet.
  useStockList()

  const [completing, setCompleting] = useState(null)
  const [lotModal, setLotModal] = useState(null)
  const [highlightId, setHighlightId] = useState(null)

  useEffect(() => {
    if (highlightId == null) return undefined
    const timer = setTimeout(() => setHighlightId(null), HIGHLIGHT_MS)
    return () => clearTimeout(timer)
  }, [highlightId])

  const logMutation = useLogRoutine()
  // The stock whose "How much is left?" sheet is open (a routine on a bottle).
  const [sheetStockId, setSheetStockId] = useState(null)
  const undoLogMutation = useUndoLogRoutine()

  // The sections and the status colours by the clock, not by the server's flags, which a cached
  // response (offline, or a page left open) keeps from the moment it was fetched.
  const now = useNow()
  const { dueList, upcomingList } = useMemo(() => {
    const all = [...(data?.due ?? []), ...(data?.upcoming ?? [])].map((r) => ({ ...r, ...routineStatus(r, now) }))
    return {
      dueList: all.filter((r) => r.is_due),
      // Sorted again: a routine the cached `due` holds can be on a later day (a discarded offline
      // log puts it back with its previous dates), and none without a date reaches Upcoming.
      upcomingList: all.filter((r) => !r.is_due).sort((a, b) => a.next_due_at.localeCompare(b.next_due_at)),
    }
  }, [data, now])
  const allRoutines = [...dueList, ...upcomingList]

  const runLog = async (routineId, { lotSelections, revert } = {}) => {
    setCompleting(routineId)
    // Where the routine was found decides how a discarded offline entry is
    // undone, with its previous dates back (useLogRoutine): the sections follow `next_due_at`.
    const upcomingRoutine = upcomingList.find((r) => r.id === routineId)
    const from = upcomingRoutine ? 'upcoming' : 'due'
    const found = upcomingRoutine ?? dueList.find((r) => r.id === routineId)
    const previous = found && {
      next_due_at: found.next_due_at,
      last_entry_at: found.last_entry_at ?? null,
      hours_until_due: found.hours_until_due,
      entry_count: found.entry_count,
    }
    // The optimistic update moves the routine into Upcoming right away:
    // highlight it there so it does not look deleted.
    setHighlightId(routineId)
    try {
      const routineName = allRoutines.find((r) => r.id === routineId)?.name
      const result = await logMutation.mutateAsync({ routineId, routineName, lotSelections, from, previous })
      // A routine on a bottle: offer "How much is left?" next to Undo. The
      // level is never asked on its own; ignoring the button changes nothing.
      const routine = allRoutines.find((r) => r.id === routineId)
      const levelAction =
        routine?.stock_kind === 'container'
          ? { label: t('container.howMuchLeft'), onClick: () => setSheetStockId(routine.stock) }
          : null
      if (result?.__queued) {
        // No server entry yet, so no Undo: the queued entry can still be
        // discarded from the PendingBadge panel.
        showToast({
          type: 'info',
          message: t('card.markedDoneQueued'),
          ...(levelAction && { duration: 5000, action: levelAction }),
        })
      }
      if (result && result.id) {
        const entryId = result.id
        showToast({
          type: 'success',
          message: t('card.markedDone'),
          duration: 5000,
          actions: [
            {
              label: t('card.undo'),
              onClick: async () => {
                try {
                  await undoLogMutation.mutateAsync({ entryId, routineName })
                } catch (undoError) {
                  showToast({ type: 'error', message: errorToastMessage(undoError, t) })
                }
              },
            },
            levelAction,
          ],
        })
      }
    } catch (err) {
      // The optimistic move is rolled back by the mutation; the card that
      // played its exit comes back to rest.
      setHighlightId(null)
      revert?.()
      vibrateIfOutOfStock(err)
      showToast({ type: 'error', message: errorToastMessage(err, t) })
    } finally {
      setCompleting(null)
    }
  }

  const markDone = async (routineId, { revert } = {}) => {
    const routine = allRoutines.find((r) => r.id === routineId)
    // Decided from the already-cached stock, so it works offline as long as
    // the stock has been fetched once (the `useStockList()` warm above seeds
    // it on dashboard mount).
    const decision = routineLotDecision(routine, findCachedStock(queryClient, routine?.stock), expiryToday())
    if (decision.action === 'log') {
      await runLog(routineId, { revert })
      return
    }
    // The card already played its exit; nothing is logged until the user
    // picks a lot (or never), so bring it back.
    revert?.()
    if (decision.action === 'ask') {
      setLotModal({ routine, lots: decision.groups })
      return
    }
    if (decision.action === 'insufficient') vibrateRefused()
    showToast({ type: 'error', message: lotDecisionError(decision, routine, t) })
  }

  const handleLotConfirm = async (lotSelections) => {
    const routineId = lotModal.routine.id
    setLotModal(null)
    await runLog(routineId, { lotSelections })
  }

  // Render the persisted snapshot even when a refetch fails or while a
  // background refetch is in flight — the global OfflineBanner conveys
  // staleness, and an empty error / loading state is worse UX than
  // last-known-good data the user can still act on.
  if (isLoading && !data) return <Spinner />
  // Nothing to show and no server (no copy on the device either): say so, not an error.
  if (!data && !reachable) return <OfflineLockedPlaceholder />
  if (isError && !data) return <h1 className={cx(layout.muted, layout.pageMessage)}>{t('common.error')}</h1>

  return (
    <div>
      <div className={layout.topBar}>
        <h1 className={layout.pageTitle}>{t('dashboard.title')}</h1>
        {reachable ? (
          <Link
            to="/routines/new"
            className={cx(buttons.icon, buttons.iconFilled)}
            aria-label={t('dashboard.newRoutine')}
          >
            <Icon name="plus" />
          </Link>
        ) : (
          <button
            type="button"
            className={cx(buttons.icon, buttons.iconFilled, buttons.disabled)}
            onClick={() => showToast({ type: 'error', message: t('offline.pageUnavailable') })}
            aria-disabled="true"
            aria-label={t('dashboard.newRoutine')}
            title={t('offline.pageUnavailable')}
          >
            <Icon name="plus" />
          </button>
        )}
      </div>
      {/* No routines at all: the invitation stands alone, without empty sections. */}
      {allRoutinesData.length === 0 && allRoutines.length === 0 ? (
        <EmptyCard
          title={t('dashboard.noRoutinesTitle')}
          message={t('dashboard.noRoutinesBody')}
          action={
            reachable
              ? { label: t('dashboard.emptyAction'), to: '/routines/new' }
              : {
                  label: t('dashboard.emptyAction'),
                  unavailable: true,
                  onClick: () => showToast({ type: 'error', message: t('offline.pageUnavailable') }),
                }
          }
        />
      ) : (
        <>
          <Section
            title={t('dashboard.today')}
            routines={dueList}
            onMarkDone={markDone}
            completing={completing}
            highlightId={highlightId}
            empty={<EmptyCard title={t('dashboard.empty')} message={t('dashboard.emptyBody')} />}
          />
          <Section
            title={t('dashboard.upcoming')}
            routines={upcomingList}
            onMarkDone={markDone}
            completing={completing}
            highlightId={highlightId}
          />
        </>
      )}
      {sheetStockId != null && <ContainerSheet stockId={sheetStockId} onClose={() => setSheetStockId(null)} />}

      {lotModal && (
        <LotConsumeModal
          groups={lotModal.lots}
          needed={lotModal.routine.stock_usage}
          onConfirm={handleLotConfirm}
          onCancel={() => setLotModal(null)}
        />
      )}
    </div>
  )
}

function Section({ title, routines, onMarkDone, completing, highlightId, empty }) {
  // Nothing to list and nothing to say: no heading over an empty section.
  if (routines.length === 0 && !empty) return null
  return (
    <section className={s.section}>
      <h2 className={layout.sectionTitle}>{title}</h2>
      {routines.length === 0 && empty
        ? empty
        : routines.length > 0 && (
            <div className={s.list}>
              {routines.map((r) => (
                <RoutineCard
                  key={r.id}
                  routine={r}
                  onMarkDone={onMarkDone}
                  completing={completing === r.id}
                  highlighted={highlightId === r.id}
                />
              ))}
            </div>
          )}
    </section>
  )
}
