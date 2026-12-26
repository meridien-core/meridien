import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { FontCard } from '../components/settings/FontCard'
import { applyFont, getFont, initFont, setFont, useFont } from './fonts'
import { setLanguage } from './i18n'

function FontProbe() {
  const { font, setFont: change } = useFont()
  return (
    <div>
      <span data-testid="font">{font}</span>
      <button type="button" onClick={() => change('cairo')}>
        choose-cairo
      </button>
    </div>
  )
}

afterEach(() => {
  applyFont('tajawal', false)
  setLanguage('en')
  window.localStorage.clear()
  delete document.documentElement.dataset.font
})

describe('font preference', () => {
  it('defaults to Tajawal when nothing is stored', () => {
    window.localStorage.removeItem('meridien-font')
    initFont()
    expect(getFont()).toBe('tajawal')
    expect(document.documentElement.dataset.font).toBe('tajawal')
  })

  it('migrates the legacy default font preference to Tajawal', () => {
    window.localStorage.setItem('meridien-font', 'default')
    initFont()
    expect(getFont()).toBe('tajawal')
    expect(document.documentElement.dataset.font).toBe('tajawal')
  })

  it('persists the selected font and rehydrates it on a fresh load', () => {
    setFont('alexandria')
    expect(window.localStorage.getItem('meridien-font')).toBe('alexandria')
    expect(document.documentElement.dataset.font).toBe('alexandria')

    applyFont('tajawal', false)
    initFont()
    expect(getFont()).toBe('alexandria')
    expect(document.documentElement.dataset.font).toBe('alexandria')
  })

  it('ignores invalid stored values and storage failures', () => {
    window.localStorage.setItem('meridien-font', 'comic-sans')
    initFont()
    expect(getFont()).toBe('tajawal')

    const original = window.localStorage.setItem
    window.localStorage.setItem = () => {
      throw new Error('quota exceeded')
    }
    try {
      expect(() => setFont('beiruti')).not.toThrow()
      expect(getFont()).toBe('beiruti')
    } finally {
      window.localStorage.setItem = original
    }
  })

  it('updates rendered consumers when the font changes', async () => {
    const user = userEvent.setup()
    render(<FontProbe />)
    expect(screen.getByTestId('font')).toHaveTextContent('tajawal')
    await user.click(screen.getByRole('button', { name: 'choose-cairo' }))
    expect(screen.getByTestId('font')).toHaveTextContent('cairo')
    expect(document.documentElement.dataset.font).toBe('cairo')
  })

  it('offers all font choices in Settings and applies them immediately', async () => {
    const user = userEvent.setup()
    render(<FontCard />)

    const group = screen.getByRole('group', { name: 'Font' })
    const tajawalButton = screen.getByRole('button', { name: 'Tajawal' })
    const beirutiButton = screen.getByRole('button', { name: 'Beiruti' })
    expect(group).toBeInTheDocument()
    expect(tajawalButton).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Alexandria' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cairo' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Default/ })).not.toBeInTheDocument()
    expect(screen.getByText('All fonts are bundled with the app and work offline.')).toBeInTheDocument()

    await user.click(beirutiButton)
    expect(beirutiButton).toHaveAttribute('aria-pressed', 'true')
    expect(tajawalButton).toHaveAttribute('aria-pressed', 'false')
    expect(window.localStorage.getItem('meridien-font')).toBe('beiruti')
    expect(document.documentElement.dataset.font).toBe('beiruti')

    await user.click(tajawalButton)
    expect(tajawalButton).toHaveAttribute('aria-pressed', 'true')
    expect(document.documentElement.dataset.font).toBe('tajawal')
    expect(window.localStorage.getItem('meridien-font')).toBe('tajawal')
  })

  it('localizes the font card in Arabic', () => {
    setLanguage('ar')
    render(<FontCard />)
    expect(screen.getByText('الخط')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tajawal' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByRole('button', { name: 'Cairo' })).toBeInTheDocument()
    expect(screen.getByText('جميع الخطوط مضمّنة مع التطبيق وتعمل دون اتصال.')).toBeInTheDocument()
    expect(document.documentElement.dir).toBe('rtl')
  })
})
