// Bots' and bot groups' homes for the only-mine filter: a group's home holds its room, as a bot's holds its chats.
import type { AppState } from '@/store/types'
import {
  readRuntimeStatuses,
  type RuntimeStatuses
} from '@/store/slices/runtime-status/views/runtime-status-owner'
import {
  selectFolderAncestors,
  selectFolderAncestorsByIdentity
} from '@/components/bots/workspaces/use-worktree-bot'
import { isHome, type BotHomeOwner } from '../../../../../shared/bots/workspaces/bot-homes'
import type { Worktree } from '../../../../../shared/worktree/types'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'

type WorkspaceRef = Pick<Worktree, 'id' | 'hostId'>

/** True when `workspace` is a group's home folder on the group's host, or a workspace the sidebar nests under one. */
export function isBotGroupWorkspace(
  state: AppState,
  groups: readonly BotHomeOwner[],
  workspace: WorkspaceRef
): boolean {
  if (groups.length === 0) {
    return false
  }
  // Without a host the bare id decides, as botOfWorkspace does for a bot's home.
  const isGroupHome = groups.some(
    (group) =>
      folderWorkspaceKey(group.folderWorkspaceId) === workspace.id &&
      (workspace.hostId === undefined || group.hostId === workspace.hostId)
  )
  return (
    isGroupHome ||
    selectFolderAncestors(state, readRuntimeStatuses(), workspace).some((folder) =>
      isHome(folder, groups)
    )
  )
}

/** Upstream's selectBotWorkspaceIdsKey widened to groups: the owners' homes and every workspace nested under one,
 *  as one stable string, so unrelated worktree writes keep the list's memo. */
export function selectBotHomeWorkspaceIdsKey(
  state: AppState,
  statuses: RuntimeStatuses,
  owners: readonly BotHomeOwner[]
): string {
  if (owners.length === 0) {
    return ''
  }
  const keys = owners.map(
    (owner) => `${owner.hostId}\u0000${folderWorkspaceKey(owner.folderWorkspaceId)}`
  )
  for (const [identity, ancestors] of selectFolderAncestorsByIdentity(state, statuses)) {
    if (ancestors.some((folder) => isHome(folder, owners))) {
      keys.push(identity)
    }
  }
  keys.sort()
  return keys.join('\u0001')
}
