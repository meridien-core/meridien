import { useLanguage, type Language } from './i18n'

export type Direction = 'ltr' | 'rtl'

export function directionForLanguage(language: Language): Direction {
  return language === 'ar' ? 'rtl' : 'ltr'
}

export function initDirection() {
  // Direction is derived from the language in initLanguage().
}

/** Direction is derived from the active language: Arabic is RTL, English is LTR. */
export function useDirection() {
  const { language, setLanguage } = useLanguage()
  const direction = directionForLanguage(language)
  return {
    direction,
    setDirection: (dir: Direction) => setLanguage(dir === 'rtl' ? 'ar' : 'en'),
  }
}
