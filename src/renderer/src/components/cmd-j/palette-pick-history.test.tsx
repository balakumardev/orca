// @vitest-environment happy-dom

import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EMPTY_PICK_HISTORY } from '@/lib/workspace/search/palette/palette-habit-credit'
import {
  PICK_HISTORY_STORAGE_KEY,
  getPickHistory,
  parsePickHistory,
  recordPalettePick,
  resetPickHistoryMemory,
  serializePickHistory,
  usePaletteHabit
} from './palette-pick-history'

const NOW = 1_800_000_000_000

describe('pick history storage', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetPickHistoryMemory()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('round-trips through localStorage', () => {
    recordPalettePick('w:a', NOW)
    recordPalettePick('w:a', NOW)
    recordPalettePick('p:group-1', NOW + 5)

    expect(getPickHistory()).toEqual({
      'w:a': { score: 2, at: NOW },
      'p:group-1': { score: 1, at: NOW + 5 }
    })
    expect(parsePickHistory(window.localStorage.getItem(PICK_HISTORY_STORAGE_KEY))).toEqual(
      getPickHistory()
    )
  })

  it('reads a payload that is corrupt, oversized, from another version or the wrong shape as empty', () => {
    const entry = { score: 1, at: NOW }
    const bad: (string | null)[] = [
      null,
      '',
      '{not json',
      '[]',
      '"text"',
      JSON.stringify({ v: 2, entries: { 'w:a': entry } }),
      JSON.stringify({ v: 1 }),
      JSON.stringify({ v: 1, entries: [] }),
      JSON.stringify({ v: 1, entries: { 'x:unknown-prefix': entry } }),
      JSON.stringify({ v: 1, entries: { 'w:a': { score: 'many', at: NOW } } }),
      JSON.stringify({ v: 1, entries: { 'w:a': { score: -1, at: NOW } } }),
      JSON.stringify({ v: 1, entries: { 'w:a': { score: 1, at: 0 } } }),
      JSON.stringify({ v: 1, entries: { 'w:a': 7 } }),
      `{"v":1,"entries":{"w:a":{"score":1,"at":${NOW}},"pad":"${'x'.repeat(200_001)}"}}`
    ]
    for (const raw of bad) {
      expect(parsePickHistory(raw)).toBe(EMPTY_PICK_HISTORY)
    }
  })

  it('keeps the good entries of a partly bad payload', () => {
    const raw = JSON.stringify({
      v: 1,
      entries: { 'w:ok': { score: 3, at: NOW }, 'w:bad': { score: null, at: NOW }, 'q:x': 1 }
    })
    expect(parsePickHistory(raw)).toEqual({ 'w:ok': { score: 3, at: NOW } })
    expect(parsePickHistory(serializePickHistory({ 'a:action:x': { score: 1, at: NOW } }))).toEqual(
      {
        'a:action:x': { score: 1, at: NOW }
      }
    )
  })

  it('keeps counting for this window when storage throws', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      }
    })
    expect(() => recordPalettePick('w:a', NOW)).not.toThrow()
    expect(getPickHistory()).toEqual({ 'w:a': { score: 1, at: NOW } })
  })
})

describe('usePaletteHabit', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetPickHistoryMemory()
  })

  it('does not change while the palette is open and picks up new picks on the next open', () => {
    const { result, rerender } = renderHook(({ open }) => usePaletteHabit(open), {
      initialProps: { open: true }
    })
    const group = { id: 'project-group:g1' }
    expect(result.current.projectTier(group)).toBe(0)

    act(() => {
      for (let pick = 0; pick < 7; pick += 1) {
        recordPalettePick('p:project-group:g1')
      }
    })
    rerender({ open: true })
    expect(result.current.projectTier(group)).toBe(0)

    rerender({ open: false })
    expect(result.current.projectTier(group)).toBe(0)

    rerender({ open: true })
    expect(result.current.projectTier(group)).toBe(2)
  })
})
