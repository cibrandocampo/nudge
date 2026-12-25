import { useRef, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../contexts/AuthContext'
import { useSignupRequests } from '../hooks/useSignupRequests'
import { useSettleSignupRequest } from '../hooks/mutations/useSettleSignupRequest'
import BackLink from '../components/BackLink'
import ConfirmModal from '../components/ConfirmModal'
import EmptyCard from '../components/EmptyCard'
import QueryHandler from '../components/QueryHandler'
import { useToast } from '../components/useToast'
import { errorToastMessage } from '../utils/errors'
import { formatTimeAgo } from '../utils/time'
import cx from '../utils/cx'
import buttons from '../styles/buttons.module.css'
import cards from '../styles/cards.module.css'
import forms from '../styles/forms.module.css'
import layout from '../styles/layout.module.css'
import s from './SignupRequestsPage.module.css'

export default function SignupRequestsPage() {
  const { t } = useTranslation()
  const { user } = useAuth()
  const { data: requests, isLoading, isError, error } = useSignupRequests()
  const settle = useSettleSignupRequest()
  const { showToast } = useToast()
  const [toReject, setToReject] = useState(null)
  const titleRef = useRef(null)

  // The page can render before the user is known (ProtectedRoute): wait, then decide.
  if (user && !user.is_staff) return <Navigate to="/" replace />

  const handle = async ({ id, email }, action) => {
    setToReject(null)
    try {
      await settle.mutateAsync({ id, action })
      showToast({ type: 'success', message: t(`signupRequests.${action}Done`, { email }) })
    } catch (err) {
      const message = err?.status === 404 ? t('signupRequests.alreadySettled') : errorToastMessage(err, t)
      showToast({ type: 'error', message })
    }
    // The button that had the focus goes away with its row.
    titleRef.current?.focus()
  }

  return (
    <>
      <BackLink to="/settings">{t('signupRequests.back')}</BackLink>
      <QueryHandler isLoading={isLoading || !user} isError={isError} error={error} data={requests}>
        <h1 ref={titleRef} tabIndex={-1} className={cx(layout.pageTitle, s.title)}>
          {t('signupRequests.title')}
        </h1>
        {requests?.length === 0 ? (
          <EmptyCard title={t('signupRequests.empty')} message={t('signupRequests.emptyHint')} />
        ) : (
          <>
            <p className={forms.helpText}>{t('signupRequests.hint')}</p>
            <ul className={s.list}>
              {requests?.map((request) => (
                <li key={request.id} className={cx(cards.card, s.request)}>
                  <div className={s.who}>
                    <p className={s.email}>{request.email}</p>
                    {request.external_username && (
                      <p className={forms.helpText}>
                        {t('signupRequests.externalUser', { username: request.external_username })}
                      </p>
                    )}
                    <p className={forms.helpText}>
                      {t('signupRequests.asked', { when: formatTimeAgo(request.requested_at) })}
                    </p>
                  </div>
                  <div className={s.actions}>
                    <button
                      type="button"
                      className={cx(buttons.btn, buttons.danger)}
                      aria-label={t('signupRequests.rejectNamed', { email: request.email })}
                      onClick={() => setToReject(request)}
                      disabled={settle.isPending}
                    >
                      {t('signupRequests.reject')}
                    </button>
                    <button
                      type="button"
                      className={cx(buttons.btn, buttons.primary)}
                      aria-label={t('signupRequests.approveNamed', { email: request.email })}
                      onClick={() => handle(request, 'approve')}
                      disabled={settle.isPending}
                    >
                      {t('signupRequests.approve')}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </QueryHandler>
      {toReject && (
        <ConfirmModal
          message={t('signupRequests.rejectConfirm', { email: toReject.email })}
          confirmLabel={t('signupRequests.reject')}
          onConfirm={() => handle(toReject, 'reject')}
          onCancel={() => setToReject(null)}
        />
      )}
    </>
  )
}
