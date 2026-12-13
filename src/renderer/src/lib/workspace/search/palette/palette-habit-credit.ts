import type { Worktree } from '../../../../../../shared/worktree/types'
import { getPaletteWorktreeIdentity } from '../palette-repo-resolution'

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

/** A pick's weight halves every two weeks, so a habit that stops fades on its own. */
export const PICK_HALF_LIFE_MS = 14 * DAY_MS
export const MAX_PICK_ENTRIES = 400

/** Lowest decayed score of each tier; the first tier is "no habit". */
const TIER_FLOORS = [0, 2, 5, 12] as const
/** How far a habit pushes a workspace's last-active time forward, per tier. */
const TIER_CREDIT_MS = [0, 2 * HOUR_MS, 8 * HOUR_MS, DAY_MS] as const

export type PickEntry = { score: number; at: number }
/** Immutable: `recordPick` returns a new object and never edits the old one. */
export type PickHistory = Readonly<Record<string, PickEntry>>
export const EMPTY_PICK_HISTORY: PickHistory = Object.freeze({})

/** What the palette hooks hand to the ranking code; built once per palette open. */
export type PaletteHabit = {
  /** The clock the decay was measured at (when the palette opened). */
  nowMs: number
  /** Milliseconds a workspace's last-active time is moved forward; 0 when there is no habit. */
  worktreeCreditMs: (
    worktree: Pick<Worktree, 'id' | 'hostId' | 'runtimeOwnerEnvironmentId'>
  ) => number
  /** 0 to 3: how often a project or group row was picked lately. */
  projectTier: (result: { id: string }) => number
  /** 0 to 3: how often a quick action or settings row was picked lately. */
  middleTier: (result: MiddleResultIdentity) => number
}

type MiddleResultIdentity = { kind: 'settings' | 'action'; id: string }

export const NO_PALETTE_HABIT: PaletteHabit = {
  nowMs: 0,
  worktreeCreditMs: () => 0,
  projectTier: () => 0,
  middleTier: () => 0
}

export function worktreePickKey(
  worktree: Pick<Worktree, 'id' | 'hostId' | 'runtimeOwnerEnvironmentId'>
): string {
  // Worktree ids repeat across hosts (STA-4343), so the key carries the host.
  return `w:${getPaletteWorktreeIdentity(worktree)}`
}

export function projectPickKey(resultId: string): string {
  return `p:${resultId}`
}

export function middleResultPickKey(result: MiddleResultIdentity): string {
  return `a:${result.kind}:${result.id}`
}

export function decayedPickScore(entry: PickEntry, nowMs: number): number {
  const elapsed = Math.max(0, nowMs - entry.at)
  return entry.score * 2 ** (-elapsed / PICK_HALF_LIFE_MS)
}

export function pickTier(score: number): number {
  let tier = 0
  for (let index = 1; index < TIER_FLOORS.length; index += 1) {
    if (score >= TIER_FLOORS[index]) {
      tier = index
    }
  }
  return tier
}

export function habitTierOf(history: PickHistory, key: string, nowMs: number): number {
  const entry = Object.hasOwn(history, key) ? history[key] : undefined
  return entry ? pickTier(decayedPickScore(entry, nowMs)) : 0
}

export function habitCreditMs(history: PickHistory, key: string, nowMs: number): number {
  return TIER_CREDIT_MS[habitTierOf(history, key, nowMs)]
}

/** Drops the weakest entries beyond the cap; the entry just picked always stays. */
function pruneToLimit(
  history: Record<string, PickEntry>,
  keepKey: string,
  nowMs: number
): PickHistory {
  const keys = Object.keys(history)
  if (keys.length <= MAX_PICK_ENTRIES) {
    return history
  }
  const strongestFirst = keys
    .filter((key) => key !== keepKey)
    .map((key) => ({ key, score: decayedPickScore(history[key], nowMs), at: history[key].at }))
    .sort((a, b) => b.score - a.score || b.at - a.at || (a.key < b.key ? -1 : 1))
  const kept: Record<string, PickEntry> = { [keepKey]: history[keepKey] }
  for (const { key } of strongestFirst.slice(0, MAX_PICK_ENTRIES - 1)) {
    kept[key] = history[key]
  }
  return kept
}

/** One more pick of `key`: the old weight is decayed to `nowMs` first, then 1 is added. */
export function recordPick(history: PickHistory, key: string, nowMs: number): PickHistory {
  const previous = Object.hasOwn(history, key) ? history[key] : undefined
  const score = (previous ? decayedPickScore(previous, nowMs) : 0) + 1
  return pruneToLimit({ ...history, [key]: { score, at: nowMs } }, key, nowMs)
}

export function buildPaletteHabit(history: PickHistory, nowMs: number): PaletteHabit {
  if (Object.keys(history).length === 0) {
    return { ...NO_PALETTE_HABIT, nowMs }
  }
  return {
    nowMs,
    worktreeCreditMs: (worktree) => habitCreditMs(history, worktreePickKey(worktree), nowMs),
    projectTier: (result) => habitTierOf(history, projectPickKey(result.id), nowMs),
    middleTier: (result) => habitTierOf(history, middleResultPickKey(result), nowMs)
  }
}

/**
 * Moves a last-active time toward the evaluation clock by a habit credit, but never past the halfway
 * point between that time and the clock, and never backwards. The halfway cap keeps recency primary:
 * a habit cannot jump over a workspace used after the midpoint, and it keeps the order of credited
 * rows (the cap is strictly increasing in the base time). No credit, or no usable base time, returns
 * the base untouched, so a palette with no pick history orders exactly as it did before.
 */
export function creditedActivity(base: number, creditMs: number, nowMs: number): number
export function creditedActivity(
  base: number | null | undefined,
  creditMs: number,
  nowMs: number
): number | null | undefined
export function creditedActivity(
  base: number | null | undefined,
  creditMs: number,
  nowMs: number
): number | null | undefined {
  if (typeof base !== 'number' || !Number.isFinite(base) || base <= 0 || !(creditMs > 0)) {
    return base
  }
  return Math.max(base, Math.min(base + creditMs, Math.floor((base + nowMs) / 2)))
}
