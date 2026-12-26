import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { BrandWordmark, LogoMark } from './Brand'
import { setLanguage } from '../lib/i18n'

afterEach(() => {
  setLanguage('en')
})

describe('brand assets', () => {
  it('renders the supplied geometric logo mark using currentColor', () => {
    render(<LogoMark className="h-8 w-8" />)
    const mark = screen.getByTestId('brand-mark')
    expect(mark).toHaveAttribute('viewBox', '0 0 800 800')
    expect(mark).toHaveAttribute('fill', 'currentColor')
    expect(mark).toHaveAttribute('aria-hidden', 'true')
    expect(mark.querySelectorAll('polygon')).toHaveLength(3)
  })

  it('renders Meridien with a smaller Core wordmark', () => {
    render(<BrandWordmark className="text-[1rem]" />)
    expect(screen.getByText('Meridien')).toBeInTheDocument()
    const core = screen.getByText('Core')
    expect(core).toBeInTheDocument()
    expect(core.className).toContain('text-[0.72em]')
  })

  it('localizes the wordmark in Arabic', () => {
    setLanguage('ar')
    render(<BrandWordmark />)
    expect(screen.getByText('ميريديان')).toBeInTheDocument()
    expect(screen.getByText('كور')).toBeInTheDocument()
  })
})
