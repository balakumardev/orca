import { useCallback } from 'react'
import { recordPalettePick } from '@/components/cmd-j/palette-pick-history'
import {
  middleResultPickKey,
  projectPickKey,
  worktreePickKey
} from '@/lib/workspace/search/palette/palette-habit-credit'
import { useAppStore } from '@/store/index'
import type { Worktree } from '../../../../shared/worktree/types'
import type { PaletteItem } from './worktree-jump-palette-model'

type ResolveWorktree = (
  worktreeId: string,
  hostId: Worktree['hostId'] | undefined
) => Worktree | undefined

/**
 * What a pick counts toward: a workspace or one of its tabs, pages and simulators credits the
 * workspace; a project and an action or setting credit themselves. Rows that only start a search or
 * add something (tasks, folders, sessions, bots, create rows) count toward nothing.
 */
export function getPalettePickKey(
  item: PaletteItem,
  resolveWorktree: ResolveWorktree
): string | null {
  switch (item.type) {
    case 'worktree':
      return worktreePickKey(item.worktree)
    case 'workspace-tab':
    case 'browser-page':
    case 'simulator-tab': {
      const worktree = resolveWorktree(item.result.worktreeId, item.result.executionHostId)
      return worktree ? worktreePickKey(worktree) : null
    }
    case 'project-target':
      return projectPickKey(item.result.id)
    case 'settings':
      return middleResultPickKey(item.result)
    case 'quick-action':
      // The typed "go to <url>" row is a one-off, not an action to remember.
      return item.result.sourceQuery === undefined ? middleResultPickKey(item.result) : null
    default:
      return null
  }
}

/** Counts a pick only when it took effect: a refused or failed pick leaves the palette open. */
export function useWorktreeJumpPalettePickRecorder(
  handleSelectItem: (item: PaletteItem) => void,
  resolveWorktree: ResolveWorktree
): (item: PaletteItem) => void {
  return useCallback(
    (item: PaletteItem) => {
      const key = getPalettePickKey(item, resolveWorktree)
      handleSelectItem(item)
      if (key && useAppStore.getState().activeModal !== 'worktree-palette') {
        recordPalettePick(key)
      }
    },
    [handleSelectItem, resolveWorktree]
  )
}
