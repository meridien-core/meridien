import { useSyncExternalStore } from 'react'

export type FontChoice = 'default' | 'beiruti' | 'alexandria' | 'cairo' | 'tajawal'

export interface FontOption {
  value: FontChoice
  label: string
  previewStack: string
}

export const FONT_OPTIONS: FontOption[] = [
  {
    value: 'default',
    label: 'Default (Bricolage & Geist)',
    previewStack: '"Bricolage Grotesque", "Geist", "Noto Sans Arabic", sans-serif',
  },
  {
    value: 'beiruti',
    label: 'Beiruti',
    previewStack: '"Beiruti", "Noto Sans Arabic", sans-serif',
  },
  {
    value: 'alexandria',
    label: 'Alexandria',
    previewStack: '"Alexandria", "Noto Sans Arabic", sans-serif',
  },
  {
    value: 'cairo',
    label: 'Cairo',
    previewStack: '"Cairo", "Noto Sans Arabic", sans-serif',
  },
  {
    value: 'tajawal',
    label: 'Tajawal',
    previewStack: '"Tajawal", "Noto Sans Arabic", sans-serif',
  },
]

const STORAGE_KEY = 'meridien-font'
const VALID_FONTS = new Set<FontChoice>(FONT_OPTIONS.map((option) => option.value))
const listeners = new Set<() => void>()

function isFontChoice(value: string | null): value is FontChoice {
  return value !== null && VALID_FONTS.has(value as FontChoice)
}

function readStored(): FontChoice {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    if (isFontChoice(stored)) return stored
  } catch {
    // localStorage can be unavailable in privacy-restricted contexts
  }
  return 'default'
}

let current: FontChoice = readStored()

export function applyFont(font: FontChoice, persist = true) {
  current = font
  document.documentElement.dataset.font = font
  if (persist) {
    try {
      window.localStorage.setItem(STORAGE_KEY, font)
    } catch {
      // ignore persistence failures
    }
  }
  listeners.forEach((listener) => listener())
}

export function initFont() {
  applyFont(readStored(), false)
}

export function getFont(): FontChoice {
  return current
}

export function setFont(font: FontChoice) {
  applyFont(font)
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useFont() {
  const font = useSyncExternalStore(subscribe, () => current, () => 'default' as FontChoice)
  return { font, setFont }
}
