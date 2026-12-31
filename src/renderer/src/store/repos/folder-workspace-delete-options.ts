import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { ConfirmedUnsavedDiscards } from '../slices/worktrees/teardown/removed-workspace-unsaved-files'

export type FolderWorkspaceDeleteOptions = {
  executionHostId?: ExecutionHostId
  /** Retry after the Archive script failed, removing the folder anyway. */
  allowFailedArchiveHook?: boolean
  /** The group this delete is part of; its host refuses if any workspace of the group must stay. */
  deletingGroupId?: string
  /** The host call that removes the workspace, when its owner (a bot) must remove it; defaults to folder delete. */
  remove?: () => Promise<boolean>
  /** Unsaved texts the user confirmed discarding; the removal then closes them. */
  confirmedDiscards?: ConfirmedUnsavedDiscards
  /** Rechecks a confirmed thread right before its host removes it. */
  threadDelete?: {
    blocked: () => Promise<boolean>
    stillValid: () => boolean
    /** Skip-confirm deletes never discard unsent chat drafts that arrive after the final check. */
    preserveUnsentChatDrafts?: boolean
  }
}
