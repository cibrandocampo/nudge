import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import FormActions from './FormActions'
import ModalFrame from './ModalFrame'
import cx from '../utils/cx'
import buttons from '../styles/buttons.module.css'
import s from './StockValuesConfirmModal.module.css'

// Human labels for the fields `reconcileStockFromLot` can report. Keeping the
// map here — rather than deriving a key from the field name — means an unknown
// field shows its raw name instead of a missing-translation warning.
const FIELD_LABELS = {
  name: 'stockValues.fieldName',
  gtin: 'stockValues.fieldGtin',
  national_code: 'stockValues.fieldNationalCode',
  default_lot_quantity: 'stockValues.fieldDefaultLotQuantity',
  kind: 'stockForm.kindLabel',
  use_within: 'container.useWithin',
}

// Fields holding text rather than a code: laid out to be read, not compared
// digit by digit (see `.valuesText`).
const TEXT_FIELDS = new Set(['name', 'kind', 'use_within'])

/**
 * Asks whether a saved lot should redefine the product's stored values.
 *
 * Only reached for a genuine disagreement: a blank value is filled silently by
 * `reconcileStockFromLot`, and matching values never get here. The case that
 * justifies the prompt is a one-off quantity — registering the 6 leftovers of
 * an opened 10-pack must not quietly become the new default.
 *
 * **Neither outcome is destructive.** The lot is created either way; this only
 * decides whether the product's defaults change. Hence no danger styling, and
 * "keep" is a plain cancel rather than a warning.
 *
 * With `selectable`, each row has a checkbox (all checked at first) and
 * `onConfirm` receives the fields left checked: the edit form's scan review
 * (T257), where each proposed value is taken or left on its own.
 *
 * Props:
 *   discrepancies — `[{ field, current, next }]`, straight from the helper;
 *                   values are shown as given (already formatted)
 *   onConfirm     — adopt the new values (`(fields) => …` when selectable)
 *   onCancel      — leave the product untouched
 *   title, intro  — i18n keys; default to the lot wording. The official-name
 *                   offer (T112) reuses the modal with its own copy
 *   introValues   — interpolation values for `intro`
 *   confirmLabel, cancelLabel — i18n keys of the two buttons
 *   selectable    — one checkbox per row
 *   busy          — an answer is in flight: both actions are held
 *   onDismiss     — closing (X, Escape, backdrop) without answering; defaults
 *                   to `onCancel`, which is what the lot question wants
 */
export default function StockValuesConfirmModal({
  discrepancies,
  onConfirm,
  onCancel,
  title = 'stockValues.title',
  intro = 'stockValues.intro',
  introValues,
  confirmLabel = 'stockValues.update',
  cancelLabel = 'stockValues.keep',
  selectable = false,
  busy = false,
  onDismiss,
}) {
  const { t } = useTranslation()
  const [picked, setPicked] = useState(() => new Set(discrepancies.map(({ field }) => field)))

  const toggle = (field) =>
    setPicked((prev) => {
      const next = new Set(prev)
      if (next.has(field)) next.delete(field)
      else next.add(field)
      return next
    })

  const confirm = () =>
    selectable ? onConfirm(discrepancies.map(({ field }) => field).filter((f) => picked.has(f))) : onConfirm()

  return (
    // `ModalFrame` renders only its own props, so the testid lives on a wrapper
    // inside it rather than being silently dropped.
    <ModalFrame onClose={onDismiss ?? onCancel} title={t(title)}>
      <div data-testid="stock-values-confirm">
        <p className={s.intro}>{t(intro, introValues)}</p>
        <ul className={s.list}>
          {discrepancies.map(({ field, current, next }) => {
            const body = (
              <>
                <span className={s.field}>{FIELD_LABELS[field] ? t(FIELD_LABELS[field]) : field}</span>
                <span className={cx(s.values, TEXT_FIELDS.has(field) && s.valuesText)}>
                  {/* Rendered as-is: a GTIN is a string whose leading zero is
                      significant, so it must never pass through numeric formatting. */}
                  <span className={s.current} data-testid="stock-values-current">
                    {formatValue(current)}
                  </span>
                  <span className={s.arrow} aria-hidden="true">
                    →
                  </span>
                  <span className={s.next} data-testid="stock-values-next">
                    {formatValue(next)}
                  </span>
                </span>
              </>
            )
            return (
              <li key={field} className={s.row} data-testid="stock-values-row">
                {selectable ? (
                  <label className={s.pick}>
                    <input
                      type="checkbox"
                      checked={picked.has(field)}
                      onChange={() => toggle(field)}
                      data-testid={`stock-values-pick-${field}`}
                    />
                    <span className={s.pickBody}>{body}</span>
                  </label>
                ) : (
                  body
                )}
              </li>
            )
          })}
        </ul>
        <FormActions>
          <button
            className={cx(buttons.btn, buttons.secondary)}
            onClick={onCancel}
            disabled={busy}
            data-testid="stock-values-keep"
          >
            {t(cancelLabel)}
          </button>
          <button
            className={cx(buttons.btn, buttons.primary)}
            onClick={confirm}
            disabled={busy}
            data-testid="stock-values-update"
          >
            {t(confirmLabel)}
          </button>
        </FormActions>
      </div>
    </ModalFrame>
  )
}

/**
 * A blank value shows as an em dash: the scan review (T257) can propose a
 * period where none is set. The lot question never sends one (the helper puts
 * blanks in `silent`), and `undefined` must not render either way.
 */
function formatValue(value) {
  if (value === '' || value === null || value === undefined) return '—'
  return String(value)
}
