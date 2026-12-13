import { compareWorktreeDisplayName } from '../../../../../../shared/worktree/display-name-order'
import type { Worktree } from '../../../../../../shared/worktree/types'
import { getWorktreeVisitTimestamp } from '../../activation/worktree-visit-recency'
import { creditedActivity, type PaletteHabit } from './palette-habit-credit'

/**
 * Takes the empty-query list already in visit order. The most recently visited workspace stays first
 * (the one Cmd+J is most often opened to return to); the other visited ones are ordered by their visit
 * time moved forward by the pick-history credit. Unvisited rows keep their place after the visited ones.
 * With no credit on any row the very same array comes back.
 */
export function orderVisitedByHabit(
  sortedByVisit: Worktree[],
  lastVisitedAtByWorktreeId: Readonly<Record<string, number>>,
  habit: PaletteHabit
): Worktree[] {
  const visits = new Map<Worktree, number>()
  const credits = new Map<Worktree, number>()
  let anyCredit = false
  for (const worktree of sortedByVisit) {
    const visitedAt = getWorktreeVisitTimestamp(lastVisitedAtByWorktreeId, worktree)
    if (visitedAt != null) {
      const credit = habit.worktreeCreditMs(worktree)
      visits.set(worktree, visitedAt)
      credits.set(worktree, credit)
      anyCredit ||= credit > 0
    }
  }
  if (!anyCredit || visits.size < 3) {
    return sortedByVisit
  }
  const visited = sortedByVisit.filter((worktree) => visits.has(worktree))
  const unvisited = sortedByVisit.filter((worktree) => !visits.has(worktree))
  const effective = (worktree: Worktree): number =>
    creditedActivity(visits.get(worktree) ?? 0, credits.get(worktree) ?? 0, habit.nowMs)
  const [mostRecent, ...rest] = visited
  rest.sort(
    (a, b) =>
      effective(b) - effective(a) ||
      (visits.get(b) ?? 0) - (visits.get(a) ?? 0) ||
      compareWorktreeDisplayName(a, b)
  )
  return [mostRecent, ...rest, ...unvisited]
}
