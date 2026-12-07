import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import FormActions from './FormActions'
import ModalFrame from './ModalFrame'
import UseWithinField from './UseWithinField'
import { containerOfferAsks } from '../utils/containers'
import cx from '../utils/cx'
import buttons from '../styles/buttons.module.css'
import s from './ContainerOfferModal.module.css'

/**
 * The agency's suggestion for a stock, asked once like the official-name
 * offer: "track it by bottle?" (from the pharmaceutical form) and "use within
 * … once opened" (read from the summary of product characteristics).
 *
 * The period is shown with the agency's own sentence, so the owner checks what
 * was read from it, and stays editable. Nothing is applied until "Confirm".
 * "Keep as it is" declines; closing (✕, Escape, back) only postpones.
 *
 * The kind is offered only while it can still change (no lots, no bottles:
 * afterwards the server keeps it and applies the period alone).
 */
export default function ContainerOfferModal({ stock, offer, source, busy, onConfirm, onDecline, onDismiss }) {
  const { t } = useTranslation()
  const offersKind = containerOfferAsks(stock, offer).kind
  const [switchKind, setSwitchKind] = useState(offersKind)
  const [period, setPeriod] = useState({ days: offer.use_within_days, noLimit: offer.no_limit })

  const kind = offersKind && switchKind ? offer.suggested_kind : stock.kind
  const asksPeriod = kind === 'container'

  const confirm = () =>
    onConfirm({
      kind,
      ...(asksPeriod && { useWithinDays: period.days, noLimit: period.noLimit }),
    })

  return (
    <ModalFrame onClose={onDismiss} title={t('container.offerTitle', { source })} testId="container-offer">
      {offersKind && (
        <label className={s.check}>
          <input type="checkbox" checked={switchKind} onChange={(e) => setSwitchKind(e.target.checked)} />
          <span>
            {offer.suggested_kind === 'container'
              ? t('container.offerByBottle', { source, form: offer.form.toLowerCase() })
              : t('container.offerByUnits', { source, form: offer.form.toLowerCase() })}
          </span>
        </label>
      )}

      {asksPeriod && (
        <div className={s.period}>
          <p className={s.label}>{t('container.useWithin')}</p>
          {offer.text ? (
            <blockquote className={s.quote} lang="es" data-testid="container-offer-text">
              {offer.text}
            </blockquote>
          ) : (
            <p className={s.hint}>{t('container.offerNoText', { source })}</p>
          )}
          <UseWithinField value={period} onChange={setPeriod} />
        </div>
      )}

      <FormActions>
        <button type="button" className={cx(buttons.btn, buttons.secondary)} onClick={onDecline} disabled={busy}>
          {t('container.offerKeep')}
        </button>
        <button
          type="button"
          className={cx(buttons.btn, buttons.primary, busy && buttons.disabled)}
          onClick={confirm}
          disabled={busy}
        >
          {t('container.offerConfirm')}
        </button>
      </FormActions>
    </ModalFrame>
  )
}
