import { useMemo } from 'react'
import {
  buildPaletteWorktreeIndex,
  resolvePaletteWorktree
} from '@/lib/workspace/search/palette-repo-resolution'
import type { Worktree } from '../../../../../shared/worktree/types'

export function useWorktreeJumpPaletteWorktreeResolver(
  browserSortedWorktrees: readonly Worktree[]
): {
  paletteWorktreeIndex: ReturnType<typeof buildPaletteWorktreeIndex>
  resolveWorktree: (
    worktreeId: string,
    hostId: Worktree['hostId'] | undefined
  ) => Worktree | undefined
} {
  const paletteWorktreeIndex = useMemo(
    () => buildPaletteWorktreeIndex(browserSortedWorktrees),
    [browserSortedWorktrees]
  )
  const resolveWorktree = useMemo(
    () =>
      (worktreeId: string, hostId: Worktree['hostId'] | undefined): Worktree | undefined =>
        resolvePaletteWorktree(paletteWorktreeIndex, worktreeId, hostId),
    [paletteWorktreeIndex]
  )
  return { paletteWorktreeIndex, resolveWorktree }
}
