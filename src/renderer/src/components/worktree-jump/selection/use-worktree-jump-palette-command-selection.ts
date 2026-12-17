import { useCallback, useLayoutEffect, type RefObject } from 'react'
import type { CmdJTaskSourceUrl } from '@/lib/workspace/search/worktrees/worktree-palette-task-url-match'
import { getNextPaletteSelectionWithoutFolderDefault } from '@/components/cmd-j/palette-folder-selection'
import { usePaletteFolderSelectionGuard } from '@/components/cmd-j/use-palette-folder-selection-guard'

type ExplicitSelection = { query: string; itemId: string } | null

/** Keeps a folder off cmdk's own first-row pick unless the user moved the highlight for this query. */
export function useWorktreeJumpPaletteCommandSelection({
  visible,
  listRef,
  explicitSelectionRef,
  selectedItemId,
  setSelectedItemId,
  taskSourceUrl,
  tabsReady,
  selectionItemIds,
  defaultSelectionItemId,
  showCreateAction
}: {
  visible: boolean
  listRef: RefObject<Element | null>
  explicitSelectionRef: { current: ExplicitSelection }
  selectedItemId: string
  setSelectedItemId: (itemId: string) => void
  taskSourceUrl: CmdJTaskSourceUrl | null
  tabsReady: boolean
  selectionItemIds: readonly string[]
  defaultSelectionItemId: string | null
  showCreateAction: boolean
}) {
  const explicit = explicitSelectionRef.current?.itemId === selectedItemId
  const availableItemId = getNextPaletteSelectionWithoutFolderDefault({
    currentSelectedItemId: selectedItemId,
    queryChanged: false,
    selectableItemIds: selectionItemIds,
    defaultSelectableItemId: defaultSelectionItemId,
    showCreateAction,
    autoSelectCreateAction: taskSourceUrl !== null
  })
  const missingExplicitItemId =
    !tabsReady && explicit && selectedItemId !== availableItemId ? selectedItemId : null
  const commandSelectedItemId = missingExplicitItemId ?? availableItemId
  const folderGuard = usePaletteFolderSelectionGuard({ visible, listRef })
  const guardCommandSelection = useCallback(
    (nextItemId: string): string => folderGuard.guardCommandSelection(nextItemId, selectionItemIds),
    [folderGuard, selectionItemIds]
  )
  const handleCommandSelectionChange = useCallback(
    (nextItemId: string) => {
      setSelectedItemId(guardCommandSelection(nextItemId))
    },
    [guardCommandSelection, setSelectedItemId]
  )
  return {
    missingExplicitItemId,
    commandSelectedItemId,
    guardCommandSelection,
    handleCommandSelectionChange,
    markQueryChanged: folderGuard.markQueryChanged
  }
}

/** Resets the highlight to the query's default selection whenever the query, readiness, or defaults change. */
export function useWorktreeJumpPaletteQuerySelectionReset({
  openSession,
  deferredQuery,
  explicitSelectionRef,
  resultsReady,
  settingsReady,
  tabsReady,
  firstEnabledId,
  listedDomainParserStatus,
  selectionItemIds,
  defaultSelectionItemId,
  showCreateAction,
  taskSourceUrl,
  setSelectedItemId
}: {
  openSession: Record<string, unknown> | null
  deferredQuery: string
  explicitSelectionRef: { current: ExplicitSelection }
  resultsReady: boolean
  settingsReady: boolean
  tabsReady: boolean
  firstEnabledId: string | undefined
  listedDomainParserStatus: unknown
  selectionItemIds: readonly string[]
  defaultSelectionItemId: string | null
  showCreateAction: boolean
  taskSourceUrl: CmdJTaskSourceUrl | null
  setSelectedItemId: (itemId: string) => void
}): void {
  useLayoutEffect(() => {
    if (explicitSelectionRef.current?.query === deferredQuery) {
      return
    }
    if (!deferredQuery.trim()) {
      setSelectedItemId('')
      return
    }
    setSelectedItemId(
      getNextPaletteSelectionWithoutFolderDefault({
        currentSelectedItemId: '',
        queryChanged: true,
        selectableItemIds: selectionItemIds,
        defaultSelectableItemId: defaultSelectionItemId,
        showCreateAction,
        autoSelectCreateAction: taskSourceUrl !== null
      })
    )
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- reset only on query, readiness, or default changes.
  }, [
    deferredQuery,
    firstEnabledId,
    listedDomainParserStatus,
    openSession,
    resultsReady,
    settingsReady,
    tabsReady
  ])
}
