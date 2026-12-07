import i18next from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The app's i18n module, run again. i18next itself is not reloaded: the module
// re-initialises the instance the test setup started with a fixed `lng`, so
// that option is dropped first to let the detector choose, as in the app.
async function loadAppI18n() {
  delete i18next.options.lng
  vi.resetModules()
  return (await import('../index.js')).default
}

describe('<html lang>', () => {
  beforeEach(() => {
    document.documentElement.lang = 'en'
    localStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('takes the stored language as soon as i18n starts', async () => {
    localStorage.setItem('i18nextLng', 'gl')
    await loadAppI18n()
    expect(document.documentElement.lang).toBe('gl')
  })

  it("takes the supported base of the browser's language", async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['es-ES'])
    await loadAppI18n()
    expect(document.documentElement.lang).toBe('es')
  })

  it('follows every language change', async () => {
    const i18n = await loadAppI18n()
    await i18n.changeLanguage('es')
    expect(document.documentElement.lang).toBe('es')
    await i18n.changeLanguage('gl')
    expect(document.documentElement.lang).toBe('gl')
    await i18n.changeLanguage('fr')
    expect(document.documentElement.lang).toBe('en')
  })
})
