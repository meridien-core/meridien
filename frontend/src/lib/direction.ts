import { useSyncExternalStore } from 'react'

export type Direction = 'ltr' | 'rtl'

const STORAGE_KEY = 'meridien-direction'
const listeners = new Set<() => void>()

function readStored(): Direction {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    if (stored === 'rtl' || stored === 'ltr') return stored
  } catch {
    // localStorage can be unavailable in privacy-restricted contexts
  }
  return 'ltr'
}

let current: Direction = readStored()

export function applyDirection(dir: Direction, persist = true) {
  current = dir
  document.documentElement.dir = dir
  if (persist) {
    try {
      window.localStorage.setItem(STORAGE_KEY, dir)
    } catch {
      // ignore persistence failures
    }
  }
  listeners.forEach((listener) => listener())
}

export function initDirection() {
  applyDirection(readStored(), false)
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useDirection() {
  const direction = useSyncExternalStore(subscribe, () => current, () => 'ltr' as Direction)
  return {
    direction,
    setDirection: (dir: Direction) => applyDirection(dir),
  }
}
