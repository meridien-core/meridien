import { useSyncExternalStore } from 'react'

export type Theme = 'light' | 'dark'

const STORAGE_KEY = 'meridien-theme'
const listeners = new Set<() => void>()

function prefersDark(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches
}

function readStored(): Theme {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    if (stored === 'light' || stored === 'dark') return stored
  } catch {
    // localStorage can be unavailable in privacy-restricted contexts
  }
  return prefersDark() ? 'dark' : 'light'
}

let current: Theme = readStored()

export function applyTheme(theme: Theme, persist = true) {
  current = theme
  document.documentElement.classList.toggle('dark', theme === 'dark')
  if (persist) {
    try {
      window.localStorage.setItem(STORAGE_KEY, theme)
    } catch {
      // ignore persistence failures
    }
  }
  listeners.forEach((listener) => listener())
}

export function initTheme() {
  applyTheme(readStored(), false)
}

export function getTheme(): Theme {
  return current
}

export function setTheme(theme: Theme) {
  applyTheme(theme)
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useTheme() {
  const theme = useSyncExternalStore(subscribe, () => current, () => 'light' as Theme)
  return {
    theme,
    setTheme,
    toggle: () => setTheme(theme === 'dark' ? 'light' : 'dark'),
  }
}
