import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import forms from '../styles/forms.module.css'
import FormField from './FormField'
import PasswordInput from './PasswordInput'

/** A password the person makes up: what it needs, and why it was refused. */
export default function NewPasswordField({ value, onChange, error, autoFocus }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <FormField label={t('password.new')} controlId={id} errorId={`${id}-error`} error={error}>
      <PasswordInput
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete="new-password"
        minLength={8}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : `${id}-hint`}
        required
        autoFocus={autoFocus}
      />
      {!error && (
        <p id={`${id}-hint`} className={forms.helpText}>
          {t('password.hint')}
        </p>
      )}
    </FormField>
  )
}
