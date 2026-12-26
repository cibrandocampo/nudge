import cx from '../utils/cx'
import buttons from '../styles/buttons.module.css'
import forms from '../styles/forms.module.css'

/** An on/off switch: a native checkbox named by `ariaLabel`. */
export default function ToggleSwitch({ checked, onChange, ariaLabel, disabled = false }) {
  return (
    <label className={cx(buttons.hit, forms.formToggleSwitch)}>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        disabled={disabled}
        aria-label={ariaLabel}
      />
      <span className={forms.formToggleTrack}>
        <span className={forms.formToggleThumb} />
      </span>
    </label>
  )
}
