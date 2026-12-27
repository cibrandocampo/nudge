import { useState } from 'react'
import { Navigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../contexts/AuthContext'
import { useAccess, useAccounts } from '../hooks/useAccounts'
import { usePendingLevels, useUpdateAccess } from '../hooks/mutations/useUpdateAccess'
import BackLink from '../components/BackLink'
import ConfirmModal from '../components/ConfirmModal'
import QueryHandler from '../components/QueryHandler'
import { useToast } from '../components/useToast'
import { errorToastMessage } from '../utils/errors'
import cx from '../utils/cx'
import cards from '../styles/cards.module.css'
import forms from '../styles/forms.module.css'
import layout from '../styles/layout.module.css'
import s from './AccessPage.module.css'

const GUIDE =
  'https://github.com/cibrandocampo/nudge/blob/main/docs/configuration.md#sign-in-with-an-identity-provider-oidc'
const METHODS = ['sso', 'otp', 'password']
const COLUMNS = ['login', 'signup', 'signup_access']

/**
 * What each sign-in method allows. A method has one level (`off`, or one of
 * COLUMNS); on screen, signing in is a tick, and so is each kind of
 * registration, which needs it and leaves the other out.
 */
export default function AccessPage() {
  const { t } = useTranslation()
  const { user } = useAuth()
  const access = useAccess()
  const accounts = useAccounts() // turning a method off says how many use it
  const pending = usePendingLevels()
  const { showToast } = useToast()
  const update = useUpdateAccess({
    onError: (err) => showToast({ type: 'error', message: errorToastMessage(err, t) }),
  })
  const [turningOff, setTurningOff] = useState(null)

  if (user && !user.is_staff) return <Navigate to="/" replace />

  const { isLoading, isError, error, data } = access.data ? accounts : access
  const usersOf = (method) => accounts.data.filter((a) => a.method === method && a.state !== 'deactivated').length

  const save = (method, level) => {
    setTurningOff(null)
    update.mutate({ method, level })
  }

  const toggle = (method, column, checked) => {
    if (column !== 'login') save(method, checked ? column : 'login')
    else if (checked) save(method, 'login')
    else if (usersOf(method) > 0) setTurningOff(method)
    else save(method, 'off')
  }

  return (
    <div>
      <BackLink to="/settings">{t('users.backToSettings')}</BackLink>
      <h1 className={layout.pageTitle}>{t('access.title')}</h1>
      <QueryHandler isLoading={isLoading || !user} isError={isError} error={error} data={data}>
        <div className={cx(cards.card, s.box)}>
          <table className={s.table} aria-label={t('access.title')}>
            <thead>
              <tr>
                <th scope="col">{t('access.method')}</th>
                {COLUMNS.map((column) => (
                  <th key={column} scope="col">
                    {t(`access.${column}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {access.data &&
                accounts.data &&
                METHODS.map((method) => {
                  const level = pending[method] ?? access.data.levels[method]
                  const unavailable = method === 'sso' && !access.data.sso_configured
                  const name = t(`users.method.${method}`)
                  return (
                    <tr key={method}>
                      <th scope="row">
                        {name}
                        {unavailable && (
                          <span className={s.missing}>
                            {t('access.notConfigured')}{' '}
                            <a href={GUIDE} target="_blank" rel="noopener">
                              {t('access.guide')}
                            </a>
                          </span>
                        )}
                      </th>
                      {COLUMNS.map((column) =>
                        // Nobody registers with a password.
                        method === 'password' && column !== 'login' ? (
                          <td key={column} className={s.none}>
                            <span aria-hidden="true">—</span>
                            <span className={layout.srOnly}>{t('access.notPossible')}</span>
                          </td>
                        ) : (
                          <td key={column}>
                            <label className={s.option}>
                              <input
                                type="checkbox"
                                aria-label={`${name}: ${t(`access.${column}`)}`}
                                checked={column === 'login' ? level !== 'off' : level === column}
                                disabled={unavailable || (column !== 'login' && level === 'off')}
                                onChange={(e) => toggle(method, column, e.target.checked)}
                              />
                              <span className={s.optionText}>{t(`access.${column}`)}</span>
                            </label>
                          </td>
                        ),
                      )}
                    </tr>
                  )
                })}
            </tbody>
          </table>
        </div>
        <dl className={s.notes}>
          {[...COLUMNS, 'password'].map((note) => (
            <div key={note}>
              <dt>{t(note === 'password' ? 'users.method.password' : `access.${note}`)}</dt>
              <dd className={forms.helpText}>{t(`access.hint.${note}`)}</dd>
            </div>
          ))}
        </dl>
      </QueryHandler>
      {turningOff && (
        <ConfirmModal
          message={t('access.turnOffConfirm', {
            method: t(`users.method.${turningOff}`),
            count: usersOf(turningOff),
          })}
          confirmLabel={t('access.turnOff')}
          onConfirm={() => save(turningOff, 'off')}
          onCancel={() => setTurningOff(null)}
        />
      )}
    </div>
  )
}
