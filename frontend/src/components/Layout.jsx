import { useEffect, useLayoutEffect, useRef } from 'react'
import { Link, Outlet, matchPath, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import cx from '../utils/cx'
import { routineStatus } from '../utils/time'
import { useKeyboardOpen } from '../hooks/useKeyboardOpen'
import { useRoutines } from '../hooks/useRoutines'
import { useNow } from '../hooks/useNow'
import { useServerReachable } from '../hooks/useServerReachable'
import { useSignupRequests } from '../hooks/useSignupRequests'
import AutoUpdater from './AutoUpdater'
import Header from './Header'
import Icon from './Icon'
import NoticeSlot from './NoticeSlot'
import { useToast } from './useToast'
import buttons from '../styles/buttons.module.css'
import cards from '../styles/cards.module.css'
import s from './Layout.module.css'

// Routes that are locked while the backend is unreachable. The route
// guard in App.jsx handles the swap to <OfflineLockedPlaceholder>;
// here we mirror the policy in the BottomNav so the user sees the
// item disabled BEFORE clicking. Defence in depth — if either layer
// missed a route, the other catches it.
const LOCKED_OFFLINE_ROUTES = new Set(['/history', '/settings'])

// Same duration and easing as the tabs' own transitions (Layout.module.css).
const SLIDE = { duration: 200, easing: 'ease', pseudoElement: '::before' }

// A tab by its position: a locked tab is a <button> among the links, so
// `querySelectorAll('a')` would shift the index.
const tabAt = (list, index) => list.children[index]?.firstElementChild

function boxIn(list, element) {
  const outer = list.getBoundingClientRect()
  const inner = element.getBoundingClientRect()
  return { left: `${inner.left - outer.left}px`, width: `${inner.width}px`, right: 'auto' }
}

// Slides the pill from the previous tab to the current one. The tabs move
// while their labels fold and unfold, so the pill's end is measured with their
// transitions jumped to the end (then put back): both then run the same
// 200 ms ease and stay together. From the template's BottomNav.
// WebKit leaves a transition seeked this way paused at its start (the new
// tab's label stuck invisible on iOS), so each one is set playing again.
function useSlidingPill(listRef, current) {
  const previous = useRef(current)

  useLayoutEffect(() => {
    const from = previous.current
    previous.current = current
    const list = listRef.current
    if (!list || from === current || from < 0 || current < 0) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const start = boxIn(list, tabAt(list, from))
    const transitions = list.getAnimations({ subtree: true })
    transitions.forEach((a) => (a.currentTime = a.effect.getComputedTiming().endTime))
    const end = boxIn(list, tabAt(list, current))
    transitions.forEach((a) => {
      a.currentTime = 0
      a.play()
    })
    list.animate([start, end], SLIDE)
  }, [listRef, current])
}

export default function Layout() {
  const { t } = useTranslation()
  const { data: routines = [] } = useRoutines()
  const { data: signupRequests = [] } = useSignupRequests()
  const now = useNow()
  const hasPendingRoutines = routines.some((r) => routineStatus(r, now).is_due)
  const reachable = useServerReachable()
  const { showToast } = useToast()
  const { pathname } = useLocation()
  const keyboardOpen = useKeyboardOpen()
  const listRef = useRef(null)

  // On the root element, because `--nav-h` also places the toasts and the
  // page's scroll padding: with the bar hidden, none of them keeps its room.
  useEffect(() => {
    if (!keyboardOpen) return undefined
    document.documentElement.dataset.keyboard = 'open'
    return () => delete document.documentElement.dataset.keyboard
  }, [keyboardOpen])

  // A new page opens at its top. The browser keeps the window's offset across
  // client-side navigation, so a page opened from far down a list would land
  // part-way down, and keep sliding while its later sections load. The
  // inventory is left alone: it restores its own offset, and this effect, a
  // parent's, runs after the page's and would undo it.
  useLayoutEffect(() => {
    if (pathname === '/inventory' || window.scrollY === 0) return
    window.scrollTo(0, 0)
  }, [pathname])

  // Pending routines show as the brand dot on the icon, not as a different
  // icon (T105).
  // `match`: the routes that belong to each tab, so a routine's or a product's
  // own screens keep their section marked.
  const NAV = [
    { to: '/', icon: 'list-checks', label: t('nav.home'), match: ['/', '/routines/*'] },
    { to: '/inventory', icon: 'nav-inventory', label: t('nav.inventory'), match: ['/inventory/*'] },
    { to: '/history', icon: 'history', label: t('nav.history'), match: ['/history/*'] },
    {
      to: '/settings',
      icon: 'nav-settings',
      label: t('nav.settings'),
      match: ['/settings/*'],
      // For administrators: somebody waits for them (the dot; its count, in the name).
      waiting: signupRequests.length,
    },
  ]

  // The pill sits on the current tab. A locked tab cannot be the current one,
  // so the pill never sits under a disabled control.
  const activeTab = NAV.findIndex(
    ({ to, match }) => match.some((path) => matchPath(path, pathname)) && (reachable || !LOCKED_OFFLINE_ROUTES.has(to)),
  )
  useSlidingPill(listRef, activeTab)

  // The dot hangs off `iconWrap`: it belongs on the icon's corner, on the
  // icon-only tab and on the pill alike.
  const renderInner = ({ icon, label, to, waiting }) => (
    <>
      <span className={s.iconWrap}>
        <Icon name={icon} size="lg" className={s.iconLine} />
        <Icon name={`${icon}-fill`} size="lg" className={s.iconFill} />
        {((to === '/' && hasPendingRoutines) || waiting > 0) && (
          <span className={cx(cards.dot, cards.dotBrand, s.badge)} aria-hidden="true" />
        )}
      </span>
      {/* Always in the DOM (the tab's name); shown only on the current tab. */}
      <span className={s.navLabel}>{label}</span>
    </>
  )

  return (
    <div className={s.root}>
      <AutoUpdater />
      <Header />
      {/* One notice at a time: offline, unsaved changes, install, notifications (T155). */}
      <NoticeSlot />
      <main className={s.main}>
        <Outlet />
      </main>
      <nav className={s.nav} aria-label={t('nav.label')}>
        <ul className={s.list} ref={listRef}>
          {NAV.map((item, index) => {
            const { to, label, waiting } = item
            const isLocked = !reachable && LOCKED_OFFLINE_ROUTES.has(to)
            const isCurrent = index === activeTab
            const name = waiting > 0 ? `${label}, ${t('signupRequests.waiting', { count: waiting })}` : label
            return (
              <li key={to}>
                {isLocked ? (
                  <button
                    type="button"
                    aria-label={name}
                    aria-disabled="true"
                    title={t('offline.requiresConnection')}
                    className={cx(s.tab, buttons.disabledText)}
                    onClick={() => showToast({ type: 'error', message: t('offline.pageUnavailable') })}
                  >
                    {renderInner(item)}
                  </button>
                ) : (
                  <Link
                    to={to}
                    aria-label={name}
                    aria-current={isCurrent ? 'page' : undefined}
                    data-current={isCurrent || undefined}
                    className={s.tab}
                  >
                    {renderInner(item)}
                  </Link>
                )}
              </li>
            )
          })}
        </ul>
      </nav>
    </div>
  )
}
