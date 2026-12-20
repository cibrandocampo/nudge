import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import FormActions from './FormActions'
import FormField from './FormField'
import FuelGauge from './FuelGauge'
import Icon from './Icon'
import LotConsumeModal from './LotConsumeModal'
import ModalFrame from './ModalFrame'
import { useToast } from './useToast'
import { useEmptyContainer } from '../hooks/mutations/useEmptyContainer'
import { useOpenContainer } from '../hooks/mutations/useOpenContainer'
import { useRenameContainer } from '../hooks/mutations/useRenameContainer'
import { useSetContainerLevel } from '../hooks/mutations/useSetContainerLevel'
import { useUndoConsumeStock } from '../hooks/mutations/useUndoConsumeStock'
import { useServerReachable } from '../hooks/useServerReachable'
import { levelKey } from '../utils/containers'
import cx from '../utils/cx'
import { errorToastMessage } from '../utils/errors'
import { shouldAutoFocus } from '../utils/forms'
import { expiryToday, lotsForSelection, needsLotChoice } from '../utils/lotsForSelection'
import { iconClassForLot, lotExpirySeverity } from '../utils/stockSeverity'
import { formatShortDate } from '../utils/time'
import buttons from '../styles/buttons.module.css'
import forms from '../styles/forms.module.css'
import s from './OpenContainers.module.css'

/**
 * The open bottles of a container stock, each with its gauge, and the way to
 * open one more. The product page shows it inline; `ContainerSheet` shows it
 * from the inventory and after a routine.
 *
 * - A bottle is named by its label, or by the day it was opened.
 * - Its discard-by date (opened + use within, or the printed expiry if earlier)
 *   is tinted like a lot's expiry: amber within a month, red on the day.
 * - Opening asks for an optional label, and for the lot when there is a choice
 *   (the same picker as consuming one unit). Online it ends in a toast with
 *   Undo, the undo of the consumption that took the sealed bottle.
 * - "Empty" finishes a bottle; with sealed ones left it asks "Open another?".
 * - The pencil beside a bottle's name renames it (an empty name falls back to
 *   the opening day). Renaming is an edit: it needs the server.
 */
export default function OpenContainers({ stock }) {
  const { t } = useTranslation()
  const { showToast } = useToast()
  const openContainer = useOpenContainer()
  const setLevel = useSetContainerLevel()
  const emptyContainer = useEmptyContainer()
  const undoConsume = useUndoConsumeStock()
  const renameContainer = useRenameContainer()
  const reachable = useServerReachable()
  // The open flow: naming → (picking a lot) → opened.
  const [naming, setNaming] = useState(false)
  const [labelDraft, setLabelDraft] = useState('')
  const [picking, setPicking] = useState(null)
  const [askAnother, setAskAnother] = useState(false)
  const [busy, setBusy] = useState(false)
  // The bottle being renamed and the name typed so far.
  const [renaming, setRenaming] = useState(null)

  const today = expiryToday()
  const bottles = stock.open_containers ?? []
  const sealed = stock.quantity_available ?? stock.quantity ?? 0
  const groups = lotsForSelection(stock, today)

  const fail = (err) => showToast({ type: 'error', message: errorToastMessage(err, t) })

  const open = async (label, lotSelections) => {
    setBusy(true)
    try {
      const result = await openContainer.mutateAsync({ stockId: stock.id, stockName: stock.name, label, lotSelections })
      setPicking(null)
      if (result?.__queued) {
        showToast({ type: 'info', message: t('container.openedQueued', { name: stock.name }) })
        return
      }
      showToast({
        type: 'success',
        message: t('container.openedToast', { name: stock.name }),
        duration: 5000,
        action: result?.consumption_id
          ? {
              label: t('card.undo'),
              onClick: () =>
                undoConsume
                  .mutateAsync({ consumptionId: result.consumption_id, stockId: stock.id, stockName: stock.name })
                  .catch(fail),
            }
          : undefined,
      })
    } catch (err) {
      fail(err)
    } finally {
      setBusy(false)
    }
  }

  const startOpen = (label) => {
    setNaming(false)
    setAskAnother(false)
    if (needsLotChoice(groups)) setPicking({ label })
    else open(label)
  }

  const changeLevel = (bottle, level) =>
    setLevel
      .mutateAsync({
        stockId: stock.id,
        stockName: stock.name,
        levelName: t(levelKey(level)),
        containerId: bottle.id,
        level,
      })
      .catch(fail)

  const finish = async (bottle) => {
    try {
      await emptyContainer.mutateAsync({ stockId: stock.id, stockName: stock.name, containerId: bottle.id })
      if (sealed > 0) setAskAnother(true)
    } catch (err) {
      fail(err)
    }
  }

  const startRename = (bottle) => {
    if (!reachable) {
      showToast({ type: 'error', message: t('offline.actionUnavailable') })
      return
    }
    setRenaming({ bottle, draft: bottle.label })
  }

  const rename = async () => {
    const { bottle, draft } = renaming
    setRenaming(null)
    try {
      await renameContainer.mutateAsync({ stockId: stock.id, containerId: bottle.id, label: draft.trim() })
    } catch (err) {
      fail(err)
    }
  }

  const bottleName = (bottle) => bottle.label || t('container.openedOn', { date: formatShortDate(bottle.opened_on) })

  return (
    <div className={s.list} data-testid="open-containers">
      {bottles.length === 0 ? (
        <p className={s.none}>{t('container.noneOpen')}</p>
      ) : (
        <ul className={s.bottles}>
          {bottles.map((bottle) => {
            const name = bottleName(bottle)
            const discard = bottle.discard_by ? { expiry_date: bottle.discard_by } : null
            const severity = discard ? lotExpirySeverity(discard, today) : 'none'
            return (
              <li key={bottle.id} className={s.bottle} data-testid="open-container" data-severity={severity}>
                <div className={s.bottleHeader}>
                  <span className={s.nameGroup}>
                    <span className={s.bottleName}>{name}</span>
                    <button
                      type="button"
                      className={cx(buttons.icon, s.renameBtn, !reachable && buttons.disabled)}
                      onClick={() => startRename(bottle)}
                      disabled={bottle.pending}
                      aria-disabled={!reachable || undefined}
                      aria-label={t('container.renameNamed', { name })}
                      title={!reachable ? t('offline.actionUnavailable') : t('container.renameNamed', { name })}
                      data-testid="rename-container"
                    >
                      <Icon name="pencil" size="sm" />
                    </button>
                  </span>
                  {bottle.label && (
                    <span className={s.meta}>
                      {t('container.openedOn', { date: formatShortDate(bottle.opened_on) })}
                    </span>
                  )}
                  {discard && (
                    <span className={cx(s.meta, s.discard, iconClassForLot(discard, today))}>
                      {t('container.discardBy', { date: formatShortDate(bottle.discard_by) })}
                    </span>
                  )}
                </div>
                <div className={s.bottleControls}>
                  <FuelGauge
                    value={bottle.level}
                    legend={t('container.levelLegendNamed', { name })}
                    onChange={(level) => changeLevel(bottle, level)}
                    disabled={bottle.pending}
                  />
                  <button
                    type="button"
                    className={cx(buttons.btn, buttons.text, s.emptyBtn)}
                    onClick={() => finish(bottle)}
                    disabled={bottle.pending}
                    aria-label={t('container.emptyNamed', { name })}
                  >
                    {t('container.empty')}
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {sealed > 0 ? (
        <button
          type="button"
          className={cx(buttons.btn, buttons.secondary, s.openBtn, busy && buttons.disabled)}
          onClick={() => {
            setLabelDraft('')
            setNaming(true)
          }}
          disabled={busy}
          data-testid="open-container-button"
        >
          <Icon name="plus" size="sm" />
          {bottles.length > 0 ? t('container.openAnother') : t('container.openOne')}
          <span className={s.sealed}>{t('container.sealedCount', { count: sealed })}</span>
        </button>
      ) : (
        <p className={s.none}>{t('container.noneSealed')}</p>
      )}

      {naming && (
        <ModalFrame
          onClose={() => setNaming(false)}
          title={t('container.openTitle', { name: stock.name })}
          dirty={labelDraft !== ''}
        >
          <form
            className={s.openForm}
            onSubmit={(e) => {
              e.preventDefault()
              startOpen(labelDraft.trim())
            }}
          >
            <FormField label={t('container.labelField')} hint={t('container.labelHint')}>
              <input
                className={forms.input}
                value={labelDraft}
                maxLength={40}
                onChange={(e) => setLabelDraft(e.target.value)}
                placeholder={t('container.labelPlaceholder')}
                autoFocus={shouldAutoFocus()}
              />
            </FormField>
            <FormActions>
              <button type="button" className={cx(buttons.btn, buttons.secondary)} onClick={() => setNaming(false)}>
                {t('common.cancel')}
              </button>
              <button type="submit" className={cx(buttons.btn, buttons.primary)}>
                {t('container.openConfirm')}
              </button>
            </FormActions>
          </form>
        </ModalFrame>
      )}

      {renaming && (
        <ModalFrame
          onClose={() => setRenaming(null)}
          title={t('container.renameTitle')}
          dirty={renaming.draft !== renaming.bottle.label}
        >
          <form
            className={s.openForm}
            onSubmit={(e) => {
              e.preventDefault()
              rename()
            }}
          >
            <FormField label={t('container.labelField')} hint={t('container.renameHint')}>
              <input
                className={forms.input}
                value={renaming.draft}
                maxLength={40}
                onChange={(e) => setRenaming((r) => ({ ...r, draft: e.target.value }))}
                placeholder={t('container.labelPlaceholder')}
                autoFocus={shouldAutoFocus()}
              />
            </FormField>
            <FormActions>
              <button type="button" className={cx(buttons.btn, buttons.secondary)} onClick={() => setRenaming(null)}>
                {t('common.cancel')}
              </button>
              <button type="submit" className={cx(buttons.btn, buttons.primary)}>
                {t('common.save')}
              </button>
            </FormActions>
          </form>
        </ModalFrame>
      )}

      {picking && (
        <LotConsumeModal
          groups={groups}
          needed={1}
          title={t('container.lotTitle')}
          subtitle={t('container.lotSubtitle', { name: stock.name })}
          confirmLabel={t('container.openConfirm')}
          cancelLabel={t('common.cancel')}
          emptyMessage={t('container.noneSealed')}
          busy={busy}
          onConfirm={(lotSelections) => open(picking.label, lotSelections)}
          onCancel={busy ? () => {} : () => setPicking(null)}
        />
      )}

      {askAnother && (
        <ModalFrame
          onClose={() => setAskAnother(false)}
          title={t('container.askAnotherTitle', { name: stock.name })}
          showClose={false}
        >
          <p className={s.askBody}>{t('container.askAnotherBody', { count: sealed })}</p>
          <FormActions>
            <button
              type="button"
              className={cx(buttons.btn, buttons.secondary)}
              onClick={() => setAskAnother(false)}
              autoFocus={shouldAutoFocus()}
            >
              {t('container.notYet')}
            </button>
            <button type="button" className={cx(buttons.btn, buttons.primary)} onClick={() => startOpen('')}>
              {t('container.openToday')}
            </button>
          </FormActions>
        </ModalFrame>
      )}
    </div>
  )
}
