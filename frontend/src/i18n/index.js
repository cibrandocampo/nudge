import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import en from './en.json'
import es from './es.json'
import gl from './gl.json'

// <html lang> follows the active language (WCAG 3.1.1). Registered before
// init, which emits the first change synchronously with bundled resources,
// so it is set before the first render.
i18n.on('languageChanged', (lng) => {
  document.documentElement.lang = i18n.resolvedLanguage ?? lng
})

i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: { en: { translation: en }, es: { translation: es }, gl: { translation: gl } },
    fallbackLng: 'en',
    supportedLngs: ['en', 'es', 'gl'],
    detection: { order: ['localStorage', 'navigator'], caches: ['localStorage'] },
    interpolation: { escapeValue: false },
  })

export default i18n
