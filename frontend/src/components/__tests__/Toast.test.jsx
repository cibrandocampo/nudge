import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import i18n from 'i18next'
import es from '../../i18n/es.json'
import { ToastProvider } from '../Toast'
import { useToast } from '../useToast'

function ToastTrigger({ type = 'info', message = 'hi', duration }) {
  const { showToast } = useToast()
  return (
    <button type="button" onClick={() => showToast({ type, message, duration })}>
      fire
    </button>
  )
}

function Wrapper({ children }) {
  return <ToastProvider>{children}</ToastProvider>
}

afterEach(() => {
  vi.useRealTimers()
})

describe('Toast', () => {
  it('throws when useToast is used outside provider', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    function Broken() {
      useToast()
      return null
    }
    expect(() => render(<Broken />)).toThrow(/useToast must be used within/)
    spy.mockRestore()
  })

  it('renders a toast after showToast is called', () => {
    render(<ToastTrigger message="hello world" type="success" />, { wrapper: Wrapper })
    fireEvent.click(screen.getByRole('button', { name: 'fire' }))
    expect(screen.getByText('hello world')).toBeInTheDocument()
    expect(screen.getByTestId('toast-success')).toBeInTheDocument()
  })

  it('dismisses manually via the close button', () => {
    render(<ToastTrigger message="manual" />, { wrapper: Wrapper })
    fireEvent.click(screen.getByRole('button', { name: 'fire' }))
    fireEvent.click(screen.getByRole('button', { name: /dismiss/i }))
    expect(screen.queryByText('manual')).not.toBeInTheDocument()
  })

  it('auto-dismisses after the configured duration', () => {
    vi.useFakeTimers()
    render(<ToastTrigger message="auto" duration={100} />, { wrapper: Wrapper })
    fireEvent.click(screen.getByRole('button', { name: 'fire' }))
    expect(screen.getByText('auto')).toBeInTheDocument()
    act(() => {
      vi.advanceTimersByTime(150)
    })
    expect(screen.queryByText('auto')).not.toBeInTheDocument()
  })

  it('falls back gracefully when type is unknown', () => {
    render(<ToastTrigger message="weird" type="weird" />, { wrapper: Wrapper })
    fireEvent.click(screen.getByRole('button', { name: 'fire' }))
    // Unknown type still renders the message (Info icon is the default)
    expect(screen.getByText('weird')).toBeInTheDocument()
    expect(screen.getByTestId('toast-weird')).toBeInTheDocument()
  })

  it('invokes the action callback and dismisses when the action button is clicked', () => {
    function ActionTrigger({ onAction }) {
      const { showToast } = useToast()
      return (
        <button
          type="button"
          onClick={() =>
            showToast({
              type: 'info',
              message: 'with action',
              action: { label: 'Undo', onClick: onAction },
            })
          }
        >
          fire
        </button>
      )
    }
    const onAction = vi.fn()
    render(<ActionTrigger onAction={onAction} />, { wrapper: Wrapper })
    fireEvent.click(screen.getByRole('button', { name: 'fire' }))
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('with action')).not.toBeInTheDocument()
  })

  it('shows two actions side by side and runs the one clicked', () => {
    function TwoActions({ onUndo, onLevel }) {
      const { showToast } = useToast()
      return (
        <button
          type="button"
          onClick={() =>
            showToast({
              type: 'success',
              message: 'two actions',
              actions: [
                { label: 'Undo', onClick: onUndo },
                { label: 'How much is left?', onClick: onLevel },
              ],
            })
          }
        >
          fire
        </button>
      )
    }
    const onUndo = vi.fn()
    const onLevel = vi.fn()
    render(<TwoActions onUndo={onUndo} onLevel={onLevel} />, { wrapper: Wrapper })
    fireEvent.click(screen.getByRole('button', { name: 'fire' }))
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'How much is left?' }))
    expect(onLevel).toHaveBeenCalledTimes(1)
    expect(onUndo).not.toHaveBeenCalled()
    expect(screen.queryByText('two actions')).not.toBeInTheDocument()
  })

  it('keeps at most two actions and skips empty ones', () => {
    function ManyActions() {
      const { showToast } = useToast()
      return (
        <button
          type="button"
          onClick={() =>
            showToast({
              message: 'many',
              actions: [null, { label: 'A' }, { label: 'B' }, { label: 'C' }],
            })
          }
        >
          fire
        </button>
      )
    }
    render(<ManyActions />, { wrapper: Wrapper })
    fireEvent.click(screen.getByRole('button', { name: 'fire' }))
    expect(screen.getByRole('button', { name: 'A' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'B' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'C' })).not.toBeInTheDocument()
  })

  it('tolerates an action without an onClick callback', () => {
    function ActionTrigger() {
      const { showToast } = useToast()
      return (
        <button
          type="button"
          onClick={() =>
            showToast({
              type: 'info',
              message: 'silent action',
              action: { label: 'OK' },
            })
          }
        >
          fire
        </button>
      )
    }
    render(<ActionTrigger />, { wrapper: Wrapper })
    fireEvent.click(screen.getByRole('button', { name: 'fire' }))
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))
    expect(screen.queryByText('silent action')).not.toBeInTheDocument()
  })

  it('stacks multiple toasts simultaneously', () => {
    render(
      <>
        <ToastTrigger message="first" type="info" />
        <ToastTrigger message="second" type="error" />
      </>,
      { wrapper: Wrapper },
    )
    const buttons = screen.getAllByRole('button', { name: 'fire' })
    fireEvent.click(buttons[0])
    fireEvent.click(buttons[1])
    expect(screen.getByText('first')).toBeInTheDocument()
    expect(screen.getByText('second')).toBeInTheDocument()
    expect(screen.getByTestId('toast-info')).toBeInTheDocument()
    expect(screen.getByTestId('toast-error')).toBeInTheDocument()
  })

  // #166: a toast with «Undo» must stay while the user is on it.
  describe('while the user is on it', () => {
    const fire = (duration = 100) => {
      vi.useFakeTimers()
      render(<ToastTrigger message="held" duration={duration} />, { wrapper: Wrapper })
      fireEvent.click(screen.getByRole('button', { name: 'fire' }))
      return screen.getByTestId('toast-info')
    }
    const wait = (ms) => act(() => vi.advanceTimersByTime(ms))

    it('does not close while the pointer is on it, and gets its whole time back after', () => {
      const toast = fire()
      fireEvent.pointerEnter(toast)
      wait(500)
      expect(screen.getByText('held')).toBeInTheDocument()

      fireEvent.pointerLeave(toast)
      wait(90)
      expect(screen.getByText('held')).toBeInTheDocument()
      wait(20)
      expect(screen.queryByText('held')).not.toBeInTheDocument()
    })

    it('does not close while one of its controls has the focus', () => {
      fire()
      const close = screen.getByRole('button', { name: 'Dismiss notification' })
      act(() => close.focus())
      wait(500)
      expect(screen.getByText('held')).toBeInTheDocument()

      act(() => close.blur())
      wait(110)
      expect(screen.queryByText('held')).not.toBeInTheDocument()
    })

    it('waits for both the pointer and the focus to leave', () => {
      const toast = fire()
      const close = screen.getByRole('button', { name: 'Dismiss notification' })
      fireEvent.pointerEnter(toast)
      act(() => close.focus())
      fireEvent.pointerLeave(toast)
      wait(500)
      expect(screen.getByText('held')).toBeInTheDocument()
    })

    it('leaves a toast with no duration open', () => {
      const toast = fire(0)
      fireEvent.pointerEnter(toast)
      fireEvent.pointerLeave(toast)
      wait(10_000)
      expect(screen.getByText('held')).toBeInTheDocument()
    })
  })

  it('names the region and the close button in the user language', async () => {
    i18n.addResourceBundle('es', 'translation', es)
    await act(() => i18n.changeLanguage('es'))
    try {
      render(<ToastTrigger message="hola" />, { wrapper: Wrapper })
      fireEvent.click(screen.getByRole('button', { name: 'fire' }))
      expect(screen.getByRole('region', { name: 'Notificaciones' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Cerrar notificación' })).toBeInTheDocument()
    } finally {
      await act(() => i18n.changeLanguage('en'))
    }
  })
})
