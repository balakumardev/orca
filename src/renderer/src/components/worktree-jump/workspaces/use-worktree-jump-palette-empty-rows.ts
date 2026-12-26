import { useMemo } from 'react'
import { filterWorkspaceRows } from '../../../../../shared/workspace-view/workspace-row-filters'
import { buildDesktopWorkspaceRowFactReader } from '@/components/sidebar/worktree-list/listing/desktop-workspace-row-facts'
import type { getStructuredChatWorktreeIds } from '@/components/sidebar/worktree-list/listing/visible-worktree-activity-inputs'
import type { indexHiddenProjects } from '../../../../../shared/project/catalog/hidden-projects'
import type { getPairedDeviceIdsByEnvironment } from '../../../../../shared/workspace-view/workspace-creator-visibility'
import type { WorktreeJumpPaletteWorktreesInput } from './worktree-jump-palette-worktrees-input'

type EmptyRowsArgs = Pick<
  WorktreeJumpPaletteWorktreesInput,
  | 'workspaces'
  | 'alwaysShowDefaultBranchWorkspace'
  | 'browserTabsByWorktree'
  | 'filterPredicate'
  | 'hideAutomationGeneratedWorkspaces'
  | 'hideCliCreatedWorkspaces'
  | 'hideDefaultBranchWorkspace'
  | 'hideDetachedHeadWorkspaces'
  | 'hideWorkspacesFromOtherDevices'
  | 'ptyIdsByTabId'
  | 'repoMap'
  | 'defaultHostId'
  | 'showSleepingWorkspaces'
  | 'tabsByWorktree'
> & {
  hiddenProjects: ReturnType<typeof indexHiddenProjects>
  pairedDeviceIdsByEnvironment: ReturnType<typeof getPairedDeviceIdsByEnvironment>
  worktreeIdsWithLiveAgent: ReadonlySet<string>
  worktreeIdsWithStructuredChat: ReturnType<typeof getStructuredChatWorktreeIds>
}

/** Rows for an empty palette query, before relayed WSL copies and habit ordering. */
export function useWorktreeJumpPaletteEmptyRows({
  workspaces,
  alwaysShowDefaultBranchWorkspace,
  browserTabsByWorktree,
  filterPredicate,
  hideAutomationGeneratedWorkspaces,
  hideCliCreatedWorkspaces,
  hideDefaultBranchWorkspace,
  hideDetachedHeadWorkspaces,
  hideWorkspacesFromOtherDevices,
  pairedDeviceIdsByEnvironment,
  ptyIdsByTabId,
  repoMap,
  hiddenProjects,
  defaultHostId,
  showSleepingWorkspaces,
  tabsByWorktree,
  worktreeIdsWithLiveAgent,
  worktreeIdsWithStructuredChat
}: EmptyRowsArgs) {
  return useMemo(() => {
    // Why no project or host scope: the palette ignores the sidebar's scope; filterPredicate scopes it.
    const visible = filterWorkspaceRows(
      workspaces,
      {
        hideSleepingWorkspaces: !showSleepingWorkspaces,
        alwaysShowDefaultBranchWorkspace,
        hideDefaultBranchWorkspace,
        hideAutomationGeneratedWorkspaces,
        hideCliCreatedWorkspaces,
        hideDetachedHeadWorkspaces,
        hideWorkspacesFromOtherDevices,
        filterRepoIds: [],
        visibleHostIds: null
      },
      buildDesktopWorkspaceRowFactReader({
        repoMap,
        hiddenProjects,
        defaultHostId,
        pairedDeviceIdsByEnvironment,
        tabsByWorktree,
        ptyIdsByTabId,
        browserTabsByWorktree,
        worktreeIdsWithLiveAgent,
        worktreeIdsWithStructuredChat
      })
    )
    return filterPredicate ? visible.filter(filterPredicate.matchesWorktree) : visible
  }, [
    workspaces,
    alwaysShowDefaultBranchWorkspace,
    browserTabsByWorktree,
    filterPredicate,
    hideAutomationGeneratedWorkspaces,
    hideCliCreatedWorkspaces,
    hideDefaultBranchWorkspace,
    hideDetachedHeadWorkspaces,
    hideWorkspacesFromOtherDevices,
    pairedDeviceIdsByEnvironment,
    ptyIdsByTabId,
    repoMap,
    hiddenProjects,
    defaultHostId,
    showSleepingWorkspaces,
    tabsByWorktree,
    worktreeIdsWithLiveAgent,
    worktreeIdsWithStructuredChat
  ])
}
