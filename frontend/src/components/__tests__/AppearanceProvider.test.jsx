import i18n from 'i18next'
import { STORAGE_KEY } from '../../appearance'
import { AuthContext } from '../../contexts/AuthContext'
import { act, render, renderWithProviders, screen, waitFor } from '../../test/helpers'
import AppearanceProvider from '../AppearanceProvider'

const html = document.documentElement

const profile = (overrides) => ({
  id: 1,
  email: 'testuser@example.com',
  language: 'en',
  theme: 'system',
  text_size: 'normal',
  ...overrides,
})

afterEach(async () => {
  delete html.dataset.theme
  html.style.fontSize = ''
  localStorage.clear()
  await act(() => i18n.changeLanguage('en'))
})

describe('AppearanceProvider', () => {
  it('applies the profile theme, text size and language, and remembers the appearance', async () => {
    renderWithProviders(
      <AppearanceProvider>
        <p>content</p>
      </AppearanceProvider>,
      { auth: { user: profile({ theme: 'dark', text_size: 'large', language: 'es' }) } },
    )

    expect(screen.getByText('content')).toBeInTheDocument()
    await waitFor(() => expect(i18n.language).toBe('es'))
    expect(html.dataset.theme).toBe('dark')
    expect(html.style.fontSize).toBe('112.5%')
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY))).toEqual({ theme: 'dark', textSize: 'large' })
  })

  it('the profile wins over the copy this device stored', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ theme: 'dark', textSize: 'xlarge' }))
    html.dataset.theme = 'dark'

    renderWithProviders(<AppearanceProvider />, { auth: { user: profile({ theme: 'system' }) } })

    expect(html.hasAttribute('data-theme')).toBe(false)
    expect(html.style.fontSize).toBe('100%')
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY))).toEqual({ theme: 'system', textSize: 'normal' })
  })

  it('signed out, keeps what the device last applied', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ theme: 'dark', textSize: 'xlarge' }))
    html.dataset.theme = 'dark'
    html.style.fontSize = '125%'

    renderWithProviders(<AppearanceProvider />, { auth: { user: null } })

    expect(html.dataset.theme).toBe('dark')
    expect(html.style.fontSize).toBe('125%')
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY))).toEqual({ theme: 'dark', textSize: 'xlarge' })
    expect(i18n.language).toBe('en')
  })

  it('follows the profile when the user signs in and when it changes', () => {
    const tree = (user) => (
      <AuthContext.Provider value={{ user, userIsLive: true }}>
        <AppearanceProvider />
      </AuthContext.Provider>
    )
    const { rerender } = render(tree(null))
    expect(html.hasAttribute('data-theme')).toBe(false)

    rerender(tree(profile({ theme: 'light' })))
    expect(html.dataset.theme).toBe('light')

    rerender(tree(profile({ theme: 'dark', text_size: 'xlarge' })))
    expect(html.dataset.theme).toBe('dark')
    expect(html.style.fontSize).toBe('125%')
  })

  it('ignores the profile restored from the saved cache until it is loaded again (#212)', async () => {
    // «Dark» chosen and stored, then a reload before the cache saved the profile: the restored
    // copy still says «System» and Spanish.
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ theme: 'dark', textSize: 'normal' }))
    html.dataset.theme = 'dark'
    const tree = (user, userIsLive) => (
      <AuthContext.Provider value={{ user, userIsLive }}>
        <AppearanceProvider />
      </AuthContext.Provider>
    )
    const { rerender } = render(tree(profile({ theme: 'system', language: 'es' }), false))
    expect(html.dataset.theme).toBe('dark')
    expect(i18n.language).toBe('en')
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)).theme).toBe('dark')

    rerender(tree(profile({ theme: 'dark', language: 'en' }), true))
    expect(html.dataset.theme).toBe('dark')
    expect(i18n.language).toBe('en')
  })

  it('keeps a language chosen in Settings while the profile still has the old one', async () => {
    // Settings switches the language at once and saves it afterwards; the
    // profile only carries it when the PATCH answers. Since react-i18next 18
    // the `i18n` from `useTranslation` is a new object on every language
    // change, so an effect keyed on it put the old profile language back.
    const tree = (user) => (
      <AuthContext.Provider value={{ user, userIsLive: true }}>
        <AppearanceProvider />
      </AuthContext.Provider>
    )
    const { rerender } = render(tree(profile({ language: 'en' })))
    expect(i18n.language).toBe('en')

    await act(() => i18n.changeLanguage('es'))
    expect(i18n.language).toBe('es')

    rerender(tree(profile({ language: 'es' })))
    expect(i18n.language).toBe('es')
  })
})
