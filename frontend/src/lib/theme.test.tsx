import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { applyTheme, getTheme, initTheme, setTheme, useTheme } from './theme'

function ThemeProbe() {
  const { theme, setTheme: change } = useTheme()
  return (
    <div>
      <span data-testid="theme">{theme}</span>
      <button type="button" onClick={() => change('dark')}>
        choose-dark
      </button>
    </div>
  )
}

afterEach(() => {
  applyTheme('light', false)
  window.localStorage.clear()
  document.documentElement.classList.remove('dark')
})

describe('theme preference', () => {
  it('persists the chosen theme and rehydrates it', () => {
    setTheme('dark')
    expect(window.localStorage.getItem('meridien-theme')).toBe('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)

    applyTheme('light', false)
    initTheme()
    expect(getTheme()).toBe('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
  })

  it('updates rendered consumers when the theme changes', async () => {
    const user = userEvent.setup()
    render(<ThemeProbe />)
    expect(screen.getByTestId('theme')).toHaveTextContent('light')
    await user.click(screen.getByRole('button', { name: 'choose-dark' }))
    expect(screen.getByTestId('theme')).toHaveTextContent('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
  })
})
