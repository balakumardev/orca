import { useEffect, useMemo } from 'react'
import { getWorktreePaletteSelectionItemIds } from '@/lib/workspace/search/worktrees/worktree-palette-create-action'
import { useTranslate } from '@/i18n/use-translate'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import type { PaletteItem } from '../worktree-jump-palette-model'
import { buildPaletteListEntryRenderKeys } from '@/components/cmd-j/palette-list-entry-render-keys'
import type { WorktreeJumpPaletteSections } from './use-worktree-jump-palette-sections'
import type { WorktreeJumpPaletteWorktrees } from '../workspaces/use-worktree-jump-palette-worktrees'
import type { WorktreeJumpPaletteLocalState } from '../state/use-worktree-jump-palette-local-state'

import type { WorktreeJumpPaletteTaskSearch } from '../tasks/use-worktree-jump-palette-task-search'
import type { WorktreeJumpPaletteBotScopeEntries } from '../worktree-jump-palette-bot-scope-entries'
import { buildDefaultWorktreeJumpListEntries } from './worktree-jump-palette-default-entries'

type WorktreeJumpPaletteListEntriesInput = WorktreeJumpPaletteSections &
  Pick<WorktreeJumpPaletteTaskSearch, 'taskItems'> &
  Pick<WorktreeJumpPaletteWorktrees, 'hasQuery'> &
  Pick<WorktreeJumpPaletteLocalState, 'autoSelectedItemIdRef' | 'taskSourceUrl'> &
  Pick<WorktreeJumpPaletteSections, 'middleLeadsSections' | 'handleExpandSection'> &
  Omit<WorktreeJumpPaletteBotScopeEntries, 'botScopeNote'>

export function useWorktreeJumpPaletteListEntries({
  hasQuery,
  openTabsLeadSections,
  paletteSections,
  showCreateAction,
  autoSelectedItemIdRef,
  taskSourceUrl,
  handleExpandSection,
  middleLeadsSections,
  taskItems,
  botScopeEntries
}: WorktreeJumpPaletteListEntriesInput) {
  const t = useTranslate()
  const languageRevision = useUiLanguageRevision()
  const { listEntries, defaultSelectionStart } = useMemo(() => {
    if (botScopeEntries) {
      return { listEntries: botScopeEntries, defaultSelectionStart: 0 }
    }
    return buildDefaultWorktreeJumpListEntries({
      hasQuery,
      openTabsLeadSections,
      paletteSections,
      showCreateAction,
      handleExpandSection,
      middleLeadsSections,
      taskSourceUrl,
      taskItems,
      t
    })
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- translate() reads the UI language implicitly.
  }, [
    botScopeEntries,
    handleExpandSection,
    hasQuery,
    middleLeadsSections,
    openTabsLeadSections,
    paletteSections,
    showCreateAction,
    taskSourceUrl,
    taskItems,
    languageRevision,
    t
  ])
  const selectableItems = useMemo<PaletteItem[]>(
    () =>
      listEntries.filter(
        (entry): entry is PaletteItem =>
          entry.type !== 'section-header' &&
          entry.type !== 'hint' &&
          entry.type !== 'create-worktree'
      ),
    [listEntries]
  )
  const listEntryRenderKeys = useMemo(
    () => buildPaletteListEntryRenderKeys(listEntries.map((entry) => entry.id)),
    [listEntries]
  )
  const selectionItemIds = useMemo(
    () => getWorktreePaletteSelectionItemIds(listEntries, listEntryRenderKeys),
    [listEntries, listEntryRenderKeys]
  )
  // null keeps the shared rule: first row, never an unasked Create.
  const defaultSelectionItemId = useMemo(
    () =>
      defaultSelectionStart > 0
        ? (getWorktreePaletteSelectionItemIds(
            listEntries.slice(defaultSelectionStart),
            listEntryRenderKeys.slice(defaultSelectionStart)
          )[0] ?? null)
        : null,
    [defaultSelectionStart, listEntries, listEntryRenderKeys]
  )
  useEffect(() => {
    autoSelectedItemIdRef.current = defaultSelectionItemId ?? selectionItemIds[0] ?? null
  }, [autoSelectedItemIdRef, defaultSelectionItemId, selectionItemIds])
  return {
    listEntries,
    listEntryRenderKeys,
    selectableItems,
    selectionItemIds,
    defaultSelectionItemId
  }
}

export type WorktreeJumpPaletteListEntries = ReturnType<typeof useWorktreeJumpPaletteListEntries>
