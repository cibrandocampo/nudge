import { useTranslation } from 'react-i18next'
import ModalFrame from './ModalFrame'
import OpenContainers from './OpenContainers'
import { useStock } from '../hooks/useStock'
import layout from '../styles/layout.module.css'

/**
 * "How much is left?" from outside the product page: the inventory's swipe and
 * the toast after completing a routine. A bottom sheet with the stock's open
 * bottles and their gauges (`OpenContainers`), read from the stock's cache so
 * it follows every change made in it, offline too.
 */
export default function ContainerSheet({ stockId, onClose }) {
  const { t } = useTranslation()
  const { data: stock } = useStock(stockId)

  return (
    <ModalFrame
      onClose={onClose}
      variant="sheet"
      title={t('container.sheetTitle', { name: stock?.name ?? '' })}
      testId="container-sheet"
    >
      {stock ? <OpenContainers stock={stock} /> : <div className={layout.spinner} data-testid="spinner" />}
    </ModalFrame>
  )
}
