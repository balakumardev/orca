import { useMemo, useState } from 'react'
import {
  EMPTY_PICK_HISTORY,
  MAX_PICK_ENTRIES,
  buildPaletteHabit,
  recordPick,
  type PaletteHabit,
  type PickEntry,
  type PickHistory
} from '@/lib/workspace/search/palette/palette-habit-credit'

export const PICK_HISTORY_STORAGE_KEY = 'orca-custom.cmdj.pickHistory.v1'
const PICK_HISTORY_VERSION = 1
const MAX_STORED_CHARS = 200_000
const MAX_KEY_CHARS = 512
const KEY_PREFIXES = ['w:', 'p:', 'a:']

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseEntry(value: unknown): PickEntry | null {
  if (!isPlainRecord(value)) {
    return null
  }
  const { score, at } = value
  if (
    typeof score !== 'number' ||
    typeof at !== 'number' ||
    !Number.isFinite(score) ||
    !Number.isFinite(at) ||
    score <= 0 ||
    score > 1_000_000 ||
    at <= 0
  ) {
    return null
  }
  return { score, at }
}

/** Anything unreadable, oversized or from another version reads as no history: a bad payload never throws. */
export function parsePickHistory(raw: string | null | undefined): PickHistory {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_STORED_CHARS) {
    return EMPTY_PICK_HISTORY
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return EMPTY_PICK_HISTORY
  }
  if (
    !isPlainRecord(parsed) ||
    parsed.v !== PICK_HISTORY_VERSION ||
    !isPlainRecord(parsed.entries)
  ) {
    return EMPTY_PICK_HISTORY
  }
  const history: Record<string, PickEntry> = {}
  let count = 0
  for (const key of Object.keys(parsed.entries)) {
    const entry = parseEntry(parsed.entries[key])
    if (
      entry &&
      key.length <= MAX_KEY_CHARS &&
      KEY_PREFIXES.some((prefix) => key.startsWith(prefix))
    ) {
      history[key] = entry
      count += 1
      if (count >= MAX_PICK_ENTRIES) {
        break
      }
    }
  }
  return count === 0 ? EMPTY_PICK_HISTORY : history
}

export function serializePickHistory(history: PickHistory): string {
  return JSON.stringify({ v: PICK_HISTORY_VERSION, entries: history })
}

// Used only once storage has failed: the history then lasts for this window.
let memoryHistory: PickHistory = EMPTY_PICK_HISTORY
let storageFailed = false
const listeners = new Set<() => void>()

/** Reads storage on every call, so a second window's picks are seen at the next open and never overwritten. */
export function getPickHistory(): PickHistory {
  if (!storageFailed) {
    try {
      return parsePickHistory(window.localStorage.getItem(PICK_HISTORY_STORAGE_KEY))
    } catch {
      storageFailed = true
    }
  }
  return memoryHistory
}

export function subscribeToPickHistory(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function recordPalettePick(key: string, nowMs: number = Date.now()): void {
  const next = recordPick(getPickHistory(), key, nowMs)
  memoryHistory = next
  if (!storageFailed) {
    try {
      window.localStorage.setItem(PICK_HISTORY_STORAGE_KEY, serializePickHistory(next))
    } catch {
      storageFailed = true
    }
  }
  listeners.forEach((listener) => listener())
}

/** Test seam: forget the in-memory fallback and any storage failure. */
export function resetPickHistoryMemory(): void {
  memoryHistory = EMPTY_PICK_HISTORY
  storageFailed = false
}

type PickSnapshot = { history: PickHistory; capturedAtMs: number }

function capturePickSnapshot(): PickSnapshot {
  return { history: getPickHistory(), capturedAtMs: Date.now() }
}

/**
 * The history as it was when the palette opened, with the clock of that moment. It does not move
 * while the palette is open or closing, so a pick never reorders a list that is still on screen;
 * the next open reads it again.
 */
export function usePalettePickHistory(open: boolean): PickSnapshot {
  const [snapshot, setSnapshot] = useState(capturePickSnapshot)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setSnapshot(capturePickSnapshot())
    }
  }
  return snapshot
}

/** One stable `PaletteHabit` per palette open, for the ranking code. */
export function usePaletteHabit(open: boolean): PaletteHabit {
  const { history, capturedAtMs } = usePalettePickHistory(open)
  return useMemo(() => buildPaletteHabit(history, capturedAtMs), [history, capturedAtMs])
}
