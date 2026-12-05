import { screen, fireEvent } from '@testing-library/react'
import { renderWithProviders } from '../../test/helpers'
import ConfirmModal from '../ConfirmModal'

describe('ConfirmModal', () => {
  const props = {
    message: 'Are you sure?',
    onConfirm: vi.fn(),
    onCancel: vi.fn(),
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders message text', () => {
    renderWithProviders(<ConfirmModal {...props} />)
    expect(screen.getByText('Are you sure?')).toBeInTheDocument()
  })

  it('calls onCancel when Cancel button clicked', async () => {
    const { user } = renderWithProviders(<ConfirmModal {...props} />)
    await user.click(screen.getByText('Cancel'))
    expect(props.onCancel).toHaveBeenCalled()
  })

  it('calls onConfirm when Confirm button clicked', async () => {
    const { user } = renderWithProviders(<ConfirmModal {...props} />)
    await user.click(screen.getByText('Confirm'))
    expect(props.onConfirm).toHaveBeenCalled()
  })

  it('calls onCancel when overlay is clicked', () => {
    renderWithProviders(<ConfirmModal {...props} />)
    fireEvent.click(screen.getByRole('dialog').parentElement)
    expect(props.onCancel).toHaveBeenCalled()
  })

  it('does not call onCancel when the dialog box is clicked', () => {
    renderWithProviders(<ConfirmModal {...props} />)
    fireEvent.click(screen.getByRole('dialog'))
    expect(props.onCancel).not.toHaveBeenCalled()
  })

  it('calls onCancel on Escape key', () => {
    renderWithProviders(<ConfirmModal {...props} />)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(props.onCancel).toHaveBeenCalled()
  })

  // #164: without a title, the dialog used to be named "Close".
  it('is named by its question', () => {
    renderWithProviders(<ConfirmModal {...props} />)
    expect(screen.getByRole('dialog', { name: 'Are you sure?' })).toBeInTheDocument()
  })

  it('puts the focus on Cancel, the safe action', () => {
    renderWithProviders(<ConfirmModal {...props} />)
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
  })

  it('renders custom confirmLabel', () => {
    renderWithProviders(<ConfirmModal {...props} confirmLabel="Delete" />)
    expect(screen.getByText('Delete')).toBeInTheDocument()
  })
})
