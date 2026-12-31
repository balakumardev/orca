import { toast } from 'sonner'
import type { Repo } from '../../../../shared/repository/repo-types'
import { translate } from '@/i18n/i18n'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'
import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { markOnboardingProjectAdded } from '@/store/onboarding/onboarding-project-checklist'
import { selectWorktreesByRepo } from '../workspaces/catalog/workspace-record-fields'
import type { AppStoreGet } from '../types'
import type { AddRepoPathOptions } from './repo-state'
import { ERROR_TOAST_DURATION } from './repo-state'

export async function addNonGitFolderAction(
  get: AppStoreGet,
  path: string,
  options?: AddRepoPathOptions
): Promise<Repo | null> {
  try {
    const hadProjectBeforeAdd = get().repos.length > 0
    const repo = await get().addRepoPath(path, 'folder', options)
    if (!repo) {
      return null
    }
    const onboardingBeforeAdd = await markOnboardingProjectAdded('addedFolder')
    // Folder activation is a second handoff after the add and must keep the same authority.
    options?.targetGuard?.assertCurrent()
    // Why: focus the new folder so the add is visible; lazy-import worktree-activation to avoid a circular module load (it imports the store root).
    const executionHostId =
      options?.runtimeEnvironmentId === undefined
        ? undefined
        : options.runtimeEnvironmentId
          ? toRuntimeExecutionHostId(options.runtimeEnvironmentId)
          : LOCAL_EXECUTION_HOST_ID
    await get().fetchWorktrees(repo.id, executionHostId ? { executionHostId } : undefined)
    if (options?.activateFolder === false) {
      return repo
    }
    options?.targetGuard?.assertCurrent()
    const folderWorktree = selectWorktreesByRepo(get())[repo.id]?.find(
      (worktree) => executionHostId === undefined || worktree.hostId === executionHostId
    )
    if (folderWorktree) {
      // Why: lazy-import to avoid a circular module load (the launch graph imports the store root).
      const { resolveDismissedOnboardingFolderAgentLaunch, revealOnboardingFolderWithAgentLaunch } =
        await import('@/store/onboarding/onboarding-folder-agent-launch')
      // Why: adding the first folder from Landing skips onboarding's completeRepo hook; carry the default agent into the first terminal here.
      const launch = await resolveDismissedOnboardingFolderAgentLaunch({
        worktreeId: folderWorktree.id,
        store: get(),
        onboarding: onboardingBeforeAdd,
        hasExistingProject: hadProjectBeforeAdd,
        executionHostId: executionHostId ?? LOCAL_EXECUTION_HOST_ID
      })
      options?.targetGuard?.assertCurrent()
      await revealOnboardingFolderWithAgentLaunch({
        worktreeId: folderWorktree.id,
        executionHostId,
        launch,
        // Reveal can enqueue activation and agent startup after the add has returned.
        ...(options?.targetGuard ? { targetGuard: options.targetGuard } : {})
      })
    }
    return repo
  } catch (err) {
    console.error('Failed to add folder:', err)
    const message = readIpcErrorDetail(err) ?? String(err)
    toast.error(translate('auto.store.slices.repos.b7e14472ae', 'Failed to add folder'), {
      description: message,
      duration: ERROR_TOAST_DURATION
    })
    return null
  }
}
