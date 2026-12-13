import { describe, expect, it } from 'vitest'
import {
  EMPTY_PICK_HISTORY,
  MAX_PICK_ENTRIES,
  PICK_HALF_LIFE_MS,
  creditedActivity,
  habitCreditMs,
  habitTierOf,
  pickTier,
  recordPick
} from './palette-habit-credit'

const HOUR_MS = 60 * 60 * 1000
const NOW = 1_800_000_000_000

describe('pick history math', () => {
  it('adds one per pick and halves the weight every two weeks', () => {
    const once = recordPick(EMPTY_PICK_HISTORY, 'w:a', NOW)
    expect(once['w:a']).toEqual({ score: 1, at: NOW })

    const twoWeeksLater = NOW + PICK_HALF_LIFE_MS
    const again = recordPick(once, 'w:a', twoWeeksLater)
    expect(again['w:a'].score).toBeCloseTo(1.5, 10)
    expect(again['w:a'].at).toBe(twoWeeksLater)
  })

  it('returns a new history and leaves the old one untouched', () => {
    const before = recordPick(EMPTY_PICK_HISTORY, 'w:a', NOW)
    const after = recordPick(before, 'w:b', NOW + 1)
    expect(Object.keys(before)).toEqual(['w:a'])
    expect(Object.keys(after).sort()).toEqual(['w:a', 'w:b'])
    expect(EMPTY_PICK_HISTORY).toEqual({})
  })

  it('maps a decayed score to a tier and a tier to a credit', () => {
    expect([1.99, 2, 4.99, 5, 11.99, 12, 40].map(pickTier)).toEqual([0, 1, 1, 2, 2, 3, 3])

    let history = EMPTY_PICK_HISTORY
    const credits: number[] = []
    for (let pick = 1; pick <= 12; pick += 1) {
      history = recordPick(history, 'w:a', NOW)
      credits.push(habitCreditMs(history, 'w:a', NOW))
    }
    expect(credits[0]).toBe(0)
    expect(credits[1]).toBe(2 * HOUR_MS)
    expect(credits[4]).toBe(8 * HOUR_MS)
    expect(credits[11]).toBe(24 * HOUR_MS)
    expect(habitCreditMs(history, 'w:never-picked', NOW)).toBe(0)
  })

  it('lets a habit fade: twelve picks drop a tier after two weeks and two after a month', () => {
    let history = EMPTY_PICK_HISTORY
    for (let pick = 0; pick < 12; pick += 1) {
      history = recordPick(history, 'w:a', NOW)
    }
    expect(habitTierOf(history, 'w:a', NOW)).toBe(3)
    expect(habitTierOf(history, 'w:a', NOW + PICK_HALF_LIFE_MS)).toBe(2)
    expect(habitTierOf(history, 'w:a', NOW + 2 * PICK_HALF_LIFE_MS)).toBe(1)
  })

  it('keeps at most 400 entries, drops the weakest and never the entry just picked', () => {
    let history = EMPTY_PICK_HISTORY
    for (let index = 0; index < MAX_PICK_ENTRIES; index += 1) {
      history = recordPick(history, `w:k${index}`, NOW + index)
    }
    expect(Object.keys(history)).toHaveLength(MAX_PICK_ENTRIES)

    const next = recordPick(history, 'w:newest', NOW + MAX_PICK_ENTRIES)
    expect(Object.keys(next)).toHaveLength(MAX_PICK_ENTRIES)
    expect(next['w:newest']).toBeDefined()
    expect(next['w:k0']).toBeUndefined()
    expect(next['w:k1']).toBeDefined()
  })
})

describe('creditedActivity', () => {
  it('returns the base untouched without credit or without a usable base', () => {
    expect(creditedActivity(NOW - 5 * HOUR_MS, 0, NOW)).toBe(NOW - 5 * HOUR_MS)
    expect(creditedActivity(0, 24 * HOUR_MS, NOW)).toBe(0)
    expect(creditedActivity(null, 24 * HOUR_MS, NOW)).toBeNull()
    expect(creditedActivity(undefined, 24 * HOUR_MS, NOW)).toBeUndefined()
  })

  it('moves the time forward by the credit and stops at the halfway point to the clock', () => {
    expect(creditedActivity(NOW - 10 * HOUR_MS, 2 * HOUR_MS, NOW)).toBe(NOW - 8 * HOUR_MS)
    expect(creditedActivity(NOW - 3 * HOUR_MS, 24 * HOUR_MS, NOW)).toBe(NOW - 1.5 * HOUR_MS)
  })

  it('cannot jump over a workspace used after the halfway point, and keeps the order of credited ones', () => {
    const habitual = creditedActivity(NOW - 90 * 60_000, 2 * HOUR_MS, NOW)
    expect(habitual).toBe(NOW - 45 * 60_000)
    expect(habitual).toBeLessThan(NOW - 10 * 60_000)
    const older = creditedActivity(NOW - 100 * 60_000, 24 * HOUR_MS, NOW)
    const newer = creditedActivity(NOW - 90 * 60_000, 24 * HOUR_MS, NOW)
    expect(newer).toBeGreaterThan(older)
  })

  it('never moves a time backwards, even one ahead of the clock', () => {
    expect(creditedActivity(NOW + 5 * HOUR_MS, 24 * HOUR_MS, NOW)).toBe(NOW + 5 * HOUR_MS)
  })
})
