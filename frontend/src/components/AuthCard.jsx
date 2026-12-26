import { useTranslation } from 'react-i18next'
import s from './AuthCard.module.css'

/** The frame of the screens seen without a session: signing in, choosing a password. */
export default function AuthCard({ children }) {
  const { t } = useTranslation()
  return (
    <div className={s.page}>
      <div className={s.card}>
        <img src="/icons/source.svg" alt="Nudge" className={s.logoImg} />
        <p className={s.tagline}>{t('login.tagline')}</p>
        {children}
      </div>
    </div>
  )
}
