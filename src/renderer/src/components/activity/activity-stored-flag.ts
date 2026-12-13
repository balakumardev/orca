import { useSyncExternalStore } from 'react'

export type ActivityStoredFlag = {
  get: () => boolean
  set: (next: boolean) => void
  /** React hook: re-renders when `set` changes the value. */
  useValue: () => boolean
}

/** An Activity view preference kept in localStorage as '1' or '0'; off until set, and off when storage is unreadable. */
export function createActivityStoredFlag(storageKey: string): ActivityStoredFlag {
  const listeners = new Set<() => void>()
  let value: boolean | null = null

  const get = (): boolean => {
    if (value === null) {
      try {
        value = window.localStorage.getItem(storageKey) === '1'
      } catch {
        value = false
      }
    }
    return value
  }

  const set = (next: boolean): void => {
    value = next
    try {
      window.localStorage.setItem(storageKey, next ? '1' : '0')
    } catch {
      // Storage can be unavailable; the choice then lasts for this window only.
    }
    listeners.forEach((listener) => listener())
  }

  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  return { get, set, useValue: () => useSyncExternalStore(subscribe, get, () => false) }
}
