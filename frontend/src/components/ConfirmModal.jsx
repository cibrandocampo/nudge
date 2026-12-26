import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import FormActions from './FormActions'
import ModalFrame from './ModalFrame'
import cx from '../utils/cx'
import buttons from '../styles/buttons.module.css'
import s from './ConfirmModal.module.css'

// The question names the dialog (it has no title), and the safe action takes
// the focus, so Enter right after opening never confirms a deletion.
// `alternative` ({ label, onClick }) offers something less drastic beside it.
export default function ConfirmModal({ message, onConfirm, onCancel, confirmLabel, alternative }) {
  const { t } = useTranslation()
  const messageId = useId()

  return (
    <ModalFrame onClose={onCancel} showClose={false} labelledBy={messageId}>
      <p id={messageId} className={s.message}>
        {message}
      </p>
      <FormActions>
        <button className={cx(buttons.btn, buttons.secondary)} onClick={onCancel} autoFocus>
          {t('common.cancel')}
        </button>
        {alternative && (
          <button className={cx(buttons.btn, buttons.secondary)} onClick={alternative.onClick}>
            {alternative.label}
          </button>
        )}
        <button className={cx(buttons.btn, buttons.danger, buttons.filled)} onClick={onConfirm}>
          {confirmLabel ?? t('common.confirm')}
        </button>
      </FormActions>
    </ModalFrame>
  )
}
