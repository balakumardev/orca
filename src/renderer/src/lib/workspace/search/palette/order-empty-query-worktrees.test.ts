import { describe, expect, it } from 'vitest'
import { makeWorktree } from '@/components/worktree-jump/worktree-jump-palette-test-fixtures'
import { orderEmptyQueryWorktrees } from './order-empty-query-worktrees'
import { buildPaletteHabit, recordPick, worktreePickKey } from './palette-habit-credit'

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
const NOW = 1_800_000_000_000

const worktrees = ['w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'unvisited'].map((id) =>
  makeWorktree(id, id)
)
const visits = {
  w1: NOW - 10 * 60 * 1000,
  w2: NOW - 2 * HOUR_MS,
  w3: NOW - 5 * HOUR_MS,
  w4: NOW - 6 * HOUR_MS,
  w5: NOW - DAY_MS,
  w6: NOW - 40 * DAY_MS
}

function order(habit?: ReturnType<typeof buildPaletteHabit>): string[] {
  return orderEmptyQueryWorktrees({
    visibleWorktrees: worktrees,
    activeWorktreeId: null,
    lastVisitedAtByWorktreeId: visits,
    habit
  }).switchableWorktreesForRows.map((worktree) => worktree.id)
}

function habitFor(picks: Record<string, number>): ReturnType<typeof buildPaletteHabit> {
  let history = {}
  for (const [id, count] of Object.entries(picks)) {
    for (let pick = 0; pick < count; pick += 1) {
      history = recordPick(history, worktreePickKey(makeWorktree(id, id)), NOW)
    }
  }
  return buildPaletteHabit(history, NOW)
}

describe('orderEmptyQueryWorktrees with pick history', () => {
  it('keeps the plain visit order when nothing was picked, even for ancient visits', () => {
    const expected = ['w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'unvisited']
    expect(order()).toEqual(expected)
    expect(order(habitFor({}))).toEqual(expected)
    // One pick is not a habit yet.
    expect(order(habitFor({ w6: 1, w4: 1 }))).toEqual(expected)
  })

  it('lifts a habitual workspace toward now, but never past the halfway point of its own visit', () => {
    const plain = ['w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'unvisited']
    // w4 (6 h ago) is credited up to 3 h ago: above w3 (5 h), still below w2 (2 h) and the latest visit.
    expect(order(habitFor({ w4: 12 }))).toEqual(['w1', 'w2', 'w4', 'w3', 'w5', 'w6', 'unvisited'])
    // Credited rows keep their real order: w3 lands at 2.5 h and w4 at 3 h.
    expect(order(habitFor({ w4: 12, w3: 12 }))).toEqual(plain)
    // A day-old habit only reaches 12 h ago, so it cannot climb past newer visits.
    expect(order(habitFor({ w5: 12 }))).toEqual(plain)
    // A habit on the latest visit changes nothing, and an ancient one stays ancient.
    expect(order(habitFor({ w1: 12, w6: 12 }))).toEqual(plain)
  })
})
