import { useSyncExternalStore } from 'react'

export type ActivityStoredFlag = {
  get: () => boolean
  set: (next: boolean) => void
  /** React hook: re-renders when `set` changes the value. */
  useValue: () => boolean
}

/** An Activity view preference kept in localStorage as '1' or '0'; defaults to `defaultValue` when unset or unreadable. */
export function createActivityStoredFlag(
  storageKey: string,
  defaultValue = false
): ActivityStoredFlag {
  const listeners = new Set<() => void>()
  let value: boolean | null = null

  const get = (): boolean => {
    if (value === null) {
      try {
        const stored = window.localStorage.getItem(storageKey)
        value = stored === null ? defaultValue : stored === '1'
      } catch {
        value = defaultValue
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

  return { get, set, useValue: () => useSyncExternalStore(subscribe, get, () => defaultValue) }
}
