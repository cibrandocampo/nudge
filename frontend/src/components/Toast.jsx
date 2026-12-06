import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, CheckCircle, Info, X, XCircle } from 'lucide-react'
import { ToastContext } from './ToastContext'
import buttons from '../styles/buttons.module.css'
import cx from '../utils/cx'
import s from './Toast.module.css'

const DEFAULT_DURATION = 4000

const ICONS = {
  info: Info,
  success: CheckCircle,
  warning: AlertTriangle,
  error: XCircle,
}

let idCounter = 0

export function ToastProvider({ children }) {
  const { t } = useTranslation()
  const [toasts, setToasts] = useState([])
  // Keep a ref of active timers so `dismissToast` can cancel them and we can
  // clean everything up on unmount.
  const timers = useRef(new Map())
  // Toasts the user is on, by pointer or focus: their timer waits (#166).
  const held = useRef(new Map())

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id))
    const handle = timers.current.get(id)
    if (handle) {
      clearTimeout(handle)
      timers.current.delete(id)
    }
    held.current.delete(id)
  }, [])

  const startTimer = useCallback(
    (id, duration) => {
      clearTimeout(timers.current.get(id))
      timers.current.set(
        id,
        setTimeout(() => dismissToast(id), duration),
      )
    },
    [dismissToast],
  )

  const showToast = useCallback(
    ({ type = 'info', message, duration = DEFAULT_DURATION, action = null, actions = null }) => {
      idCounter += 1
      const id = idCounter
      // `actions` (at most two, e.g. Undo and "How much is left?") or the
      // single `action` most callers pass: one list either way.
      const list = (actions ?? (action ? [action] : [])).filter(Boolean).slice(0, 2)
      setToasts((prev) => [...prev, { id, type, message, actions: list, duration }])
      // `duration: 0` means "keep it open until the user acts" — used by the
      // sync-errors toast (T065) so it can't scroll off-screen before the
      // user notices.
      if (duration > 0) startTimer(id, duration)
      return id
    },
    [startTimer],
  )

  // While the pointer or the focus is on a toast, it does not close: a toast
  // with «Undo» must stay until the user can reach it (WCAG 2.2.1). When both
  // leave, it gets its whole duration again.
  const hold = (toast, how, on) => {
    if (toast.duration <= 0) return
    const state = { pointer: false, focus: false, ...held.current.get(toast.id), [how]: on }
    held.current.set(toast.id, state)
    if (state.pointer || state.focus) {
      clearTimeout(timers.current.get(toast.id))
      timers.current.delete(toast.id)
    } else if (!timers.current.has(toast.id)) {
      startTimer(toast.id, toast.duration)
    }
  }

  useEffect(() => {
    const active = timers.current
    return () => {
      active.forEach((handle) => clearTimeout(handle))
      active.clear()
    }
  }, [])

  return (
    <ToastContext.Provider value={{ showToast, dismissToast }}>
      {children}
      <div className={s.stack} role="region" aria-label={t('toast.region')}>
        {toasts.map((toast) => {
          const Icon = ICONS[toast.type] ?? Info
          return (
            <div
              key={toast.id}
              className={`${s.toast} ${s[toast.type] ?? ''}`}
              role={toast.type === 'error' ? 'alert' : 'status'}
              data-testid={`toast-${toast.type}`}
              onPointerEnter={() => hold(toast, 'pointer', true)}
              onPointerLeave={() => hold(toast, 'pointer', false)}
              onFocus={() => hold(toast, 'focus', true)}
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) hold(toast, 'focus', false)
              }}
            >
              <Icon className={s.icon} size={18} aria-hidden="true" />
              <span className={s.message}>{toast.message}</span>
              {toast.actions.length > 0 && (
                <span className={s.actions}>
                  {toast.actions.map((action, index) => (
                    <button
                      key={index}
                      type="button"
                      className={s.action}
                      onClick={() => {
                        action.onClick?.()
                        dismissToast(toast.id)
                      }}
                    >
                      {action.label}
                    </button>
                  ))}
                </span>
              )}
              <button
                type="button"
                className={cx(buttons.hit, s.close)}
                onClick={() => dismissToast(toast.id)}
                aria-label={t('toast.dismiss')}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          )
        })}
      </div>
    </ToastContext.Provider>
  )
}
