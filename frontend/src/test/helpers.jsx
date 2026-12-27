import { QueryClientProvider } from '@tanstack/react-query'
import { NudgeQueryClient } from '../query/queryClient'
import { act, render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import { onTestFinished } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { AppVersionProvider } from '../contexts/AppVersionContext'
import { AuthContext } from '../contexts/AuthContext'
import { list } from '../offline/queue'

const defaultAuth = {
  user: {
    id: 1,
    username: 'testuser',
    email: 'testuser@example.com',
    is_staff: false,
    method: 'password',
    timezone: 'Europe/Madrid',
    language: 'en',
    daily_notification_time: '08:00:00',
  },
  loginStart: vi.fn().mockResolvedValue({ method: 'password' }),
  loginVerify: vi.fn().mockResolvedValue({ is_new: false }),
  linkStart: vi.fn().mockResolvedValue({ email: 'test@example.com', method: 'password' }),
  linkAccount: vi.fn().mockResolvedValue({ is_new: false }),
  completeProfile: vi.fn().mockResolvedValue(undefined),
  logout: vi.fn(),
  // Same as the real one: the size of the offline queue at call time.
  pendingChangesCount: async () => (await list()).length,
  userIsLive: true,
  loading: false,
  isNewUser: false,
  emailForm: true,
  allowSelfSignup: null,
  ssoName: null,
  ssoResult: null,
  clearSsoResult: vi.fn(),
  setUp: vi.fn().mockResolvedValue({ is_new: false }),
  choosePassword: vi.fn().mockResolvedValue({ is_new: false }),
}

/**
 * Canonical test helper: wraps UI in QueryClientProvider + ToastProvider +
 * AuthContext + MemoryRouter — the same set the live app uses in App.jsx.
 * Each call creates a fresh QueryClient so caches don't leak between tests.
 */
export function renderWithProviders(ui, options = {}) {
  const { auth = {}, initialEntries = ['/'], queryClient, ...renderOptions } = options

  const authValue = { ...defaultAuth, ...auth }
  const qc =
    // The app's client: its network mode follows what a query holds (query/queryClient.js).
    queryClient ?? new NudgeQueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })

  function Wrapper({ children }) {
    return (
      <QueryClientProvider client={qc}>
        <AppVersionProvider>
          <ToastProvider>
            <AuthContext.Provider value={authValue}>
              <MemoryRouter
                initialEntries={initialEntries}
                future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
              >
                {children}
              </MemoryRouter>
            </AuthContext.Provider>
          </ToastProvider>
        </AppVersionProvider>
      </QueryClientProvider>
    )
  }

  return {
    ...render(ui, { wrapper: Wrapper, ...renderOptions }),
    user: userEvent.setup(),
    authValue,
    queryClient: qc,
  }
}

/** A mouse or trackpad for this test; the default environment counts as touch. */
export function mockFinePointer() {
  const original = window.matchMedia
  window.matchMedia = (query) => ({
    matches: query === '(pointer: fine)',
    addEventListener: () => {},
    removeEventListener: () => {},
  })
  onTestFinished(() => {
    window.matchMedia = original
  })
}

/** Stands in for the browser's (or Android's) «back» in a test. */
export function BrowserBack() {
  const navigate = useNavigate()
  return <button onClick={() => navigate(-1)}>browser back</button>
}

/**
 * Let every offline-queue read already in flight land inside `act`.
 *
 * Components reading the queue (`useQueueEntries`) load it from IndexedDB
 * after mounting and again on every queue change. `fake-indexeddb` serves
 * requests in order, so awaiting one more read inside `act` lets the earlier
 * ones resolve — and their state updates apply — within it. Use it before
 * asserting on what such a component shows once the queue is known, and
 * before a test ends right after changing the queue.
 */
export async function flushQueueReads() {
  await act(async () => {
    await list()
  })
}

export { default as userEvent } from '@testing-library/user-event'
export * from '@testing-library/react'
