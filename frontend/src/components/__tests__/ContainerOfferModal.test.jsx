import { screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { renderWithProviders } from '../../test/helpers'
import ContainerOfferModal from '../ContainerOfferModal'

const offer = (extra = {}) => ({
  suggested_kind: 'container',
  form: 'COLIRIO EN SOLUCIÓN',
  use_within_days: 28,
  no_limit: false,
  text: 'No utilizar EMADINE durante más de 4 semanas después de la primera apertura del envase.',
  ...extra,
})

const stock = (extra = {}) => ({ id: 7, name: 'Emadine', kind: 'units', lots: [], open_containers: [], ...extra })

function renderOffer(props = {}) {
  const handlers = { onConfirm: vi.fn(), onDecline: vi.fn(), onDismiss: vi.fn() }
  const result = renderWithProviders(
    <ContainerOfferModal stock={stock()} offer={offer()} source="AEMPS (CIMA)" busy={false} {...handlers} {...props} />,
  )
  return { ...result, ...handlers }
}

describe('ContainerOfferModal', () => {
  it('suggests tracking by bottle and quotes the agency’s sentence with its period', () => {
    renderOffer()
    expect(screen.getByRole('dialog', { name: 'Information from AEMPS (CIMA)' })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: /says it is a colirio en solución/ })).toBeChecked()
    expect(screen.getByTestId('container-offer-text')).toHaveTextContent('4 semanas')
    expect(screen.getByRole('spinbutton', { name: 'Amount' })).toHaveValue(4)
    expect(screen.getByRole('combobox', { name: 'Unit' })).toHaveValue('weeks')
  })

  it('confirms the kind and the period as shown', async () => {
    const { user, onConfirm } = renderOffer()
    await user.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(onConfirm).toHaveBeenCalledWith({ kind: 'container', useWithinDays: 28, noLimit: false })
  })

  it('confirms an edited period', async () => {
    const { user, onConfirm } = renderOffer()
    const amount = screen.getByRole('spinbutton', { name: 'Amount' })
    await user.clear(amount)
    await user.type(amount, '3')
    await user.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(onConfirm).toHaveBeenCalledWith({ kind: 'container', useWithinDays: 21, noLimit: false })
  })

  it('unticking the kind keeps units and asks no period', async () => {
    const { user, onConfirm } = renderOffer()
    await user.click(screen.getByRole('checkbox', { name: /says it is a/ }))
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(onConfirm).toHaveBeenCalledWith({ kind: 'units' })
  })

  it('a stock with lots keeps its kind: only the period is asked', async () => {
    const { user, onConfirm } = renderOffer({
      stock: stock({ kind: 'container', lots: [{ id: 1, quantity: 1 }] }),
      offer: offer({ suggested_kind: 'units' }),
    })
    expect(screen.queryByRole('checkbox', { name: /says it is a/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(onConfirm).toHaveBeenCalledWith({ kind: 'container', useWithinDays: 28, noLimit: false })
  })

  it('a stock without lot or bottle lists can still change kind', () => {
    renderOffer({ stock: { id: 7, name: 'Emadine', kind: 'units' } })
    expect(screen.getByRole('checkbox', { name: /says it is a/ })).toBeChecked()
  })

  it('offers counting in units when the agency says so', () => {
    renderOffer({ stock: stock({ kind: 'container' }), offer: offer({ suggested_kind: 'units', form: 'COMPRIMIDO' }) })
    expect(screen.getByRole('checkbox', { name: /comprimido: count it in units/ })).toBeChecked()
  })

  it('without a sentence it says to check the leaflet, and "no limit" comes ticked', () => {
    renderOffer({ offer: offer({ text: '', use_within_days: null, no_limit: true }) })
    expect(screen.getByText(/does not say how long it lasts once opened/)).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'No limit: until the expiry date' })).toBeChecked()
  })

  it('"Keep as it is" declines; closing only postpones', async () => {
    const { user, onDecline, onDismiss } = renderOffer()
    await user.click(screen.getByRole('button', { name: 'Keep as it is' }))
    expect(onDecline).toHaveBeenCalled()
    await user.keyboard('{Escape}')
    expect(onDismiss).toHaveBeenCalled()
  })

  it('holds the buttons while answering', () => {
    renderOffer({ busy: true })
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Keep as it is' })).toBeDisabled()
  })
})
