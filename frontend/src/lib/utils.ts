import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import { getLanguage, localeForLanguage } from './i18n'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** Formats integer minor units (cents) using the workspace currency. */
export function formatMoney(cents: number, currency: string): string {
  const code = (currency || 'EGP').toUpperCase()
  try {
    return new Intl.NumberFormat(localeForLanguage(getLanguage()), {
      style: 'currency',
      currency: code,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
      numberingSystem: 'latn',
    }).format(cents / 100)
  } catch {
    return `${code} ${(cents / 100).toFixed(2)}`
  }
}

/** Formats cents without a currency symbol, useful for chart axes. */
export function formatMoneyCompact(cents: number, currency: string): string {
  const code = (currency || 'EGP').toUpperCase()
  try {
    return new Intl.NumberFormat(localeForLanguage(getLanguage()), {
      style: 'currency',
      currency: code,
      notation: 'compact',
      maximumFractionDigits: 1,
      numberingSystem: 'latn',
    }).format(cents / 100)
  } catch {
    return `${(cents / 100).toFixed(0)}`
  }
}

/** Formats cents as compact axis numbers without a repeating currency symbol. */
export function formatChartNumberCompact(cents: number): string {
  try {
    return new Intl.NumberFormat(localeForLanguage(getLanguage()), {
      notation: 'compact',
      maximumFractionDigits: 1,
      numberingSystem: 'latn',
    }).format(cents / 100)
  } catch {
    return `${(cents / 100).toFixed(0)}`
  }
}

/** Parses a major-unit decimal string into integer cents without floats. */
export function parseMoneyToCents(input: string): number | null {
  const cleaned = input.trim().replace(/\s/g, '').replace(',', '.')
  if (!/^\d+(\.\d{0,2})?$/.test(cleaned)) return null
  const [whole, frac = ''] = cleaned.split('.')
  const wholeNumber = Number(whole)
  if (!Number.isSafeInteger(wholeNumber)) return null
  const cents = wholeNumber * 100 + Number((frac + '00').slice(0, 2))
  if (!Number.isSafeInteger(cents)) return null
  return cents
}

/** Renders integer cents as an editable major-unit string. */
export function centsToInput(cents: number): string {
  return (cents / 100).toFixed(2)
}

export function formatDateTime(iso: string): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString(localeForLanguage(getLanguage()), { dateStyle: 'medium', timeStyle: 'short', numberingSystem: 'latn' })
}

export function formatDate(iso: string): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString(localeForLanguage(getLanguage()), { dateStyle: 'medium', numberingSystem: 'latn' })
}

export function formatDayLabel(isoDate: string): string {
  const date = new Date(`${isoDate}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return isoDate
  return date.toLocaleDateString(localeForLanguage(getLanguage()), { month: 'short', day: 'numeric', timeZone: 'UTC', numberingSystem: 'latn' })
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export function shortId(id: string, length = 8): string {
  if (!id) return '—'
  return id.slice(0, length).toUpperCase()
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
}
