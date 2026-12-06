import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Fuel } from 'lucide-react'
import cx from '../utils/cx'
import { FULL, LEVELS, RESERVE, levelKey } from '../utils/containers'
import layout from '../styles/layout.module.css'
import s from './FuelGauge.module.css'

/**
 * How full an open bottle is, drawn as a car's fuel gauge: five segments,
 * Reserve on the left, Full on the right, filled up to the current level.
 *
 * With `onChange` it is interactive: a native radio group — a `fieldset` with
 * one visually hidden radio per segment, the segment being its label — so
 * arrows, Tab and screen readers work as they do for any radio group. The
 * radios' shared `name` comes from `useId()`, unique per gauge.
 *
 * Without `onChange` it is read-only: a small picture for lists, one
 * accessible name ("Level: ¾") and no controls.
 *
 * Reserve with nothing above it is drawn in the warning colour: it is the
 * reserve light, the moment to open (or buy) another bottle. The end segments
 * show a symbol (the fuel pump at Reserve) and a scale under the dial names
 * both ends, so the words fit at any width and text size.
 *
 * @param {object} props
 * @param {number} props.value 0–4.
 * @param {(level: number) => void} [props.onChange] makes it interactive.
 * @param {string} [props.legend] the group's name (interactive only).
 * @param {boolean} [props.disabled]
 */
export default function FuelGauge({ value, onChange, legend, disabled = false }) {
  const { t } = useTranslation()
  const name = useId()
  const onReserve = value === RESERVE

  const segmentClass = (level) =>
    cx(s.segment, level <= value && s.filled, level <= value && onReserve && s.reserveFilled)

  if (!onChange) {
    return (
      <span
        className={cx(s.gauge, s.sm)}
        role="img"
        aria-label={t('container.levelAria', { level: t(levelKey(value)) })}
        data-testid="fuel-gauge"
        data-level={value}
      >
        {LEVELS.map((level) => (
          <span key={level} className={segmentClass(level)} />
        ))}
      </span>
    )
  }

  return (
    <fieldset className={s.md} disabled={disabled} data-testid="fuel-gauge" data-level={value}>
      <legend className={layout.srOnly}>{legend ?? t('container.levelLegend')}</legend>
      <span className={cx(s.gauge, s.segments)}>
        {LEVELS.map((level) => (
          <label key={level} className={segmentClass(level)}>
            <input
              type="radio"
              className={layout.srOnly}
              name={name}
              value={level}
              checked={level === value}
              onChange={() => onChange(level)}
            />
            {level === RESERVE && <Fuel className={s.reserveIcon} size={18} aria-hidden="true" />}
            <span className={s.text}>{t(levelKey(level))}</span>
          </label>
        ))}
      </span>
      {/* The dial's scale, as on a car: Reserve at one end, Full at the other.
          The segments carry the names; this only reads them out visually. */}
      <span className={s.scale} aria-hidden="true">
        <span>{t(levelKey(RESERVE))}</span>
        <span>{t(levelKey(FULL))}</span>
      </span>
    </fieldset>
  )
}
