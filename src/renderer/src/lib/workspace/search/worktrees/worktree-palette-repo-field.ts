import type { Worktree } from '#shared/worktree/types'

/**
 * A git main checkout's default display name is its branch (e.g. "custom"), not its repo name.
 * Marking repo destination-eligible lets exact project queries ("orca") beat stale folder
 * workspaces whose names merely contain the word; giving main checkouts primary role puts them
 * on parity with folder workspaces on prefix queries ("orc") so recency and habit order apply.
 */
export function getWorktreePaletteRepoFieldConfig(worktree: Pick<Worktree, 'isMainWorktree'>): {
  role: 'primary' | 'secondary'
  destinationEligible: boolean
} {
  return {
    role: worktree.isMainWorktree ? 'primary' : 'secondary',
    destinationEligible: true
  }
}
