import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import ConfirmModal from '../components/ConfirmModal'
import HistoryEntryCard from '../components/HistoryEntryCard'
import Icon from '../components/Icon'
import LogDateModal from '../components/LogDateModal'
import LotConsumeModal from '../components/LotConsumeModal'
import OverflowMenu from '../components/OverflowMenu'
import QueryHandler from '../components/QueryHandler'
import SharedWithChips from '../components/SharedWithChips'
import SyncStatusBadge from '../components/SyncStatusBadge'
import { useToast } from '../components/useToast'
import { useQueueEntries } from '../hooks/useQueueEntries'
import { useRoutine, useRoutineEntries } from '../hooks/useRoutines'
import { useNow } from '../hooks/useNow'
import { useServerReachable } from '../hooks/useServerReachable'
import { afterOverlayClosed } from '../hooks/useOverlay'
import { useStockList } from '../hooks/useStock'
import { useDeleteRoutine } from '../hooks/mutations/useDeleteRoutine'
import { useLogRoutine } from '../hooks/mutations/useLogRoutine'
import { useUpdateRoutine } from '../hooks/mutations/useUpdateRoutine'
import { useAuth } from '../contexts/AuthContext'
import cx from '../utils/cx'
import { avatarInitial } from '../utils/displayName'
import { errorToastMessage, lotDecisionError } from '../utils/errors'
import { vibrateIfOutOfStock, vibrateRefused } from '../utils/haptics'
import { formatAbsoluteDate, formatRelativeTime, routineStatus } from '../utils/time'
import { groupEntriesByDate } from '../utils/historyGroups'
import { expiryToday, findCachedStock, routineLotDecision } from '../utils/lotsForSelection'
import buttons from '../styles/buttons.module.css'
import cards from '../styles/cards.module.css'
import forms from '../styles/forms.module.css'
import layout from '../styles/layout.module.css'
import s from './RoutineDetailPage.module.css'
import BackLink from '../components/BackLink'

export default function RoutineDetailPage() {
  const { id } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const { t } = useTranslation()
  const { showToast } = useToast()
  const { user } = useAuth()

  const { data: routine, isLoading: routineLoading, isError: routineError, error: routineErr } = useRoutine(id)
  // Due and overdue by the clock: a cached routine (offline) keeps the server's flags from its fetch.
  const now = useNow()
  const status = routine ? routineStatus(routine, now) : null
  const { data: entries = [] } = useRoutineEntries(id)
  const logMutation = useLogRoutine()
  const updateMutation = useUpdateRoutine()
  const deleteMutation = useDeleteRoutine()
  const queryClient = useQueryClient()
  const reachable = useServerReachable()
  const queueEntries = useQueueEntries()
  // A queued ``logRoutine`` for THIS routine means the stock decrement is
  // still pending on the server. Detect via endpoint suffix because
  // resourceKey alone (``routine:N``) also matches rename/delete entries.
  const hasPendingLog = queueEntries.some(
    (e) => e.resourceKey === `routine:${Number(id)}` && typeof e.endpoint === 'string' && e.endpoint.endsWith('/log/'),
  )
  // Keep the stock cache warm so the lot selection modal derives its list
  // offline from `['stock', id].lots` without hitting the network.
  useStockList()

  const [completing, setCompleting] = useState(false)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [showAdvanceConfirm, setShowAdvanceConfirm] = useState(false)
  const [lotModal, setLotModal] = useState(null)
  // Which action row opened the date picker ('due' | 'advance' | null). Both
  // rows ultimately call markDone(iso); the value only records the origin.
  const [dateModalMode, setDateModalMode] = useState(null)

  const refuseNoStock = () => {
    vibrateRefused()
    showToast({ type: 'error', message: t('routine.detail.noStockToast') })
  }

  const runLog = async (lotSelections, clientCreatedAt) => {
    setCompleting(true)
    try {
      await logMutation.mutateAsync({
        routineId: Number(id),
        routineName: routine?.name,
        lotSelections,
        clientCreatedAt,
        // Its dates come back if a queued log is discarded (useLogRoutine).
        previous: routine && {
          next_due_at: routine.next_due_at,
          last_entry_at: routine.last_entry_at ?? null,
          hours_until_due: routine.hours_until_due,
          entry_count: routine.entry_count,
        },
      })
    } catch (err) {
      vibrateIfOutOfStock(err)
      showToast({ type: 'error', message: errorToastMessage(err, t) })
    } finally {
      setCompleting(false)
    }
  }

  // `clientCreatedAt` (ISO string) back-dates the completion to the moment the
  // user actually did the routine; omitted → the mutation stamps `now`. The
  // audit `created_at` stays server-assigned either way. The timestamp is
  // carried through the lot-selection detour so it survives LotConsumeModal.
  const markDone = async (clientCreatedAt) => {
    const decision = routineLotDecision(routine, findCachedStock(queryClient, routine?.stock), expiryToday())
    if (decision.action === 'log') {
      await runLog(undefined, clientCreatedAt)
      return
    }
    if (decision.action === 'ask') {
      setLotModal({ lots: decision.groups, clientCreatedAt })
      return
    }
    if (decision.action === 'insufficient') vibrateRefused()
    showToast({ type: 'error', message: lotDecisionError(decision, routine, t) })
  }

  const handleLotConfirm = async (lotSelections) => {
    const clientCreatedAt = lotModal?.clientCreatedAt
    setLotModal(null)
    await runLog(lotSelections, clientCreatedAt)
  }

  // Opens the date picker, mirroring the stock-depleted guard the primary
  // buttons apply before logging.
  const openDateModal = (mode) => {
    if (routineStockDepleted) {
      refuseNoStock()
      return
    }
    setDateModalMode(mode)
  }

  // Auto-log when opened from a push notification "Mark as done" action.
  // Depends on the query having loaded so the routine (and its status) is there.
  useEffect(() => {
    if (searchParams.get('action') === 'mark-done' && !routineLoading && status?.is_due) {
      setSearchParams({}, { replace: true })
      markDone()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routineLoading])

  const toggleActive = async () => {
    try {
      await updateMutation.mutateAsync({
        routineId: Number(id),
        routineName: routine.name,
        patch: { is_active: !routine.is_active },
        updatedAt: routine.updated_at,
      })
    } catch (err) {
      showToast({ type: 'error', message: errorToastMessage(err, t) })
    }
  }

  const confirmDelete = async () => {
    // Closed first, so its history entry is gone before the page is left.
    setShowDeleteConfirm(false)
    try {
      await deleteMutation.mutateAsync({
        routineId: Number(id),
        routineName: routine.name,
        updatedAt: routine.updated_at,
      })
      // Replace: back must not return to the page of a routine that is gone.
      afterOverlayClosed(() => navigate('/', { replace: true }))
    } catch (err) {
      showToast({ type: 'error', message: errorToastMessage(err, t) })
    }
  }

  // The linked stock can't cover one completion: logging is blocked and the
  // stock row says why. Same definition as RoutineCard's `stockDepleted`.
  const stockAvailable = routine?.stock_quantity_available ?? routine?.stock_quantity ?? 0
  const onBottle = routine?.stock_kind === 'container'
  const routineStockDepleted =
    !onBottle && Boolean(routine?.stock_name) && Number(stockAvailable) < Number(routine?.stock_usage)

  // Recipients besides the current viewer. The owner sees every recipient;
  // a non-owner recipient sees every other recipient. Used by the
  // "Shared with" section so the label means the same thing on both sides.
  const otherRecipients = (routine?.shared_with_details ?? []).filter(
    (c) => routine?.is_owner !== false || c.id !== user?.id,
  )
  // Time only, like RoutineCard's status dot (T106): stock never recolours it.
  const borderClass = !status?.is_due
    ? cards.cardBorderSuccess
    : status.is_overdue
      ? cards.cardBorderDanger
      : cards.cardBorderWarning

  // Severity contract is the post-T164 3-tier ('critical' | 'low' | 'ok').
  // Anything else (null when stock isn't cached yet) renders no dot.
  // Routine-driven escalation: if `routineStockDepleted` is true the dot is
  // red regardless of the stock-list cache. Without this, after a Mark-done
  // that empties the stock the routine query refreshes immediately
  // (`stock_quantity_available` drops to 0) but the `['stock']` cache may
  // still hold the previous severity ('low') for a few hundred ms — leaving
  // the dot orange while the rest of the row reads "0 × <stock>".
  // The stock cache only holds stocks the viewer can access. A routine shared
  // with the viewer may reference a stock that isn't shared with them: its name
  // still shows (it comes from the routine payload) but the detail page would
  // 404. Gate the "open stock" chevron on the stock being in the accessible
  // cache so the link never leads to a not-found.
  const linkedStock = findCachedStock(queryClient, routine?.stock)
  const stockDetailPath = routine?.stock && linkedStock ? `/inventory/${routine.stock}` : null
  const stockSeverity = linkedStock?.stock_severity
  const stockDotClass = routineStockDepleted
    ? cards.dotDanger
    : stockSeverity === 'critical'
      ? cards.dotDanger
      : stockSeverity === 'low'
        ? cards.dotWarning
        : stockSeverity === 'ok'
          ? cards.dotSuccess
          : null
  // The stock row carries the depletion reason in red (T106), as the card's
  // stock line does. A queued completion owns the row's look meanwhile
  // (struck-through quantity, clock), so the reason waits for it to sync.
  const showStockReason = routineStockDepleted && !hasPendingLog

  return (
    <QueryHandler
      isLoading={routineLoading}
      isError={routineError}
      error={routineErr}
      data={routine}
      notFound={!routineLoading && !routineError && !routine}
      notFoundKey="routine.detail.notFound"
    >
      {routine && (
        <div>
          <div className={layout.topBar}>
            <BackLink to="/">{t('common.backToRoutines')}</BackLink>
            {/* «Edit» as text and the rare actions in «More» (T152,
                UX-018/034). «Mark as done», below, is the page's main action,
                so «Edit» is secondary. A recipient only gets the history. */}
            <div className={s.topActions}>
              {routine.is_owner !== false && (
                <button
                  type="button"
                  className={cx(buttons.btn, buttons.secondary, !reachable && buttons.disabled)}
                  onClick={() => {
                    if (!reachable) {
                      showToast({ type: 'error', message: t('offline.pageUnavailable') })
                      return
                    }
                    navigate(`/routines/${id}/edit`)
                  }}
                  aria-disabled={!reachable}
                  title={!reachable ? t('offline.pageUnavailable') : undefined}
                  data-testid="edit-routine"
                >
                  <Icon name="pencil" size="sm" />
                  {t('routine.detail.edit')}
                </button>
              )}
              <OverflowMenu
                items={[
                  {
                    key: 'history',
                    label: t('menu.viewHistory'),
                    icon: 'history',
                    to: `/history?type=routines&routine=${routine.id}`,
                    testId: 'menu-history',
                  },
                  ...(routine.is_owner !== false
                    ? [
                        {
                          key: 'active',
                          label: routine.is_active ? t('routine.detail.deactivate') : t('routine.detail.activate'),
                          icon: routine.is_active ? 'pause' : 'play',
                          onSelect: toggleActive,
                          testId: 'menu-toggle-active',
                        },
                        {
                          key: 'delete',
                          label: t('routine.detail.deleteRoutine'),
                          icon: 'trash',
                          danger: true,
                          onSelect: () => setShowDeleteConfirm(true),
                          testId: 'menu-delete',
                        },
                      ]
                    : []),
                ]}
              />
            </div>
          </div>

          <h1 className={s.title}>
            {routine.name}
            <SyncStatusBadge resourceKey={`routine:${routine.id}`} />
          </h1>
          {routine.description && <p className={s.description}>{routine.description}</p>}

          <div className={cx(cards.card, borderClass, s.meta)}>
            <div className={s.metaRow}>
              <span className={s.metaLabel}>{t('routine.detail.interval')}</span>
              <span className={s.metaValue}>{formatInterval(routine.interval_hours, t)}</span>
            </div>
            <div className={s.metaRow}>
              <span className={s.metaLabel}>{t('routine.detail.notifications')}</span>
              <span className={s.metaValue} data-testid="notifications-row-value">
                {formatReminderDescription(routine, t)}
              </span>
            </div>
            <div className={s.metaRow}>
              <span className={s.metaLabel}>{t('routine.detail.status')}</span>
              <span className={cx(s.metaValue, s.statusValue)}>
                <span className={cx(cards.dot, routine.is_active ? cards.dotSuccess : cards.dotDanger)} />
                {routine.is_active ? t('routine.detail.active') : t('routine.detail.inactive')}
              </span>
            </div>
            <div className={s.metaRow}>
              <span className={s.metaLabel}>{t('routine.detail.nextDue')}</span>
              <span className={s.metaValue}>
                {routine.next_due_at
                  ? `${formatRelativeTime(routine.next_due_at)} · ${formatAbsoluteDate(routine.next_due_at)}`
                  : t('time.dueNow')}
              </span>
            </div>
            {routine.stock_name && (
              <>
                <div className={s.metaRow}>
                  <span className={s.metaLabel}>{t('routine.detail.stock')}</span>
                  <span
                    className={cx(
                      s.metaValue,
                      s.statusValue,
                      hasPendingLog && s.metaValuePending,
                      showStockReason && s.stockReason,
                    )}
                    data-testid="stock-row-value"
                  >
                    {stockDotClass && !hasPendingLog && (
                      <span className={cx(cards.dot, stockDotClass)} data-testid="stock-severity-dot" />
                    )}
                    {hasPendingLog && <Icon name="clock" size="sm" />}
                    {showStockReason
                      ? t('card.stockDepletedLine', { stock: routine.stock_name })
                      : onBottle
                        ? routine.stock_name
                        : t('routine.detail.stockValue', {
                            qty: routine.stock_quantity,
                            name: routine.stock_name,
                          })}
                    {stockDetailPath && (
                      <Link
                        to={stockDetailPath}
                        className={cx(buttons.hit, s.stockLink)}
                        aria-label={t('common.openDetail')}
                        title={t('common.openDetail')}
                        data-testid="stock-detail-link"
                      >
                        <Icon name="chevron-right" size="sm" />
                      </Link>
                    )}
                  </span>
                </div>
                {hasPendingLog && (
                  <div className={cx(s.metaRow, s.metaRowPending)}>
                    <span className={s.metaLabel} aria-hidden="true" />
                    <span className={cx(s.metaValue, s.metaPendingNote)}>{t('routine.detail.stockPendingSync')}</span>
                  </div>
                )}
                <div className={s.metaRow}>
                  <span className={s.metaLabel}>{t('routine.detail.perLog')}</span>
                  <span className={s.metaValue}>
                    {routine.stock_usage} {t('common.unit')}
                  </span>
                </div>
              </>
            )}
          </div>

          {/* Non-owner viewer: single card with the owner chip on the left
              and (if any) the other recipients on the right. Two distinct
              labels under one frame keeps the relationship clear without
              the visual noise of two stacked cards. */}
          {routine.is_owner === false && routine.owner_display_name && (
            <section className={cx(forms.formSection, s.sharedBlock)} data-testid="people-info">
              <div className={s.peopleSplit}>
                <div className={s.peopleColumn} data-testid="owner-info">
                  <span className={forms.formSectionTitle}>{t('sharing.owner')}</span>
                  <div className={forms.formChipsRow}>
                    <span className={forms.formChip}>
                      <span className={forms.formChipAvatar} aria-hidden="true">
                        {avatarInitial({ first_name: routine.owner_display_name })}
                      </span>
                      <span>{routine.owner_display_name}</span>
                    </span>
                  </div>
                </div>
                {otherRecipients.length > 0 && (
                  <div className={s.peopleColumn} data-testid="shared-with-info">
                    <span className={forms.formSectionTitle}>{t('sharing.sharedWith')}</span>
                    <SharedWithChips contacts={otherRecipients} />
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Owner viewer keeps the standalone "Shared with" card — they
              don't need to see themselves chipped under "Propietario". */}
          {routine.is_owner !== false && otherRecipients.length > 0 && (
            <section className={cx(forms.formSection, s.sharedBlock)} data-testid="shared-with-info">
              <div className={forms.formSectionHeader}>
                <span className={forms.formSectionTitle}>{t('sharing.sharedWith')}</span>
              </div>
              <SharedWithChips contacts={otherRecipients} />
            </section>
          )}

          {status.is_due && (
            <div className={s.actionRow}>
              <button
                className={cx(
                  buttons.btn,
                  buttons.primary,
                  s.primaryAction,
                  (completing || routineStockDepleted) && buttons.disabled,
                )}
                onClick={() => {
                  if (routineStockDepleted) {
                    refuseNoStock()
                    return
                  }
                  markDone()
                }}
                disabled={completing}
                aria-disabled={routineStockDepleted ? 'true' : undefined}
                title={routineStockDepleted ? t('routine.detail.noStockToast') : undefined}
              >
                {completing ? t('routine.detail.logging') : t('routine.detail.markDone')}
              </button>
              <button
                type="button"
                className={cx(
                  buttons.btn,
                  buttons.primary,
                  s.pickTimeBtn,
                  (completing || routineStockDepleted) && buttons.disabled,
                )}
                onClick={() => openDateModal('due')}
                disabled={completing}
                aria-label={t('routine.detail.pickTimeAria')}
                title={t('routine.detail.pickTimeAria')}
                data-testid="pick-time-due"
              >
                <Icon name="history" size="sm" />
              </button>
            </div>
          )}

          {!status.is_due && routine.is_active && (
            <div className={s.actionRow}>
              <button
                className={cx(
                  buttons.btn,
                  buttons.primary,
                  s.primaryAction,
                  (completing || routineStockDepleted) && buttons.disabled,
                )}
                onClick={() => {
                  if (routineStockDepleted) {
                    refuseNoStock()
                    return
                  }
                  setShowAdvanceConfirm(true)
                }}
                disabled={completing}
                aria-disabled={routineStockDepleted ? 'true' : undefined}
                title={routineStockDepleted ? t('routine.detail.noStockToast') : undefined}
              >
                {t('routine.detail.advance')}
              </button>
              <button
                type="button"
                className={cx(
                  buttons.btn,
                  buttons.primary,
                  s.pickTimeBtn,
                  (completing || routineStockDepleted) && buttons.disabled,
                )}
                onClick={() => openDateModal('advance')}
                disabled={completing}
                aria-label={t('routine.detail.pickTimeAria')}
                title={t('routine.detail.pickTimeAria')}
                data-testid="pick-time-advance"
              >
                <Icon name="history" size="sm" />
              </button>
            </div>
          )}

          {entries.length > 0 && (
            <section className={s.section}>
              <h2 className={layout.sectionTitle}>{t('routine.detail.recentHistory')}</h2>
              <div className={s.entryList}>
                {groupEntriesByDate(entries.map((e) => ({ ...e, _type: 'routine' }))).map(({ dateLabel, items }) => (
                  <section key={dateLabel} className={s.dayGroup}>
                    <p className={s.dayHeader}>{dateLabel}</p>
                    <div className={s.dayList}>
                      {items.map((entry) => (
                        <HistoryEntryCard key={entry.id} entry={entry} showTitle={false} compact />
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            </section>
          )}

          {showDeleteConfirm && (
            <ConfirmModal
              message={t('routine.detail.confirmDelete', { name: routine.name })}
              onConfirm={confirmDelete}
              onCancel={() => setShowDeleteConfirm(false)}
              confirmLabel={t('routine.detail.delete')}
            />
          )}
          {showAdvanceConfirm && (
            <ConfirmModal
              message={t('routine.detail.advanceConfirm')}
              onConfirm={() => {
                setShowAdvanceConfirm(false)
                markDone()
              }}
              onCancel={() => setShowAdvanceConfirm(false)}
              confirmLabel={t('routine.detail.advance')}
            />
          )}
          {lotModal && (
            <LotConsumeModal
              groups={lotModal.lots}
              needed={routine.stock_usage}
              onConfirm={handleLotConfirm}
              onCancel={() => setLotModal(null)}
            />
          )}
          {dateModalMode && (
            <LogDateModal
              onConfirm={(iso) => {
                setDateModalMode(null)
                markDone(iso)
              }}
              onCancel={() => setDateModalMode(null)}
            />
          )}
        </div>
      )}
    </QueryHandler>
  )
}

function formatInterval(hours, t) {
  if (hours % 8760 === 0) return t('routine.interval.years', { count: hours / 8760 })
  if (hours % 720 === 0) return t('routine.interval.months', { count: hours / 720 })
  if (hours % 168 === 0) return t('routine.interval.weeks', { count: hours / 168 })
  if (hours % 24 === 0) return t('routine.interval.days', { count: hours / 24 })
  return t('routine.interval.hours', { count: hours })
}

// Renders the reminder configuration as a single human-readable line.
// `'daily'` collapses to a single token; `'intensive'` composes interval + respect.
// Reuses the `routine.form.interval_*` i18n keys added in T188 so the labels
// stay in sync between the form (where the user picks them) and the detail
// page (where the user reads them back).
function formatReminderDescription(routine, t) {
  if (routine.reminder_mode === 'daily') {
    return t('routine.detail.reminderDaily')
  }
  const intervalLabel = t(`routine.form.interval_${routine.reminder_interval_minutes}`)
  const respectLabel = routine.respect_quiet_hours
    ? t('routine.detail.respectsQuietHours')
    : t('routine.detail.ignoresQuietHours')
  return `${intervalLabel}, ${respectLabel}`
}
