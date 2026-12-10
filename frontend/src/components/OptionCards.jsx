import cx from '../utils/cx'
import Icon from './Icon'
import s from './OptionCards.module.css'

/**
 * A single choice between a few options, each a card with a title and a hint
 * (the routine's reminder mode, a product's kind). A native radio group: the
 * radio is the source of truth, visually hidden; the chosen card is filled.
 *
 * Each radio is named by its title only (`aria-label`), so the hint does not
 * leak into its accessible name. An option may carry an icon (a product's type,
 * drawn as in the creation's first step); it is decorative.
 *
 * @param {object} props
 * @param {string} props.name the radios' shared name
 * @param {string} props.label the group's accessible name
 * @param {string} props.value the chosen option
 * @param {{value: string, label: string, hint?: string, icon?: string}[]} props.options
 * @param {(value: string) => void} props.onChange
 * @param {boolean} [props.disabled]
 */
export default function OptionCards({ name, label, value, options, onChange, disabled = false }) {
  return (
    <div className={s.options} role="radiogroup" aria-label={label} aria-disabled={disabled || undefined}>
      {options.map((option) => (
        <label
          key={option.value}
          className={cx(
            s.option,
            option.icon && s.optionWithIcon,
            value === option.value && s.optionActive,
            disabled && s.optionDisabled,
          )}
        >
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={value === option.value}
            aria-label={option.label}
            disabled={disabled}
            onChange={() => onChange(option.value)}
          />
          {option.icon && <Icon name={option.icon} className={s.optionIcon} />}
          <span className={s.optionLabel}>{option.label}</span>
          {option.hint && <span className={s.optionHint}>{option.hint}</span>}
        </label>
      ))}
    </div>
  )
}
