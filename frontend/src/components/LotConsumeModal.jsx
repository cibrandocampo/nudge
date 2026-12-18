import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import FormActions from './FormActions'
import ModalFrame from './ModalFrame'
import { allocateFromGroup, bulkQuantity, needsPackChoice } from '../utils/lotsForSelection'
import buttons from '../styles/buttons.module.css'
import cx from '../utils/cx'
import { formatShortDate } from '../utils/time'
import s from './LotConsumeModal.module.css'

/**
 * The one flow for choosing which units of a stock to consume.
 *
 * The user picks the **lot** — one row per group from `lotsForSelection()`.
 * Inside each chosen lot the units are taken in consumption order, the opened
 * box first (`allocateFromGroup`): a unit carries its lot number and expiry,
 * not the serial of the box it came from.
 *
 * The exception is a product with one unit per pack (a sensor, see
 * `asksForSerial`): the box is the unit, and the history must record which
 * one was used. A chosen group with more than one pack to pick
 * (`needsPackChoice`) is followed by a **serial step**, one group after
 * another; the first packs in consumption order come preselected. A single
 * group that needs it opens straight on that step.
 *
 * `onConfirm` receives the wire format the API expects: `[{lot_id, quantity}]`.
 *
 * Both entry points share this component: a routine confirmation allocating
 * `stock_usage` units, and the inventory −1 button allocating exactly one. The
 * single-unit case is not a second flow, it is this one with `needed = 1` —
 * the lists collapse to radio lists.
 *
 * Props:
 *   groups   — grouped lot list, in consumption order, from `lotsForSelection()`
 *   needed   — units to allocate
 *   title / subtitle — lot-step copy; each entry point keeps its own wording
 *   confirmLabel / cancelLabel — action copy, same reason
 *   emptyMessage — shown in place of the list when there is nothing to consume
 *   error    — a failure owned by the caller, e.g. a rejected mutation
 *   busy     — a mutation is in flight: the actions are held
 *   onConfirm(lotSelections) — called with [{lot_id, quantity}]
 *   onCancel
 */
export default function LotConsumeModal({
  groups,
  needed,
  title,
  subtitle,
  confirmLabel,
  cancelLabel,
  emptyMessage,
  error: callerError = null,
  busy = false,
  onConfirm,
  onCancel,
}) {
  const { t } = useTranslation()
  const isSingle = needed === 1

  const [selectedKey, setSelectedKey] = useState(isSingle && groups.length > 0 ? groups[0].key : null)
  const [quantities, setQuantities] = useState(() => {
    const init = Object.fromEntries(groups.map((group) => [group.key, 0]))
    let remaining = needed
    for (const group of groups) {
      if (remaining <= 0) break
      const take = Math.min(group.quantity, remaining)
      init[group.key] = take
      remaining -= take
    }
    return init
  })
  const [error, setError] = useState(null)

  const allocatedFor = (group) => (isSingle ? (selectedKey === group.key ? 1 : 0) : (quantities[group.key] ?? 0))
  const total = groups.reduce((sum, group) => sum + allocatedFor(group), 0)

  // The first packs in consumption order: what a serial step starts with.
  const preselect = ({ group, allocated }) => group.packs.slice(0, allocated).map((pack) => pack.lot_id)

  /**
   * Enter the serial steps: the lots and units chosen so far, frozen. The
   * steps read this snapshot and never `groups` again: the caller passes the
   * live cached stock, and the optimistic update of a confirmed consume (or a
   * refetch) can take a pack out while the modal is still open.
   * `pending` are the allocations whose serial is to pick, in list order;
   * `choices` the chosen pack `lot_id`s per group key, `[]` meaning "no serial";
   * `withLotStep` whether Back has a lot step to return to.
   */
  const enterSerials = (withLotStep) => {
    const allocations = groups
      .map((group) => ({ group, allocated: allocatedFor(group) }))
      .filter(({ allocated }) => allocated > 0)
    const pending = allocations.filter(({ group }) => needsPackChoice(group))
    if (pending.length === 0) return null
    return { allocations, pending, withLotStep, index: 0, choices: { [pending[0].group.key]: preselect(pending[0]) } }
  }

  // One group with a serial to pick: there is no lot to choose, so the modal
  // opens on the serial step and has no lot step to go back to.
  const opensOnSerials = groups.length === 1 && needsPackChoice(groups[0])
  const [serials, setSerials] = useState(() => (opensOnSerials ? enterSerials(false) : null))

  // Copy defaults to the routine-confirmation wording; an entry point with its
  // own vocabulary passes its own rather than repeating this conditional.
  const heading = title ?? t('lot.modal.title')
  const subheading =
    subtitle ?? (isSingle ? t('lot.modal.subtitleSingle') : t('lot.modal.subtitleMulti', { count: needed }))
  const confirmText = confirmLabel ?? t('lot.modal.confirm')
  const cancelText = cancelLabel ?? t('common.cancel')

  // A validation error is about what the user just did, so it wins over the
  // caller's — which stands until the next submit clears it.
  const shownError = error ?? callerError

  // An entry point that supplies copy for "nothing to consume" shows it in
  // place of the list; with no list there is nothing to confirm either.
  const showingEmpty = groups.length === 0 && emptyMessage != null

  const handleSelectRadio = (key) => {
    setSelectedKey(key)
    setError(null)
  }

  const handleStep = (key, maxQty, delta) => {
    setQuantities((prev) => ({ ...prev, [key]: Math.max(0, Math.min(maxQty, prev[key] + delta)) }))
    setError(null)
  }

  const handleConfirm = () => {
    if (total !== needed) {
      setError(t('lot.modal.errorTotal', { needed, total }))
      return
    }
    const entered = enterSerials(true)
    if (entered) setSerials(entered)
    else onConfirm(groups.flatMap((group) => allocateFromGroup(group, allocatedFor(group))))
  }

  const groupLabel = (group) => group.lot_number ?? t('lot.modal.noId')
  // As in the lots list: «exp. 19 Dec 2026», in the user's language.
  const expiryLabel = (group) => t('inventory.lotExpiryDate', { date: formatShortDate(group.expiry_date) })

  /**
   * The serial of a group's only pack when the group offers nothing else:
   * there is no serial step for it, so the lot row is where the user sees
   * which sensor is about to be used.
   */
  const soloSerial = (group) =>
    group.packs.length === 1 && group.bulk.length === 0 ? (
      <span className={s.groupSerial} data-testid="group-serial">
        {group.packs[0].serial_number}
      </span>
    ) : null

  if (serials) {
    const { group, allocated } = serials.pending[serials.index]
    const chosen = serials.choices[group.key] ?? []
    const fromBulk = allocated - chosen.length
    const bulk = bulkQuantity(group)
    const enough = fromBulk <= bulk
    const pickSingle = allocated === 1

    const choose = (ids) => {
      setSerials((prev) => ({ ...prev, choices: { ...prev.choices, [group.key]: ids } }))
      setError(null)
    }
    const togglePack = (lotId) => {
      if (pickSingle) return choose([lotId])
      if (chosen.includes(lotId)) return choose(chosen.filter((id) => id !== lotId))
      if (chosen.length < allocated) choose([...chosen, lotId])
    }

    const handleSerialsConfirm = () => {
      const next = serials.pending[serials.index + 1]
      if (next) {
        setSerials((prev) => ({
          ...prev,
          index: prev.index + 1,
          choices: { ...prev.choices, [next.group.key]: preselect(next) },
        }))
        return
      }
      onConfirm(
        serials.allocations.flatMap((allocation) =>
          needsPackChoice(allocation.group)
            ? allocateFromGroup(allocation.group, allocation.allocated, serials.choices[allocation.group.key])
            : allocateFromGroup(allocation.group, allocation.allocated),
        ),
      )
    }

    const handleBack = () => {
      setError(null)
      if (serials.index > 0) setSerials((prev) => ({ ...prev, index: prev.index - 1 }))
      else setSerials(null)
    }

    // An option of the serial list: a radio with one unit to take, a checkbox
    // with several.
    const option = ({ key, selected, onSelect, testId, children }) => (
      <li
        key={key}
        className={cx(s.item, selected && s.itemSelected)}
        onClick={onSelect}
        role={pickSingle ? 'radio' : 'checkbox'}
        aria-checked={selected}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return
          e.preventDefault()
          onSelect()
        }}
        data-testid={testId}
      >
        <span className={s.radio}>{selected ? '●' : ''}</span>
        {children}
      </li>
    )

    const serialTitle = t('lot.modal.pickSerial')
    return (
      <ModalFrame
        onClose={onCancel}
        size="lg"
        title={serialTitle}
        subtitle={`${groupLabel(group)}${group.expiry_date ? ` · ${expiryLabel(group)}` : ''} · ${t(
          'lot.modal.packCount',
          { count: group.packs.length },
        )}`}
      >
        <ul className={s.list} role={pickSingle ? 'radiogroup' : 'group'} aria-label={serialTitle}>
          {group.packs.map((pack) =>
            option({
              key: pack.lot_id,
              selected: chosen.includes(pack.lot_id),
              onSelect: () => togglePack(pack.lot_id),
              testId: 'pack-row',
              children: <span className={cx(s.label, s.packSerial)}>{pack.serial_number}</span>,
            }),
          )}
          {bulk > 0 &&
            (pickSingle ? (
              // One unit to take: the group's unserialized units are a real
              // alternative to naming a sensor.
              option({
                key: 'bulk',
                selected: chosen.length === 0,
                onSelect: () => choose([]),
                testId: 'bulk-row',
                children: (
                  <>
                    <span className={s.label}>{t('lot.modal.noSerial')}</span>
                    <span className={s.available}>
                      {bulk} {t('lot.modal.available')}
                    </span>
                  </>
                ),
              })
            ) : (
              // Several units: whatever is not named comes from here.
              <li className={s.itemStatic} data-testid="bulk-row">
                <span className={s.label}>{t('lot.modal.noSerial')}</span>
                <span className={s.available}>
                  {bulk} {t('lot.modal.available')}
                </span>
              </li>
            ))}
        </ul>

        {!pickSingle && (
          <p className={s.totalRow}>
            {t('lot.modal.total')}:{' '}
            <span className={s.qty}>
              {chosen.length}/{allocated}
            </span>
            {fromBulk > 0 && enough && (
              <span className={s.withoutSerial}> · {t('lot.modal.withoutSerial', { count: fromBulk })}</span>
            )}
          </p>
        )}

        {shownError && <p className={s.error}>{shownError}</p>}

        <FormActions>
          {!serials.withLotStep ? (
            <button className={cx(buttons.btn, buttons.secondary)} onClick={onCancel} disabled={busy}>
              {cancelText}
            </button>
          ) : (
            <button className={cx(buttons.btn, buttons.secondary)} onClick={handleBack} disabled={busy}>
              {t('lot.modal.back')}
            </button>
          )}
          <button
            className={cx(buttons.btn, buttons.primary)}
            onClick={handleSerialsConfirm}
            disabled={busy || !enough}
            data-testid="serial-confirm"
          >
            {confirmText}
          </button>
        </FormActions>
      </ModalFrame>
    )
  }

  return (
    <ModalFrame onClose={onCancel} size="lg" title={heading} subtitle={subheading}>
      {showingEmpty ? (
        <p className={s.error}>{emptyMessage}</p>
      ) : (
        <ul className={s.list} role={isSingle ? 'radiogroup' : undefined} aria-label={isSingle ? heading : undefined}>
          {groups.map((group) =>
            isSingle ? (
              <li
                key={group.key}
                className={`${s.item} ${selectedKey === group.key ? s.itemSelected : ''}`}
                onClick={() => handleSelectRadio(group.key)}
                role="radio"
                aria-checked={selectedKey === group.key}
                tabIndex={0}
                onKeyDown={(e) => e.key === 'Enter' && handleSelectRadio(group.key)}
                data-testid="lot-group-row"
              >
                <span className={s.radio}>{selectedKey === group.key ? '●' : ''}</span>
                <span className={s.label}>{groupLabel(group)}</span>
                {soloSerial(group)}
                <span className={s.available}>
                  {group.quantity} {t('lot.modal.available')}
                </span>
                {group.expiry_date && <span className={s.expiry}>{expiryLabel(group)}</span>}
              </li>
            ) : (
              <li key={group.key} className={s.itemMulti} data-testid="lot-group-row">
                <div className={s.lotHeader}>
                  <span className={s.label}>{groupLabel(group)}</span>
                  {soloSerial(group)}
                  <span className={s.available}>
                    {group.quantity} {t('lot.modal.available')}
                  </span>
                  {group.expiry_date && <span className={s.expiry}>{expiryLabel(group)}</span>}
                </div>
                <div className={s.qtyRow}>
                  <button
                    type="button"
                    className={s.stepBtn}
                    disabled={quantities[group.key] <= 0}
                    onClick={() => handleStep(group.key, group.quantity, -1)}
                    aria-label="Decrease"
                  >
                    -
                  </button>
                  <span className={s.qtyValue}>{quantities[group.key]}</span>
                  <button
                    type="button"
                    className={s.stepBtn}
                    disabled={quantities[group.key] >= group.quantity}
                    onClick={() => handleStep(group.key, group.quantity, 1)}
                    aria-label="Increase"
                  >
                    +
                  </button>
                </div>
              </li>
            ),
          )}
        </ul>
      )}

      {!isSingle && (
        <p className={s.totalRow}>
          {t('lot.modal.total')}:{' '}
          <span className={s.qty}>
            {total}/{needed}
          </span>
        </p>
      )}

      {shownError && <p className={s.error}>{shownError}</p>}

      <FormActions>
        <button className={cx(buttons.btn, buttons.secondary)} onClick={onCancel} disabled={busy}>
          {cancelText}
        </button>
        <button
          className={cx(buttons.btn, buttons.primary)}
          onClick={handleConfirm}
          disabled={busy || showingEmpty || (!isSingle && total !== needed)}
        >
          {confirmText}
        </button>
      </FormActions>
    </ModalFrame>
  )
}
