import { useEffect, useRef, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../contexts/AuthContext'
import PasswordInput from '../components/PasswordInput'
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

// What to say when the identity provider did not let the person in; the email
// form stays there as the other way.
const SSO_NOTICES = {
  unavailable: 'login.sso.unavailable',
  denied: 'login.sso.denied',
  no_email: 'login.sso.noEmail',
  limited: 'login.rateLimited',
  expired: 'login.sso.expired',
  offline: 'login.sso.offline',
}

// Two-step wizard for /login. A third step ("name") is shown only for
// newly-created users so they can fill in first/last name before
// reaching the dashboard. The onboarding gate in ProtectedRoute
// re-routes here if a logged-in user with empty names somehow lands on
// a protected route — `isNewUser` then jumps the wizard straight to
// step 3 on mount.
export default function LoginPage() {
  const {
    user,
    loginStart,
    loginVerify,
    loginLink,
    completeProfile,
    isNewUser,
    allowSelfSignup,
    ssoName,
    ssoResult,
    clearSsoResult,
  } = useAuth()
  const reachable = useServerReachable()
  const navigate = useNavigate()
  const { t } = useTranslation()

  const [step, setStep] = useState('email') // 'email' | 'otp' | 'ssoCode' | 'waiting' | 'password' | 'name'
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
    if (ssoResult === 'code') setStep('ssoCode')
    else if (ssoResult === 'pending') setStep('waiting')
    else setSsoNotice(ssoResult)
    clearSsoResult()
  }, [ssoResult, clearSsoResult])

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
      setResendCooldown(method === 'otp' ? RESEND_COOLDOWN_SECONDS : 0)
      setStep(method === 'password' ? 'password' : 'otp')
    } catch (err) {
      if (err?.message === 'user_not_found') failOnField(t('login.errorUserNotFound'))
      else if (err?.message === 'approval_pending') setStep('waiting')
      else if (err?.message === 'disposable_email') failOnField(t('login.errorDisposableEmail'))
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
    const { is_new } = await (step === 'ssoCode' ? loginLink(payload.code) : loginVerify(email, payload))
    if (is_new) {
      setStep('name')
    } else {
      navigate('/')
    }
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
      if (err?.message === 'approval_pending') setStep('waiting')
      else if (err?.message === 'expired') {
        goBackToEmail()
        setSsoNotice('expired')
      } else if (err?.status === 429) setError(t('login.rateLimited'))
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
      if (err?.status === 429) setError(t('login.rateLimited'))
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
      await loginStart(email)
      setInfo(t('login.otpSent'))
      setResendCooldown(RESEND_COOLDOWN_SECONDS)
    } catch (err) {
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
    <div className={s.page}>
      <div className={s.card}>
        <img src="/icons/source.svg" alt="Nudge" className={s.logoImg} />
        <p className={s.tagline}>{t('login.tagline')}</p>

        {ssoResult === 'done' && (
          <div role="status">
            <h1 className={s.stepTitle}>{t('login.sso.finishing')}</h1>
            <Spinner />
          </div>
        )}

        {step === 'email' && ssoResult !== 'done' && (
          <form ref={formRef} onSubmit={handleEmailSubmit} className={s.form}>
            {allowSelfSignup === true && <h1 className={s.stepTitle}>{t('login.signInOrRegister')}</h1>}
            {allowSelfSignup === false && <h1 className={s.stepTitle}>{t('login.signIn')}</h1>}
            {/* Until the auth config arrives (or if it never does), the screen
                still has its h1 (#169), unseen so the title does not flicker. */}
            {allowSelfSignup == null && <h1 className={layout.srOnly}>{t('login.signIn')}</h1>}
            {ssoNotice && (
              <p className={s.notice} role="alert">
                {t(SSO_NOTICES[ssoNotice] ?? 'login.sso.failed', { name: ssoLabel })}
              </p>
            )}
            <input
              className={forms.input}
              type="email"
              placeholder={t('login.email')}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoFocus={shouldAutoFocus()}
              {...invalidProps}
            />
            {error && (
              <p className={forms.error} role="alert">
                {error}
              </p>
            )}
            <button className={s.btn} type="submit" disabled={loading}>
              {loading ? t('login.submitting') : t('login.continue')}
            </button>
            {ssoName && (
              <>
                <p className={s.separator}>{t('login.sso.or')}</p>
                <a className={cx(buttons.btn, buttons.secondary, s.sso)} href={SSO_START_URL} onClick={handleSsoClick}>
                  {t('login.sso.signIn', { name: ssoName })}
                </a>
              </>
            )}
          </form>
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

        {(step === 'otp' || step === 'ssoCode') && (
          <form ref={formRef} onSubmit={handleOtpSubmit} className={s.form}>
            <h1 className={s.stepTitle}>{t('login.checkEmail')}</h1>
            <p className={forms.helpText}>
              {step === 'otp' ? t('login.checkEmailHint', { email }) : t('login.sso.codeHint', { name: ssoLabel })}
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
            <button className={s.btn} type="submit" disabled={loading || code.length !== 6}>
              {loading ? t('login.submitting') : t('login.verify')}
            </button>
            {/* A link code is asked for by signing in with the provider again. */}
            {step === 'otp' && (
              <button type="button" className={s.linkBtn} onClick={handleResend} disabled={resendCooldown > 0}>
                {resendCooldown > 0 ? t('login.resendIn', { seconds: resendCooldown }) : t('login.resend')}
              </button>
            )}
            <button type="button" className={s.linkBtn} onClick={goBackToEmail}>
              {t('login.back')}
            </button>
          </form>
        )}

        {step === 'password' && (
          <form ref={formRef} onSubmit={handlePasswordSubmit} className={s.form}>
            <h1 className={s.stepTitle}>{t('login.welcomeBack')}</h1>
            <PasswordInput
              placeholder={t('login.password')}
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
            <button className={s.btn} type="submit" disabled={loading || password.length === 0}>
              {loading ? t('login.submitting') : t('login.submit')}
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
            <button className={s.btn} type="submit" disabled={loading || !firstName.trim() || !lastName.trim()}>
              {loading ? t('login.submitting') : t('login.continue')}
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
