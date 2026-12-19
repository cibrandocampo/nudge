import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import cx from '../utils/cx'
import Icon from './Icon'
import buttons from '../styles/buttons.module.css'
import s from './OfflineLockedPlaceholder.module.css'

/**
 * Full-page placeholder rendered by `OfflineRouteGuard` when the user
 * navigates to a route that is locked offline (`/history`, `/settings`).
 * Shows a clear icon + message + a "back home" CTA so the user always
 * has an obvious way out — staying on the locked URL itself works too;
 * the guard swaps back to the real page once reachability returns.
 */
export default function OfflineLockedPlaceholder() {
  const navigate = useNavigate()
  const { t } = useTranslation()
  return (
    <div className={s.wrapper} data-testid="offline-locked-placeholder">
      <Icon name="wifi-off" size="lg" />
      <h1 className={s.title}>{t('offline.pageLockedTitle')}</h1>
      <p className={s.body}>{t('offline.pageLockedBody')}</p>
      <button type="button" className={cx(buttons.btn, buttons.secondary)} onClick={() => navigate('/')}>
        {t('offline.backHome')}
      </button>
    </div>
  )
}
