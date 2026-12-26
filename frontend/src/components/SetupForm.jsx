import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../contexts/AuthContext'
import buttons from '../styles/buttons.module.css'
import forms from '../styles/forms.module.css'
import cx from '../utils/cx'
import { shouldAutoFocus, showInvalid } from '../utils/forms'
import FormField from './FormField'
import NewPasswordField from './NewPasswordField'
import s from './SetupForm.module.css'

const FIELD_ERRORS = {
  email_taken: ['email', 'setup.emailTaken'],
  same_password: ['password', 'setup.samePassword'],
}

/**
 * The first administrator, who has just entered the email and password of the
 * server's `.env`: gives their details and a password of their own.
 * `onExpired`: somebody did it meanwhile.
 */
export default function SetupForm({ email, password, onDone, onExpired }) {
  const { t } = useTranslation()
  const { setUp } = useAuth()
  const formRef = useRef(null)
  const [form, setForm] = useState({ firstName: '', lastName: '', email, password: '' })
  // `field` is the input the message is about; null for one about the form.
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)

  const set = (field) => (value) => {
    setForm((f) => ({ ...f, [field]: value }))
    setError((e) => (e?.field === field ? null : e))
  }
  const errorOf = (field) => (error?.field === field ? error.message : null)

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError(null)
    setSaving(true)
    try {
      await setUp({
        email,
        password,
        new_email: form.email.trim(),
        first_name: form.firstName.trim(),
        last_name: form.lastName.trim(),
        new_password: form.password,
      })
      onDone()
    } catch (err) {
      if (err.message === 'invalid') {
        onExpired()
        return
      }
      const [field, key] = FIELD_ERRORS[err.message] ?? []
      if (field) showInvalid(formRef.current, () => setError({ field, message: t(key) }))
      else if (err.message === 'weak_password')
        showInvalid(formRef.current, () => setError({ field: 'password', message: err.detail }))
      else setError({ field: null, message: t(err.status === 429 ? 'login.rateLimited' : 'setup.error') })
    } finally {
      setSaving(false)
    }
  }

  return (
    <form ref={formRef} onSubmit={handleSubmit} className={s.form}>
      <h1 className={s.title}>{t('setup.title')}</h1>
      <p className={forms.helpText}>{t('setup.hint')}</p>
      <FormField label={t('login.firstName')}>
        <input
          className={forms.input}
          type="text"
          autoComplete="given-name"
          value={form.firstName}
          onChange={(e) => set('firstName')(e.target.value)}
          required
          pattern=".*\S.*"
          autoFocus={shouldAutoFocus()}
        />
      </FormField>
      <FormField label={t('login.lastName')}>
        <input
          className={forms.input}
          type="text"
          autoComplete="family-name"
          value={form.lastName}
          onChange={(e) => set('lastName')(e.target.value)}
          required
          pattern=".*\S.*"
        />
      </FormField>
      <FormField label={t('login.email')} error={errorOf('email')}>
        <input
          className={forms.input}
          type="email"
          autoComplete="username"
          spellCheck={false}
          value={form.email}
          onChange={(e) => set('email')(e.target.value)}
          required
        />
      </FormField>
      <NewPasswordField value={form.password} onChange={set('password')} error={errorOf('password')} />
      {error && !error.field && (
        <p className={forms.error} role="alert">
          {error.message}
        </p>
      )}
      <button className={cx(buttons.btn, buttons.primary)} type="submit" disabled={saving}>
        {saving ? t('login.submitting') : t('setup.save')}
      </button>
    </form>
  )
}
