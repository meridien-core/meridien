import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { NAV_ITEMS } from '../App'
import { CATEGORIES as SETTINGS_CATEGORIES } from '../pages/SettingsPage'
import {
  applyLanguage,
  formatError,
  formatUnknownError,
  getLanguage,
  initLanguage,
  setLanguage,
  t,
  tp,
  translate,
  translatePlural,
  useLanguage,
} from './i18n'
import { formatDateTime, formatMoney } from './utils'

function LanguageProbe() {
  const { language, setLanguage: change } = useLanguage()
  return (
    <div>
      <span data-testid="language">{language}</span>
      <span data-testid="label">{t('Products')}</span>
      <button type="button" onClick={() => change('ar')}>
        switch-ar
      </button>
      <button type="button" onClick={() => change('en')}>
        switch-en
      </button>
    </div>
  )
}

afterEach(() => {
  setLanguage('en')
  window.localStorage.clear()
  document.documentElement.lang = 'en'
  document.documentElement.dir = 'ltr'
})

describe('localization', () => {
  it('defaults to English when no language is stored', () => {
    window.localStorage.removeItem('meridien-language')
    initLanguage()
    expect(getLanguage()).toBe('en')
    expect(document.documentElement.lang).toBe('en')
    expect(document.documentElement.dir).toBe('ltr')
  })

  it('persists the selected language and derives RTL from Arabic', () => {
    applyLanguage('ar')
    expect(window.localStorage.getItem('meridien-language')).toBe('ar')
    expect(document.documentElement.lang).toBe('ar')
    expect(document.documentElement.dir).toBe('rtl')

    // Simulate a fresh load reading the persisted preference.
    applyLanguage('en', false)
    initLanguage()
    expect(getLanguage()).toBe('ar')
    expect(document.documentElement.dir).toBe('rtl')
  })

  it('ignores the legacy direction key and derives direction from language', () => {
    window.localStorage.setItem('meridien-direction', 'rtl')
    window.localStorage.removeItem('meridien-language')
    initLanguage()
    expect(getLanguage()).toBe('en')
    expect(document.documentElement.dir).toBe('ltr')
  })

  it('translates static keys, interpolates params and falls back to English', () => {
    expect(t('Products')).toBe('Products')
    expect(translate('ar', 'Products')).toBe('المنتجات')
    expect(translate('ar', 'Missing key')).toBe('Missing key')
    expect(translate('ar', 'Order #{id}', { id: 'ABC123' })).toContain('ABC123')
    expect(translatePlural('ar', 1, '{count} item', '{count} items')).toContain('1')
    expect(tp(2, '{count} item', '{count} items')).toBe('2 items')
    setLanguage('ar')
    expect(t('Products')).toBe('المنتجات')
    expect(t('Free')).toBe('مجاني')
    expect(translate('ar', 'Ship order')).toBe('تجهيز للشحن')
    expect(translate('ar', 'Mark completed')).toBe('انهاء الطلب')
  })

  it('has Arabic translations for every navigation and settings entry', () => {
    const keys = [
      ...NAV_ITEMS.flatMap((item) => [item.label, item.description]),
      ...SETTINGS_CATEGORIES.flatMap((category) => [category.label, category.description]),
    ]
    for (const key of keys) {
      expect(translate('ar', key), key).not.toBe(key)
    }
  })

  it('updates rendered UI and document direction when language changes', async () => {
    const user = userEvent.setup()
    setLanguage('en')
    render(<LanguageProbe />)
    expect(screen.getByTestId('label')).toHaveTextContent('Products')
    expect(document.documentElement.dir).toBe('ltr')

    await user.click(screen.getByRole('button', { name: 'switch-ar' }))
    expect(screen.getByTestId('language')).toHaveTextContent('ar')
    expect(screen.getByTestId('label')).toHaveTextContent('المنتجات')
    expect(document.documentElement.lang).toBe('ar')
    expect(document.documentElement.dir).toBe('rtl')

    await user.click(screen.getByRole('button', { name: 'switch-en' }))
    expect(screen.getByTestId('label')).toHaveTextContent('Products')
    expect(document.documentElement.dir).toBe('ltr')
  })

  it('formats money and dates with Latin digits in Arabic', () => {
    setLanguage('ar')
    const money = formatMoney(123456, 'USD')
    expect(money).not.toMatch(/[٠-٩]/)
    expect(money).toContain('1,234.56')

    const date = formatDateTime('2026-01-02T15:04:00Z')
    expect(date).not.toMatch(/[٠-٩]/)
    expect(date).toMatch(/2026/)
  })

  it('decodes backend wire errors and translates code plus detail in Arabic', () => {
    const wire = `__MERIDIEN_ERROR__${JSON.stringify({
      code: 'INSUFFICIENT_STOCK',
      message: 'insufficient stock: requested 5 of "SKU-1" but only 2 in stock',
    })}`
    const en = formatError(new Error(wire), 'en')
    expect(en).toContain('requested 5 of "SKU-1" but only 2 in stock')

    setLanguage('ar')
    const arText = formatUnknownError(new Error(wire))
    expect(arText).toContain('المخزون غير كافٍ')
    expect(arText).toContain('SKU-1')
    expect(arText).not.toContain('requested')
    expect(arText).not.toMatch(/[٠-٩]/)
    expect(formatError(wire, 'ar')).toBe(arText)
  })

  it('translates dynamic backend validation details', () => {
    const option = formatError('__MERIDIEN_ERROR__{"code":"INVALID_PRODUCT","message":"invalid product: option 2 needs a name"}', 'ar')
    expect(option).toContain('منتج غير صالح')
    expect(option).toContain('الخيار 2 يحتاج إلى اسم')

    const field = formatError('__MERIDIEN_ERROR__{"code":"INVALID_ADDRESS","message":"invalid address: City is required"}', 'ar')
    expect(field).toContain('عنوان غير صالح')
    expect(field).toContain('City')
  })

  it('translates plain frontend error messages in Arabic', () => {
    setLanguage('ar')
    expect(formatUnknownError(new Error('Product name is required.'))).toBe('اسم المنتج مطلوب.')
    expect(formatError('Something went wrong', 'ar')).toBe('حدث خطأ ما')
  })
})
