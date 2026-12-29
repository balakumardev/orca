import { parseWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import { shortPluginBranchName } from '../../../shared/plugins/events/plugin-events'
import { notifyWorkspaceCreatedPluginHook } from '../../plugins/hooks/workspace-create-plugin-hook'
import { pluginListedWorkspaceId } from '../../plugins/workers/host-api/plugin-workspace-projection'
import { recordCodexMigrationPtySpawn } from '../../codex/history/backfill/desktop-codex-session-migration'
import type { CodexPaneHomeRoute } from '../../codex/configuration/homes/codex-pane-account-registry-types'
import type { RuntimeWorktreeLifecycleEvent } from '../../runtime/workspaces/lifecycle/worktree-lifecycle-event'
import { mainProcessState as state } from '../main-process-state'

export function emitPluginWorktreeLifecycle(event: RuntimeWorktreeLifecycleEvent): void {
  const folder = parseWorkspaceKey(event.worktreeId)?.type === 'folder'
  if (event.kind === 'created') {
    notifyWorkspaceCreatedPluginHook({ ...event, folder })
  }
  // Public worktree events retain their Git-only scope.
  if (folder) {
    return
  }
  const workspaceListId = pluginListedWorkspaceId({
    id: event.worktreeId,
    identityKey: event.identityKey
  })
  const identity = {
    workspaceId: event.worktreeId,
    ...(workspaceListId ? { workspaceListId } : {}),
    kind: 'worktree',
    path: event.path
  }
  state.core.pluginService?.emitEvent(
    event.kind === 'created' ? 'workspace.created' : 'workspace.removed',
    event.kind === 'created'
      ? { ...identity, branch: shortPluginBranchName(event.branch) }
      : identity
  )
}

export function handleCodexHomePtySpawned(args: {
  id: string
  codexHomePath: string | null
  reattached?: boolean
  reattachedHomeRoute?: CodexPaneHomeRoute | null
  launchEnv?: NodeJS.ProcessEnv
  startedAt?: Date
  startedSequence?: number
}): void {
  recordCodexMigrationPtySpawn(state.core.codexSessionMigration, state.core.codexRuntimeHome, args)
}

export function handlePtyExit(id: string, exitSequence: number): void {
  state.core.codexSessionMigration?.finishLaunch(id, exitSequence)
}
