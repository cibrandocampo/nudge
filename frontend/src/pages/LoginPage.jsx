import { useEffect, useRef, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../contexts/AuthContext'
import AuthCard from '../components/AuthCard'
import PasswordInput from '../components/PasswordInput'
import SetupForm from '../components/SetupForm'
import Spinner from '../components/Spinner'
import { useServerReachable } from '../hooks/useServerReachable'
import cx from '../utils/cx'
import { shouldAutoFocus, showInvalid } from '../utils/forms'
import { markSsoTrip, SSO_START_URL } from '../utils/sso'
import buttons from '../styles/buttons.module.css'
import forms from '../styles/forms.module.css'
import layout from '../styles/layout.module.css'
import s from './LoginPage.module.css'

const RESEND_COOLDOWN_SECONDS = 30

// What to say about the button of the identity provider: how the trip ended, or
// why it does not start.
const SSO_NOTICES = {
  unavailable: 'login.sso.unavailable',
  denied: 'login.sso.denied',
  no_email: 'login.sso.noEmail',
  no_account: 'login.sso.noAccount',
  email_taken: 'login.sso.emailTaken',
  email_changed: 'login.sso.emailChanged',
  off: 'login.sso.off',
  limited: 'login.rateLimited',
  offline: 'login.sso.offline',
  // An account that was going to be linked: it took too long, or SSO is off now.
  expired: 'login.sso.linkExpired',
  method_off: 'login.sso.off',
  use_button: 'login.sso.useButton', // the email typed is of an account that signs in with it
}

// Why an email does not go on, about the field.
const EMAIL_ERRORS = {
  user_not_found: 'login.errorUserNotFound',
  disposable_email: 'login.errorDisposableEmail',
  method_off: 'login.errorMethodOff',
  not_activated: 'login.errorNotActivated',
}

// The ways in that the administrators have turned on: the identity provider's
// button, the email form, or both. The form is a two-step wizard. A third step
// ("name") is shown only for newly-created users so they can fill in first/last
// name before reaching the dashboard. The onboarding gate in ProtectedRoute
// re-routes here if a logged-in user with empty names somehow lands on
// a protected route — `isNewUser` then jumps the wizard straight to
// step 3 on mount.
export default function LoginPage() {
  const {
    user,
    loginStart,
    loginVerify,
    linkStart,
    linkAccount,
    completeProfile,
    isNewUser,
    emailForm,
    allowSelfSignup,
    ssoName,
    ssoResult,
    clearSsoResult,
  } = useAuth()
  const reachable = useServerReachable()
  const navigate = useNavigate()
  const { t } = useTranslation()

  const [step, setStep] = useState('email') // 'email' | 'linking' | 'otp' | 'waiting' | 'password' | 'setup' | 'name'
  // The steps `otp` and `password` prove that the account is theirs, to link it to
  // the provider, instead of signing in.
  const [linking, setLinking] = useState(false)
  const [ssoNotice, setSsoNotice] = useState(null)
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [loading, setLoading] = useState(false)
  const [resendCooldown, setResendCooldown] = useState(0)
  const [otpFocused, setOtpFocused] = useState(false)
  const formRef = useRef(null)

  // An error about what was typed takes the user back to the field. A rate limit
  // is not about the field, so it only shows its message.
  const failOnField = (message) => showInvalid(formRef.current, () => setError(message))
  const fieldInvalid = Boolean(error) && error !== t('login.rateLimited')
  const invalidProps = fieldInvalid ? { 'aria-invalid': true, 'data-invalid': 'true' } : {}

  // Returning logged-in-but-incomplete user (redirected here by the
  // onboarding gate in ProtectedRoute). Skip straight to the name step.
  useEffect(() => {
    if (isNewUser) setStep('name')
  }, [isNewUser])

  // Back from the identity provider (`done` finishes by itself, AuthContext).
  useEffect(() => {
    if (!ssoResult || ssoResult === 'done') return
    if (ssoResult === 'pending') setStep('waiting')
    else if (ssoResult === 'link') setStep('linking')
    else setSsoNotice(ssoResult)
    clearSsoResult()
  }, [ssoResult, clearSsoResult])

  const askForProof = (method) => {
    setResendCooldown(method === 'otp' ? RESEND_COOLDOWN_SECONDS : 0)
    setStep(method === 'password' ? 'password' : 'otp')
  }

  // Which account it is, once: asking sends the code.
  const linkAsked = useRef(false)
  useEffect(() => {
    if (step !== 'linking' || linkAsked.current) return
    linkAsked.current = true
    linkStart()
      .then((account) => {
        setLinking(true)
        setEmail(account.email)
        askForProof(account.method)
      })
      .catch((err) => {
        setStep('email')
        setSsoNotice(err?.status === 429 ? 'limited' : err?.message)
      })
  }, [step, linkStart])

  // Resend cooldown ticker — only active during the OTP step.
  useEffect(() => {
    if (step !== 'otp' || resendCooldown === 0) return
    const timer = setTimeout(() => setResendCooldown((prev) => prev - 1), 1000)
    return () => clearTimeout(timer)
  }, [step, resendCooldown])

  const reset = () => {
    setCode('')
    setPassword('')
    setError('')
    setInfo('')
    setSsoNotice(null)
  }

  const goBackToEmail = () => {
    setStep('email')
    setLinking(false)
    reset()
  }

  const handleEmailSubmit = async (e) => {
    e.preventDefault()
    setError('')
    setInfo('')
    setSsoNotice(null)
    setLoading(true)
    try {
      const { method } = await loginStart(email)
      if (method === 'sso') {
        setSsoNotice('use_button')
        return
      }
      askForProof(method)
    } catch (err) {
      if (EMAIL_ERRORS[err?.message]) failOnField(t(EMAIL_ERRORS[err.message]))
      else if (err?.message === 'approval_pending') setStep('waiting')
      else if (err?.status === 429) setError(t('login.rateLimited'))
      else setError(t('login.error'))
    } finally {
      setLoading(false)
    }
  }

  const handleSsoClick = (e) => {
    if (reachable) {
      markSsoTrip()
      return
    }
    // The page would leave for an error screen.
    e.preventDefault()
    setSsoNotice('offline')
  }

  const finishLogin = async (payload) => {
    const { is_new } = await (linking ? linkAccount(payload) : loginVerify(email, payload))
    if (is_new) {
      setStep('name')
    } else {
      navigate('/')
    }
  }

  // Whether `err` ends the linking: then, back to the button, saying why.
  const linkIsOver = (err) => {
    if (!linking || !['expired', 'method_off'].includes(err?.message)) return false
    goBackToEmail()
    setSsoNotice(err.message)
    return true
  }

  // Single source for the OTP submit, used by both the form's onSubmit
  // (Enter key / Verify button) and the auto-submit on the 6th digit.
  // Takes an explicit `codeValue` because the auto-submit path calls in
  // from onChange where the React state hasn't committed yet.
  const submitOtp = async (codeValue) => {
    if (loading) return
    setError('')
    setLoading(true)
    try {
      await finishLogin({ code: codeValue })
    } catch (err) {
      if (linkIsOver(err)) return
      if (err?.message === 'approval_pending') setStep('waiting')
      else if (err?.status === 429) setError(t('login.rateLimited'))
      else if (err?.message === 'method_off') setError(t('login.errorMethodOff'))
      else failOnField(t('login.codeInvalid'))
    } finally {
      setLoading(false)
    }
  }

  const handleOtpSubmit = (e) => {
    e.preventDefault()
    submitOtp(code)
  }

  const handleCodeChange = (e) => {
    const next = e.target.value.replace(/\D/g, '').slice(0, 6)
    setCode(next)
    // Auto-verify once the 6th digit lands — covers both typing the
    // last char and pasting all six at once. The loading guard inside
    // `submitOtp` makes a duplicate click on Verify a no-op.
    if (next.length === 6) submitOtp(next)
  }

  const handlePasswordSubmit = async (e) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      await finishLogin({ password })
    } catch (err) {
      if (linkIsOver(err)) return
      if (err?.message === 'setup_required') setStep('setup')
      else if (err?.status === 429) setError(t('login.rateLimited'))
      else if (err?.message === 'method_off') setError(t('login.errorMethodOff'))
      else failOnField(t('login.error'))
    } finally {
      setLoading(false)
    }
  }

  const handleResend = async () => {
    if (resendCooldown > 0) return
    setError('')
    setInfo('')
    try {
      await (linking ? linkStart() : loginStart(email))
      setInfo(t('login.otpSent'))
      setResendCooldown(RESEND_COOLDOWN_SECONDS)
    } catch (err) {
      if (linkIsOver(err)) return
      if (err?.status === 429) setError(t('login.rateLimited'))
      else setError(t('login.error'))
    }
  }

  const handleNameSubmit = async (e) => {
    e.preventDefault()
    const first = firstName.trim()
    const last = lastName.trim()
    if (!first || !last) {
      failOnField(t('login.namesRequired'))
      return
    }
    setError('')
    setLoading(true)
    try {
      await completeProfile(first, last)
      navigate('/')
    } catch {
      setError(t('login.error'))
    } finally {
      setLoading(false)
    }
  }

  // Already signed in (a bookmark, an old tab, an installed app reopened here):
  // straight home. A new user without a name stays, for the name step.
  if (user && !isNewUser) return <Navigate to="/" replace />

  const ssoLabel = ssoName ?? 'SSO' // until the server says its name

  return (
    <AuthCard>
      {(ssoResult === 'done' || step === 'linking') && (
        <div role="status">
          <h1 className={s.stepTitle}>{t('login.sso.finishing')}</h1>
          <Spinner />
        </div>
      )}

      {step === 'email' && ssoResult !== 'done' && (
        <div className={s.form}>
          {ssoNotice && (
            <p className={s.notice} role="alert">
              {t(SSO_NOTICES[ssoNotice] ?? 'login.sso.failed', { name: ssoLabel })}
            </p>
          )}
          {ssoName && (
            <a className={cx(buttons.btn, buttons.primary, s.sso)} href={SSO_START_URL} onClick={handleSsoClick}>
              {t('login.sso.signIn', { name: ssoName })}
            </a>
          )}
          {ssoName && emailForm && <p className={s.separator}>{t('login.sso.or')}</p>}
          {emailForm && (
            <form ref={formRef} onSubmit={handleEmailSubmit} className={s.form}>
              {/* Until the auth config arrives (or if it never does), the screen
                    still has its h1 (#169), unseen so the title does not flicker. */}
              <h1 className={allowSelfSignup == null ? layout.srOnly : s.stepTitle}>
                {t(allowSelfSignup ? 'login.signInOrRegister' : 'login.signIn')}
              </h1>
              <input
                className={forms.input}
                type="email"
                autoComplete="username"
                spellCheck={false}
                placeholder={t('login.email')}
                aria-label={t('login.email')}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoFocus={!ssoName && shouldAutoFocus()}
                {...invalidProps}
              />
              {error && (
                <p className={forms.error} role="alert">
                  {error}
                </p>
              )}
              <button
                className={cx(buttons.btn, ssoName ? buttons.secondary : buttons.primary)}
                type="submit"
                disabled={loading}
              >
                {loading ? t('login.submitting') : t('login.continue')}
              </button>
            </form>
          )}
          {!emailForm && <h1 className={layout.srOnly}>{t('login.signIn')}</h1>}
          {emailForm == null && !ssoName && <Spinner />}
          {emailForm === false && !ssoName && <p className={forms.helpText}>{t('login.noMethod')}</p>}
        </div>
      )}

      {step === 'setup' && (
        <SetupForm email={email} password={password} onDone={() => navigate('/')} onExpired={goBackToEmail} />
      )}

      {step === 'waiting' && (
        <div className={s.form}>
          <h1 className={s.stepTitle}>{t('login.waiting')}</h1>
          <p className={forms.helpText}>{t('login.waitingHint')}</p>
          <button type="button" className={s.linkBtn} onClick={goBackToEmail}>
            {t('login.back')}
          </button>
        </div>
      )}

      {step === 'otp' && (
        <form ref={formRef} onSubmit={handleOtpSubmit} className={s.form}>
          <h1 className={s.stepTitle}>{t(linking ? 'login.sso.linkTitle' : 'login.checkEmail')}</h1>
          <p className={forms.helpText}>
            {linking ? t('login.sso.linkWithCode', { email, name: ssoLabel }) : t('login.checkEmailHint', { email })}
          </p>
          <div className={s.otpWrap}>
            <input
              className={s.otpHiddenInput}
              type="text"
              inputMode="numeric"
              pattern="\d{6}"
              maxLength={6}
              autoComplete="one-time-code"
              placeholder={t('login.code')}
              aria-label={t('login.code')}
              value={code}
              onChange={handleCodeChange}
              onFocus={() => setOtpFocused(true)}
              onBlur={() => setOtpFocused(false)}
              required
              autoFocus={shouldAutoFocus()}
              {...invalidProps}
            />
            <div className={s.otpSlots} aria-hidden="true">
              {[0, 1, 2, 3, 4, 5].map((i) => {
                const isActive = otpFocused && i === code.length
                const cls = [s.otpSlot, isActive && s.otpSlotActive].filter(Boolean).join(' ')
                return (
                  <div key={i} className={cls}>
                    {code[i] || ''}
                  </div>
                )
              })}
            </div>
          </div>
          {error && (
            <p className={forms.error} role="alert">
              {error}
            </p>
          )}
          {info && <p className={forms.helpText}>{info}</p>}
          <button className={cx(buttons.btn, buttons.primary)} type="submit" disabled={loading || code.length !== 6}>
            {loading ? t('login.submitting') : t(linking ? 'login.sso.link' : 'login.verify')}
          </button>
          <button type="button" className={s.linkBtn} onClick={handleResend} disabled={resendCooldown > 0}>
            {resendCooldown > 0 ? t('login.resendIn', { seconds: resendCooldown }) : t('login.resend')}
          </button>
          <button type="button" className={s.linkBtn} onClick={goBackToEmail}>
            {t('login.back')}
          </button>
        </form>
      )}

      {step === 'password' && (
        <form ref={formRef} onSubmit={handlePasswordSubmit} className={s.form}>
          <h1 className={s.stepTitle}>{t(linking ? 'login.sso.linkTitle' : 'login.welcomeBack')}</h1>
          {linking && <p className={forms.helpText}>{t('login.sso.linkWithPassword', { email, name: ssoLabel })}</p>}
          <PasswordInput
            autoComplete="current-password"
            placeholder={t('login.password')}
            aria-label={t('login.password')}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            autoFocus={shouldAutoFocus()}
            {...invalidProps}
          />
          {error && (
            <p className={forms.error} role="alert">
              {error}
            </p>
          )}
          <button
            className={cx(buttons.btn, buttons.primary)}
            type="submit"
            disabled={loading || password.length === 0}
          >
            {loading ? t('login.submitting') : t(linking ? 'login.sso.link' : 'login.submit')}
          </button>
          <button type="button" className={s.linkBtn} onClick={goBackToEmail}>
            {t('login.back')}
          </button>
        </form>
      )}

      {step === 'name' && (
        <form ref={formRef} onSubmit={handleNameSubmit} className={s.form}>
          <h1 className={s.stepTitle}>{t('login.completeProfile')}</h1>
          <p className={forms.helpText}>{t('login.completeProfileHint')}</p>
          <input
            className={forms.input}
            type="text"
            placeholder={t('login.firstName')}
            value={firstName}
            onChange={(e) => setFirstName(e.target.value)}
            required
            autoFocus={shouldAutoFocus()}
            data-invalid={fieldInvalid && !firstName.trim() ? 'true' : undefined}
          />
          <input
            className={forms.input}
            type="text"
            placeholder={t('login.lastName')}
            value={lastName}
            onChange={(e) => setLastName(e.target.value)}
            required
            data-invalid={fieldInvalid && !lastName.trim() ? 'true' : undefined}
          />
          {error && (
            <p className={forms.error} role="alert">
              {error}
            </p>
          )}
          <button
            className={cx(buttons.btn, buttons.primary)}
            type="submit"
            disabled={loading || !firstName.trim() || !lastName.trim()}
          >
            {loading ? t('login.submitting') : t('login.continue')}
          </button>
        </form>
      )}
    </AuthCard>
  )
}
