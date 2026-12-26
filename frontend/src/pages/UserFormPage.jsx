import { useRef, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../contexts/AuthContext'
import { useAccess, useAccounts } from '../hooks/useAccounts'
import { useAccountMutation } from '../hooks/mutations/useAccountMutation'
import BackLink from '../components/BackLink'
import ConfirmModal from '../components/ConfirmModal'
import FormActions from '../components/FormActions'
import FormField from '../components/FormField'
import OptionCards from '../components/OptionCards'
import QueryHandler from '../components/QueryHandler'
import ToggleSwitch from '../components/ToggleSwitch'
import { useToast } from '../components/useToast'
import { fullName } from '../utils/displayName'
import { errorToastMessage } from '../utils/errors'
import { showInvalid } from '../utils/forms'
import { formatTimeAgo } from '../utils/time'
import cx from '../utils/cx'
import buttons from '../styles/buttons.module.css'
import forms from '../styles/forms.module.css'
import layout from '../styles/layout.module.css'
import s from './UsersPage.module.css'

const USERS = '/settings/users'
const NEW_ACCOUNT = { first_name: '', last_name: '', email: '', method: null, is_admin: false }

/** `/settings/users/new`, and the page of each account. */
export default function UserFormPage() {
  const { t } = useTranslation()
  const { id } = useParams()
  const { user } = useAuth()
  const accounts = useAccounts()
  const access = useAccess()

  if (user && !user.is_staff) return <Navigate to="/" replace />

  const account = id ? accounts.data?.find((row) => String(row.id) === id) : NEW_ACCOUNT
  const { isLoading, isError, error, data } = access.data ? accounts : access
  return (
    <div className={s.page}>
      <div>
        <BackLink to={USERS}>{t('users.title')}</BackLink>
        {account && <h1 className={layout.pageTitle}>{id ? fullName(account) : t('users.newTitle')}</h1>}
      </div>
      <QueryHandler
        isLoading={isLoading || !user}
        isError={isError}
        error={error}
        data={data}
        notFound={!account}
        notFoundKey="users.notFound"
      >
        {account && access.data && (
          <>
            <AccountForm key={account.id} account={account} levels={access.data.levels} />
            {id && <AccountStatus account={account} isMe={account.id === user?.id} />}
          </>
        )}
      </QueryHandler>
    </div>
  )
}

function AccountForm({ account, levels }) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const navigate = useNavigate()
  const { showToast } = useToast()
  const save = useAccountMutation()
  const formRef = useRef(null)
  const isNew = account.id === undefined
  const isSso = account.method === 'sso'
  // Those that are on, and the one it has even if it is off.
  const methods = ['otp', 'password'].filter((method) => levels[method] !== 'off' || method === account.method)
  // As it was when the form opened: the list reloads underneath, and what another
  // administrator changed meanwhile must not be sent back.
  const [opened] = useState({
    first_name: account.first_name,
    last_name: account.last_name,
    email: account.email,
    method: account.method ?? methods[0],
    is_admin: account.is_admin,
  })
  const [form, setForm] = useState(opened)
  const [emailError, setEmailError] = useState(null)

  const set = (field) => (value) => setForm((f) => ({ ...f, [field]: value }))
  const willGetLink = form.method === 'password' && form.method !== account.method

  if (isNew && methods.length === 0) return <p className={forms.helpText}>{t('users.noMethod')}</p>

  const handleSubmit = async (e) => {
    e.preventDefault()
    setEmailError(null)
    const values = {
      ...form,
      first_name: form.first_name.trim(),
      last_name: form.last_name.trim(),
      email: form.email.trim(),
    }
    const body = isNew
      ? values
      : Object.fromEntries(Object.entries(values).filter(([field, value]) => value !== opened[field]))
    try {
      const { link_sent: linkSent } = await save.mutateAsync({
        action: isNew ? 'create' : 'update',
        id: account.id,
        body,
      })
      if (linkSent === false) showToast({ type: 'error', message: t('users.savedLinkFailed') })
      else
        showToast({
          type: 'success',
          message: t(linkSent ? 'users.savedLinkSent' : 'users.saved', { email: values.email }),
        })
      navigate(USERS)
    } catch (err) {
      const message =
        err.body?.code === 'email_taken' ? t('setup.emailTaken') : err.body?.email ? t('users.emailInvalid') : null
      if (message) showInvalid(formRef.current, () => setEmailError(message))
      else showToast({ type: 'error', message: errorToastMessage(err, t) })
    }
  }

  return (
    <form ref={formRef} onSubmit={handleSubmit} className={s.form}>
      <section className={forms.formSection}>
        <FormField label={t('login.firstName')}>
          <input
            className={forms.input}
            type="text"
            autoComplete="off"
            value={form.first_name}
            onChange={(e) => set('first_name')(e.target.value)}
            maxLength={150}
          />
        </FormField>
        <FormField label={t('login.lastName')}>
          <input
            className={forms.input}
            type="text"
            autoComplete="off"
            value={form.last_name}
            onChange={(e) => set('last_name')(e.target.value)}
            maxLength={150}
          />
        </FormField>
        <FormField label={t('login.email')} error={emailError} required>
          <input
            className={forms.input}
            type="email"
            autoComplete="off"
            spellCheck={false}
            value={form.email}
            onChange={(e) => {
              set('email')(e.target.value)
              setEmailError(null)
            }}
            required
          />
        </FormField>
        {isSso && <p className={forms.helpText}>{t('users.ssoEmailHint')}</p>}
      </section>
      <section className={forms.formSection}>
        <h2 className={cx(forms.formSectionTitle, s.heading)}>{t('users.signsInWith')}</h2>
        {isSso ? (
          <p className={forms.helpText}>
            {account.external_username
              ? t('users.ssoAs', { username: account.external_username })
              : t('users.method.sso')}
          </p>
        ) : (
          <OptionCards
            name="method"
            label={t('users.signsInWith')}
            value={form.method}
            options={methods.map((method) => ({
              value: method,
              label: t(`users.method.${method}`),
              hint: t(`users.methodHint.${method}`),
            }))}
            onChange={set('method')}
          />
        )}
        {!isNew && willGetLink && <p className={forms.helpText}>{t('users.toPasswordHint')}</p>}
      </section>
      {/* One's own role is for another administrator to take away. */}
      {account.id !== user?.id && (
        <section className={forms.formSection}>
          <div className={s.toggleRow}>
            <ToggleSwitch checked={form.is_admin} onChange={set('is_admin')} ariaLabel={t('users.admin')} />
            <span className={s.name}>{t('users.admin')}</span>
          </div>
          <p className={forms.helpText}>{t('users.adminHint')}</p>
        </section>
      )}
      <FormActions inset>
        <button type="button" className={cx(buttons.btn, buttons.secondary)} onClick={() => navigate(USERS)}>
          {t('common.cancel')}
        </button>
        <button type="submit" className={cx(buttons.btn, buttons.primary)} disabled={save.isPending}>
          {t(isNew ? 'users.create' : 'common.save')}
        </button>
      </FormActions>
    </form>
  )
}

/** Whether the account can be used, and what can be done about it. Each acts at once. */
function AccountStatus({ account, isMe }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { showToast } = useToast()
  const change = useAccountMutation()
  const [deleting, setDeleting] = useState(false)
  const { id, email, state, method } = account
  const active = state === 'active'

  const run = async (action, done, body) => {
    setDeleting(false)
    try {
      const answer = await change.mutateAsync({ action, id, body })
      if (answer?.link_sent === false) showToast({ type: 'error', message: t('users.savedLinkFailed') })
      else showToast({ type: 'success', message: t(answer?.link_sent ? 'users.savedLinkSent' : done, { email }) })
      if (action === 'delete') navigate(USERS)
    } catch (err) {
      showToast({ type: 'error', message: errorToastMessage(err, t) })
    }
  }
  const deactivate = () => run('update', 'users.deactivateDone', { is_active: false })

  return (
    <section className={forms.formSection}>
      <h2 className={cx(forms.formSectionTitle, s.heading)}>{t(`users.state.${state}`)}</h2>
      <p className={forms.helpText}>
        {account.last_login
          ? t('users.lastSignIn', { when: formatTimeAgo(account.last_login) })
          : t('users.neverSignedIn')}
      </p>
      <div className={s.actions}>
        {method === 'password' && (active || state === 'unfinished') && (
          <button
            type="button"
            className={cx(buttons.btn, buttons.secondary)}
            onClick={() => run('sendLink', 'users.linkSent')}
            disabled={change.isPending}
          >
            {t('users.sendLink')}
          </button>
        )}
        {!active && !(method === 'password' && state === 'unfinished') && (
          <button
            type="button"
            className={cx(buttons.btn, buttons.primary)}
            onClick={() => run('update', 'users.activateDone', { is_active: true })}
            disabled={change.isPending}
          >
            {t('users.activate')}
          </button>
        )}
        {active && !isMe && (
          <button
            type="button"
            className={cx(buttons.btn, buttons.secondary)}
            onClick={deactivate}
            disabled={change.isPending}
          >
            {t('users.deactivate')}
          </button>
        )}
        {!isMe && (
          <button
            type="button"
            className={cx(buttons.btn, buttons.danger)}
            onClick={() => setDeleting(true)}
            disabled={change.isPending}
          >
            {t('users.delete')}
          </button>
        )}
      </div>
      {active && !isMe && <p className={forms.helpText}>{t('users.deactivateHint')}</p>}
      {isMe && <p className={forms.helpText}>{t('users.ownAccount')}</p>}
      {deleting && (
        <ConfirmModal
          message={t('users.deleteConfirm', { name: fullName(account) })}
          confirmLabel={t('users.delete')}
          alternative={active ? { label: t('users.deactivateInstead'), onClick: deactivate } : undefined}
          onConfirm={() => run('delete', 'users.deleteDone')}
          onCancel={() => setDeleting(false)}
        />
      )}
    </section>
  )
}
