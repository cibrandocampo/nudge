import { useRef, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../contexts/AuthContext'
import { useAccounts } from '../hooks/useAccounts'
import { useAccountMutation } from '../hooks/mutations/useAccountMutation'
import BackLink from '../components/BackLink'
import ConfirmModal from '../components/ConfirmModal'
import Icon from '../components/Icon'
import QueryHandler from '../components/QueryHandler'
import { useToast } from '../components/useToast'
import { fullName } from '../utils/displayName'
import { errorToastMessage } from '../utils/errors'
import { formatTimeAgo } from '../utils/time'
import cx from '../utils/cx'
import buttons from '../styles/buttons.module.css'
import cards from '../styles/cards.module.css'
import forms from '../styles/forms.module.css'
import layout from '../styles/layout.module.css'
import s from './UsersPage.module.css'

/** Those who wait for an administrator, and every other account. */
export default function UsersPage() {
  const { t, i18n } = useTranslation()
  const { user } = useAuth()
  const { data, isLoading, isError, error } = useAccounts()
  const settle = useAccountMutation()
  const { showToast } = useToast()
  const [toReject, setToReject] = useState(null)
  const titleRef = useRef(null)

  // The page can render before the user is known (ProtectedRoute): wait, then decide.
  if (user && !user.is_staff) return <Navigate to="/" replace />

  const waiting = (data ?? [])
    .filter((account) => account.state === 'waiting')
    .sort((a, b) => new Date(a.requested_at) - new Date(b.requested_at))
  const accounts = (data ?? [])
    .filter((account) => account.state !== 'waiting')
    .sort((a, b) => fullName(a).localeCompare(fullName(b), i18n.language))

  const handle = async ({ id, email }, action) => {
    setToReject(null)
    try {
      await settle.mutateAsync({ id, action })
      showToast({ type: 'success', message: t(`users.${action}Done`, { email }) })
    } catch (err) {
      const message = err?.status === 404 ? t('users.alreadySettled') : errorToastMessage(err, t)
      showToast({ type: 'error', message })
    }
    // The button that had the focus goes away with its row.
    titleRef.current?.focus()
  }

  return (
    <div className={s.page}>
      <div>
        <BackLink to="/settings">{t('users.backToSettings')}</BackLink>
        <div className={s.header}>
          <h1 ref={titleRef} tabIndex={-1} className={cx(layout.pageTitle, s.title)}>
            {t('users.title')}
          </h1>
          <Link to="/settings/users/new" className={cx(buttons.btn, buttons.secondary)}>
            <Icon name="plus" />
            {t('users.new')}
          </Link>
        </div>
      </div>
      <QueryHandler isLoading={isLoading || !user} isError={isError} error={error} data={data}>
        {waiting.length > 0 && (
          <section className={s.group}>
            <h2 className={layout.sectionTitle}>{t('users.waiting', { count: waiting.length })}</h2>
            <p className={forms.helpText}>{t('users.waitingHint')}</p>
            <ul className={s.list}>
              {waiting.map((request) => (
                <li key={request.id} className={cx(cards.card, s.request)}>
                  <div className={s.who}>
                    <p className={s.name}>{fullName(request)}</p>
                    {fullName(request) !== request.email && <p className={forms.helpText}>{request.email}</p>}
                    {request.external_username && (
                      <p className={forms.helpText}>
                        {t('users.externalUser', { username: request.external_username })}
                      </p>
                    )}
                    <p className={forms.helpText}>{t('users.asked', { when: formatTimeAgo(request.requested_at) })}</p>
                  </div>
                  <div className={s.actions}>
                    <button
                      type="button"
                      className={cx(buttons.btn, buttons.danger)}
                      aria-label={t('users.rejectNamed', { email: request.email })}
                      onClick={() => setToReject(request)}
                      disabled={settle.isPending}
                    >
                      {t('users.reject')}
                    </button>
                    <button
                      type="button"
                      className={cx(buttons.btn, buttons.primary)}
                      aria-label={t('users.approveNamed', { email: request.email })}
                      onClick={() => handle(request, 'approve')}
                      disabled={settle.isPending}
                    >
                      {t('users.approve')}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
        <section className={s.group}>
          {waiting.length > 0 && <h2 className={layout.sectionTitle}>{t('users.accounts')}</h2>}
          <ul className={cx(cards.card, s.accounts)}>
            {accounts.map((account) => (
              <li key={account.id}>
                <Link to={`/settings/users/${account.id}`} className={s.account}>
                  <span className={s.who}>
                    <span className={s.name}>{fullName(account)}</span>
                    {fullName(account) !== account.email && <span className={forms.helpText}>{account.email}</span>}
                    <span className={forms.helpText}>
                      {[t(`users.method.${account.method}`), account.is_admin && t('users.admin')]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                    {account.state !== 'active' && <span className={s.state}>{t(`users.state.${account.state}`)}</span>}
                  </span>
                  <Icon name="chevron-right" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </QueryHandler>
      {toReject && (
        <ConfirmModal
          message={t('users.rejectConfirm', { email: toReject.email })}
          confirmLabel={t('users.reject')}
          onConfirm={() => handle(toReject, 'reject')}
          onCancel={() => setToReject(null)}
        />
      )}
    </div>
  )
}
