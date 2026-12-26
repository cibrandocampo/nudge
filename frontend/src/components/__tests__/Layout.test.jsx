import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'

vi.mock('../../hooks/useInstallPrompt', () => ({
  useInstallPrompt: vi.fn(() => ({
    canInstall: false,
    hasNativePrompt: false,
    platform: 'other',
    triggerNativePrompt: vi.fn(),
  })),
}))

// Toggleable reachability mock for the offline-locked nav tests at the
// end of the file. Defaults to ``true`` so every existing case keeps
// behaving exactly as before. The locked-nav tests flip it to ``false``
// in their setup and reset to ``true`` in afterEach.
const reachableRef = { current: true }
vi.mock('../../hooks/useServerReachable', () => ({
  useServerReachable: () => reachableRef.current,
}))

import { server } from '../../test/mocks/server'
import { renderWithProviders } from '../../test/helpers'
import { useInstallPrompt } from '../../hooks/useInstallPrompt'
import Layout from '../Layout'
import { useLogRoutine } from '../../hooks/mutations/useLogRoutine'
import { clear as clearQueue } from '../../offline/queue'

const BASE = 'http://localhost/api'

function setNotification(permission) {
  Object.defineProperty(window, 'Notification', {
    value: { permission, requestPermission: vi.fn() },
    writable: true,
  })
}

async function stubSubscription(sub) {
  const reg = await navigator.serviceWorker.ready
  reg.pushManager.getSubscription.mockResolvedValue(sub)
}

// Each test starts from no permission: a `granted` left by a previous one
// would make the notice read the subscription after that test has ended.
beforeEach(() => setNotification('default'))

describe('Layout', () => {
  describe('with the on-screen keyboard', () => {
    let viewport
    let field

    const resize = (height) =>
      act(() => {
        viewport.height = height
        viewport.dispatchEvent(new Event('resize'))
      })

    beforeEach(() => {
      viewport = Object.assign(new EventTarget(), { width: 412, height: 900, scale: 1 })
      Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport })
      field = document.createElement('input')
      document.body.appendChild(field)
    })

    afterEach(() => {
      field.remove()
      delete window.visualViewport
    })

    it('marks the document while the keyboard is up', () => {
      renderWithProviders(<Layout />)
      act(() => field.focus())

      resize(500)

      expect(document.documentElement.dataset.keyboard).toBe('open')
    })

    it('clears the mark when the keyboard closes', () => {
      renderWithProviders(<Layout />)
      act(() => field.focus())
      resize(500)

      resize(900)

      expect(document.documentElement.dataset.keyboard).toBeUndefined()
    })
  })

  it('renders 4 nav links', () => {
    renderWithProviders(<Layout />)
    expect(screen.getByText('Routines')).toBeInTheDocument()
    expect(screen.getByText('Inventory')).toBeInTheDocument()
    expect(screen.getByText('History')).toBeInTheDocument()
    expect(screen.getByText('Settings')).toBeInTheDocument()
  })

  it.each([
    ['/', 'Routines'],
    ['/settings', 'Settings'],
  ])('at %s, %s is the current tab', (path, name) => {
    renderWithProviders(<Layout />, { initialEntries: [path] })
    const link = screen.getByRole('link', { name })
    expect(link).toHaveAttribute('aria-current', 'page')
    expect(link).toHaveAttribute('data-current')
  })

  it('names the navigation', () => {
    renderWithProviders(<Layout />)
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument()
  })

  it('renders Header component', () => {
    renderWithProviders(<Layout />)
    expect(screen.getByText('nudge')).toBeInTheDocument()
  })

  it('Settings carries no dot with actions pending: the notice says it', async () => {
    setNotification('default')
    await stubSubscription(null)
    renderWithProviders(<Layout />)
    await screen.findByText(/pending action/i)
    expect(screen.getByRole('link', { name: 'Settings' }).querySelector('.badge')).toBeNull()
  })

  it('tells an administrator on the Settings tab that somebody waits', async () => {
    server.use(
      http.get(`${BASE}/auth/users/`, () =>
        HttpResponse.json([
          { id: 1, state: 'active' },
          { id: 2, state: 'waiting' },
          { id: 3, state: 'waiting' },
        ]),
      ),
    )
    renderWithProviders(<Layout />, { auth: { user: { id: 1, email: 'boss@example.com', is_staff: true } } })
    const settings = await screen.findByRole('link', { name: 'Settings, 2 people are waiting' })
    expect(settings.querySelector('.badge')).not.toBeNull()
  })

  // ── AlertBanner placement (T053) ───────────────────────────────────────────

  it('renders the pending-actions notice when push is not active', async () => {
    setNotification('default')
    await stubSubscription(null)
    renderWithProviders(<Layout />)
    expect(await screen.findByText(/pending action/i)).toBeInTheDocument()
  })

  it('the pending-actions notice takes the user to Settings', async () => {
    setNotification('default')
    await stubSubscription(null)
    const { user } = renderWithProviders(<Layout />, { initialEntries: ['/'] })

    await user.click(await screen.findByRole('button', { name: /pending action/i }))

    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page')
  })

  it('does not render the notice when push is fully active', async () => {
    setNotification('granted')
    await stubSubscription({
      endpoint: 'https://push.example.com/sub/abc',
      unsubscribe: vi.fn(),
    })
    const reg = await navigator.serviceWorker.ready
    renderWithProviders(<Layout />)
    await waitFor(() => expect(reg.pushManager.getSubscription).toHaveBeenCalled())
    await act(async () => {})
    expect(screen.queryByText(/pending action/i)).not.toBeInTheDocument()
  })

  it('shows a pending-routines dot on the Routines nav entry when any routine is due', async () => {
    setNotification('granted')
    await stubSubscription({ endpoint: 'https://push.example.com/sub/abc', unsubscribe: vi.fn() })
    server.use(
      http.get(`${BASE}/routines/`, () =>
        HttpResponse.json([
          { id: 1, name: 'Water plants', interval_hours: 24, is_due: true },
          {
            id: 2,
            name: 'Call dad',
            interval_hours: 168,
            is_due: false,
            next_due_at: new Date(Date.now() + 48 * 3600000).toISOString(),
          },
        ]),
      ),
    )
    const { container } = renderWithProviders(<Layout />)
    await waitFor(() => {
      const routinesLink = screen.getByText('Routines').closest('a')
      expect(routinesLink.querySelector('.badge')).toBeInTheDocument()
    })
    expect(container.querySelectorAll('.badge')).toHaveLength(1)
  })

  // The icon a nav entry draws from the sprite (`<use href="#i-NAME">`).
  const navIcon = (name) => screen.getByRole('link', { name }).querySelector('use').getAttribute('href')
  // Layout re-renders when its routines query lands; assert after that.
  const routinesLoaded = (queryClient) =>
    waitFor(() => expect(queryClient.getQueryState(['routines'])?.status).toBe('success'))

  it.each([
    ['with', true],
    ['without', false],
  ])('Routines uses the list-checks icon %s pending routines', async (_, isDue) => {
    server.use(
      http.get(`${BASE}/routines/`, () =>
        HttpResponse.json([
          {
            id: 1,
            name: 'Water plants',
            interval_hours: 24,
            is_due: isDue,
            next_due_at: new Date(Date.now() + (isDue ? -2 : 48) * 3600000).toISOString(),
          },
        ]),
      ),
    )
    const { queryClient } = renderWithProviders(<Layout />)
    await routinesLoaded(queryClient)

    expect(Boolean(screen.getByRole('link', { name: 'Routines' }).querySelector('.badge'))).toBe(isDue)
    expect(navIcon('Routines')).toBe('#i-list-checks')
  })

  it('History uses the clock-with-arrow history icon', async () => {
    const { queryClient } = renderWithProviders(<Layout />)
    await routinesLoaded(queryClient)

    expect(navIcon('History')).toBe('#i-history')
  })

  it('the active tab keeps its name for assistive tech, and moves with navigation', async () => {
    const { user } = renderWithProviders(<Layout />, { initialEntries: ['/'] })
    const routines = screen.getByRole('link', { name: 'Routines' })
    expect(routines).toHaveAttribute('aria-current', 'page')
    expect(routines).toHaveTextContent('Routines')

    await user.click(screen.getByRole('link', { name: 'Inventory' }))

    expect(screen.getByRole('link', { name: 'Inventory' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Routines' })).not.toHaveAttribute('aria-current')
  })

  describe('the sliding pill', () => {
    let animate
    beforeEach(() => {
      animate = vi.spyOn(Element.prototype, 'animate')
    })
    afterEach(() => animate.mockRestore())

    it('does not slide on the first render', async () => {
      const { queryClient } = renderWithProviders(<Layout />, { initialEntries: ['/'] })
      await routinesLoaded(queryClient)
      expect(animate).not.toHaveBeenCalled()
    })

    it("slides the list's pill to the new tab", async () => {
      const { user } = renderWithProviders(<Layout />, { initialEntries: ['/'] })

      await user.click(screen.getByRole('link', { name: 'History' }))

      expect(animate).toHaveBeenCalledTimes(1)
      expect(animate.mock.contexts[0]).toBe(screen.getByRole('navigation', { name: 'Main' }).querySelector('ul'))
      expect(animate.mock.calls[0][1]).toEqual({ duration: 200, easing: 'ease', pseudoElement: '::before' })
    })

    it('measures the end with the running transitions at their end, then puts them back playing', async () => {
      const seen = []
      const transition = {
        currentTime: 0,
        effect: { getComputedTiming: () => ({ endTime: 200 }) },
        // WebKit leaves a seeked transition paused: it has to be resumed.
        play: vi.fn(function () {
          expect(this.currentTime).toBe(0)
        }),
      }
      const getAnimations = vi.spyOn(Element.prototype, 'getAnimations').mockReturnValue([transition])
      const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function () {
        seen.push(transition.currentTime)
        return { left: 0, width: 0 }
      })
      try {
        const { user } = renderWithProviders(<Layout />, { initialEntries: ['/'] })

        await user.click(screen.getByRole('link', { name: 'Inventory' }))

        expect(getAnimations).toHaveBeenCalledWith({ subtree: true })
        // start: list + tab at 0; end: list + tab at 200
        expect(seen.slice(-4)).toEqual([0, 0, 200, 200])
        expect(transition.currentTime).toBe(0)
        expect(transition.play).toHaveBeenCalledTimes(1)
      } finally {
        getAnimations.mockRestore()
        rect.mockRestore()
      }
    })

    it('does not slide when reduced motion is preferred', async () => {
      // Swapped, not spied: restoring a spy would wipe setup.js's matchMedia mock.
      const original = window.matchMedia
      window.matchMedia = (query) => ({
        matches: query.includes('reduce'),
        media: query,
        addEventListener() {},
        removeEventListener() {},
        addListener() {},
        removeListener() {},
      })
      try {
        const { user } = renderWithProviders(<Layout />, { initialEntries: ['/'] })

        await user.click(screen.getByRole('link', { name: 'Inventory' }))

        expect(screen.getByRole('link', { name: 'Inventory' })).toHaveAttribute('aria-current', 'page')
        expect(animate).not.toHaveBeenCalled()
      } finally {
        window.matchMedia = original
      }
    })
  })

  it.each([
    ['/routines/7', 'Routines'],
    ['/routines/7/edit', 'Routines'],
    ['/inventory/3', 'Inventory'],
  ])('%s keeps %s as the current tab', async (path, name) => {
    const { queryClient } = renderWithProviders(<Layout />, { initialEntries: [path] })
    await routinesLoaded(queryClient)
    expect(screen.getByRole('link', { name })).toHaveAttribute('aria-current', 'page')
  })

  it('every tab carries its own label as text, not only the active one (T151)', async () => {
    const { queryClient } = renderWithProviders(<Layout />, { initialEntries: ['/'] })
    await routinesLoaded(queryClient)
    for (const label of ['Routines', 'Inventory', 'History', 'Settings']) {
      expect(screen.getByRole('link', { name: label })).toHaveTextContent(label)
    }
  })

  it('places the banner before the main element in the DOM', async () => {
    setNotification('default')
    await stubSubscription(null)
    const { container } = renderWithProviders(<Layout />)
    const banner = await screen.findByText(/pending action/i)
    const main = container.querySelector('main')
    expect(main).not.toBeNull()
    expect(banner.compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

// ── Bottom-nav: lock /history and /settings while offline (T182) ────────────

describe('Layout — bottom nav offline lock', () => {
  afterEach(() => {
    reachableRef.current = true
  })

  // Use exact aria-labels so the locator doesn't collide with other
  // elements that mention the route name (e.g. the push-alert banner
  // links to "/settings" with a longer label). The bottom-nav items
  // expose the bare ``nav.*`` translation as their aria-label.
  it('renders /history and /settings as enabled NavLinks while reachable', () => {
    reachableRef.current = true
    renderWithProviders(<Layout />)
    const history = screen.getByRole('link', { name: 'History' })
    const settings = screen.getByRole('link', { name: 'Settings' })
    expect(history).not.toHaveAttribute('aria-disabled')
    expect(settings).not.toHaveAttribute('aria-disabled')
  })

  it('renders /history and /settings as aria-disabled buttons when offline', () => {
    reachableRef.current = false
    renderWithProviders(<Layout />)
    const history = screen.getByRole('button', { name: 'History' })
    const settings = screen.getByRole('button', { name: 'Settings' })
    expect(history).toHaveAttribute('aria-disabled', 'true')
    expect(settings).toHaveAttribute('aria-disabled', 'true')
    // Same role lookup must NOT find a link with that label.
    expect(screen.queryByRole('link', { name: 'History' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Settings' })).not.toBeInTheDocument()
  })

  it('keeps Routines and Inventory navigable when offline (lock is scoped)', () => {
    reachableRef.current = false
    renderWithProviders(<Layout />)
    expect(screen.getByRole('link', { name: 'Routines' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Inventory' })).toBeInTheDocument()
  })

  it('clicking a locked nav item does not navigate and surfaces the offline toast', async () => {
    reachableRef.current = false
    renderWithProviders(<Layout />)
    const history = screen.getByRole('button', { name: 'History' })
    fireEvent.click(history)
    await waitFor(() => expect(screen.getByText(/not available offline/i)).toBeInTheDocument())
  })

  it('still slides the pill between the tabs that stay navigable', async () => {
    reachableRef.current = false
    const animate = vi.spyOn(Element.prototype, 'animate')
    const { user } = renderWithProviders(<Layout />, { initialEntries: ['/'] })

    await user.click(screen.getByRole('link', { name: 'Inventory' }))

    expect(screen.getByRole('link', { name: 'Inventory' })).toHaveAttribute('aria-current', 'page')
    expect(animate).toHaveBeenCalledTimes(1)
    animate.mockRestore()
  })
})

describe('Layout scroll on navigation', () => {
  const setScrollY = (y) => Object.defineProperty(window, 'scrollY', { value: y, configurable: true, writable: true })
  let scrollTo

  beforeEach(() => {
    setScrollY(0)
    scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  })

  afterEach(() => {
    scrollTo.mockRestore()
    setScrollY(0)
  })

  it('opens a new page at its top', async () => {
    const { user } = renderWithProviders(<Layout />, { initialEntries: ['/'] })
    setScrollY(500)
    await user.click(screen.getByRole('link', { name: 'History' }))
    expect(scrollTo).toHaveBeenCalledWith(0, 0)
  })

  it('leaves the inventory to restore its own offset', async () => {
    const { user } = renderWithProviders(<Layout />, { initialEntries: ['/'] })
    setScrollY(500)
    await user.click(screen.getByRole('link', { name: 'Inventory' }))
    expect(screen.getByRole('link', { name: 'Inventory' })).toHaveAttribute('aria-current', 'page')
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it('does not scroll a page that is already at its top', () => {
    renderWithProviders(<Layout />, { initialEntries: ['/history'] })
    expect(scrollTo).not.toHaveBeenCalled()
  })
})

// #241: the routine marked done offline was the only due one: the dot goes, without the server.
describe('Layout: the pending-routines dot after an offline log', () => {
  afterEach(async () => {
    await clearQueue()
  })

  it('goes away when the last due routine is done offline', async () => {
    server.use(
      http.get(`${BASE}/routines/`, () =>
        HttpResponse.json([{ id: 5, name: 'Pills', interval_hours: 24, is_due: true, next_due_at: null }]),
      ),
      http.post(`${BASE}/routines/5/log/`, () => HttpResponse.error()),
    )
    function Harness() {
      const log = useLogRoutine()
      return (
        <>
          <Layout />
          {log.isSuccess && <p>Queued</p>}
          <button type="button" onClick={() => log.mutate({ routineId: 5, routineName: 'Pills' })}>
            Done offline
          </button>
        </>
      )
    }
    renderWithProviders(<Harness />)
    const dot = () => screen.getByRole('link', { name: 'Routines' }).querySelector('.badge')
    await waitFor(() => expect(dot()).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: 'Done offline' }))

    await waitFor(() => expect(dot()).toBeNull())
    await screen.findByText('Queued')
    // The pending-changes badge picks the queued entry up.
    await screen.findByTestId('pending-badge')
  })
})
