import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import AuthCard from '../components/AuthCard'
import NewPasswordField from '../components/NewPasswordField'
import { useAuth } from '../contexts/AuthContext'
import buttons from '../styles/buttons.module.css'
import forms from '../styles/forms.module.css'
import cx from '../utils/cx'
import { shouldAutoFocus, showInvalid } from '../utils/forms'
import s from './LoginPage.module.css'

/** `#<uid>.<token>`, as the email carries it; null for anything else. */
function parseLink(hash) {
  const [, uid, token] = /^#(\d+)\.(\S+)$/.exec(hash) ?? []
  return uid ? { uid, token } : null
}

/**
 * Where the link of the email leads: the person chooses their password and is
 * in. The token travels after the `#`, so no server sees it, and leaves the
 * address at once, so that neither the history nor a shared screen keeps it.
 */
export default function ActivatePage() {
  const { t } = useTranslation()
  const { choosePassword } = useAuth()
  const { hash } = useLocation()
  const navigate = useNavigate()
  const formRef = useRef(null)
  const [link, setLink] = useState(() => parseLink(hash))
  const [password, setPassword] = useState('')
  const [fieldError, setFieldError] = useState(null)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)

  // Also a link opened over this same screen, which only changes the hash.
  useEffect(() => {
    if (!hash) return
    setLink(parseLink(hash))
    navigate('/activate', { replace: true })
  }, [hash, navigate])

  const handleSubmit = async (e) => {
    e.preventDefault()
    setFieldError(null)
    setError(null)
    setSaving(true)
    try {
      await choosePassword({ ...link, password })
      navigate('/', { replace: true })
    } catch (err) {
      if (err.message === 'invalid_link') setLink(null)
      else if (err.message === 'weak_password') showInvalid(formRef.current, () => setFieldError(err.detail))
      else if (err.message === 'method_off') setError(t('activate.methodOff'))
      else setError(t(err.status === 429 ? 'login.rateLimited' : 'activate.error'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <AuthCard>
      {link ? (
        <form ref={formRef} onSubmit={handleSubmit} className={s.form}>
          <h1 className={s.stepTitle}>{t('activate.title')}</h1>
          <NewPasswordField
            value={password}
            onChange={(value) => {
              setPassword(value)
              setFieldError(null)
            }}
            error={fieldError}
            autoFocus={shouldAutoFocus()}
          />
          {error && (
            <p className={forms.error} role="alert">
              {error}
            </p>
          )}
          <button className={cx(buttons.btn, buttons.primary)} type="submit" disabled={saving}>
            {saving ? t('login.submitting') : t('activate.save')}
          </button>
        </form>
      ) : (
        <div className={s.form} role="status">
          <h1 className={s.stepTitle}>{t('activate.invalid')}</h1>
          <p className={forms.helpText}>{t('activate.invalidHint')}</p>
          <Link className={cx(buttons.btn, buttons.secondary)} to="/login">
            {t('activate.goToSignIn')}
          </Link>
        </div>
      )}
    </AuthCard>
  )
}
