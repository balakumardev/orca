import { worktreeIdsEqual } from '../../../../../shared/worktree/id'
import type { PendingWorktreeCreation, WorktreeCreationRequest } from './pending-worktree-creation'

export function findPendingWorktreeCreationId(
  pendingCreations: Readonly<Record<string, PendingWorktreeCreation>> | undefined,
  worktreeId: string | null
): string | null {
  if (!pendingCreations || !worktreeId) {
    return null
  }
  return (
    Object.values(pendingCreations).find(
      (entry) =>
        entry.status === 'creating' &&
        entry.worktreeId !== undefined &&
        worktreeIdsEqual(entry.worktreeId, worktreeId)
    )?.creationId ?? null
  )
}

export function findPendingLinkedWorkItemCreationId(
  pendingCreations: Readonly<Record<string, PendingWorktreeCreation>>,
  request: Pick<
    WorktreeCreationRequest,
    'repoId' | 'linkedIssue' | 'linkedPR' | 'workspaceRunContext'
  >
): string | null {
  if (request.linkedIssue == null && request.linkedPR == null) {
    return null
  }
  const hostId = request.workspaceRunContext?.hostId ?? null
  const match = Object.values(pendingCreations).find((entry) => {
    const pending = entry.request
    return (
      pending.repoId === request.repoId &&
      pending.linkedIssue === request.linkedIssue &&
      pending.linkedPR === request.linkedPR &&
      (pending.workspaceRunContext?.hostId ?? null) === hostId
    )
  })
  return match?.creationId ?? null
}
