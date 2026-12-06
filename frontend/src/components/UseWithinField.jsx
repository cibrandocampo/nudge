import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PERIOD_UNITS, periodDays, splitPeriod } from '../utils/containers'
import cx from '../utils/cx'
import forms from '../styles/forms.module.css'
import s from './UseWithinField.module.css'

/**
 * "Use within … once opened": an amount, a unit (days, weeks, months), or
 * "No limit" (until the printed expiry). Used by the product form and by the
 * CIMA suggestion, which prefills it.
 *
 * `value` is `{ days, noLimit }`; `onChange` receives the same shape, with
 * `days: null` while the amount is empty or not a whole number.
 */
export default function UseWithinField({ value, onChange, disabled = false }) {
  const { t } = useTranslation()
  const id = useId()
  // The typed text is kept as typed ("", "0", "2"): only its meaning goes up.
  const [draft, setDraft] = useState(() => splitPeriod(value.days))

  const update = (next) => {
    setDraft(next)
    onChange({ days: periodDays(next.amount, next.unit), noLimit: false })
  }

  return (
    <div className={s.field}>
      <div className={s.period}>
        <input
          id={`${id}-amount`}
          type="number"
          inputMode="numeric"
          min={1}
          className={cx(forms.input, s.amount)}
          value={value.noLimit ? '' : draft.amount}
          onChange={(e) => update({ ...draft, amount: e.target.value })}
          disabled={disabled || value.noLimit}
          aria-label={t('container.useWithinAmount')}
          data-testid="use-within-amount"
        />
        <select
          className={cx(forms.input, s.unit)}
          value={draft.unit}
          onChange={(e) => update({ ...draft, unit: e.target.value })}
          disabled={disabled || value.noLimit}
          aria-label={t('container.useWithinUnit')}
        >
          {Object.keys(PERIOD_UNITS).map((unit) => (
            <option key={unit} value={unit}>
              {t(`container.unit.${unit}`)}
            </option>
          ))}
        </select>
      </div>
      <label className={s.noLimit}>
        <input
          type="checkbox"
          checked={value.noLimit}
          disabled={disabled}
          onChange={(e) =>
            onChange(
              e.target.checked
                ? { days: null, noLimit: true }
                : { days: periodDays(draft.amount, draft.unit), noLimit: false },
            )
          }
        />
        {t('container.noLimit')}
      </label>
    </div>
  )
}
