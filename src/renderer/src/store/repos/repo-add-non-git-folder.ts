import { toast } from 'sonner'
import type { AppStoreGet } from '../types'
import type { Repo } from '#shared/repository/repo-types'
import { translate } from '@/i18n/i18n'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'
import { markOnboardingProjectAdded } from '@/store/onboarding/onboarding-project-checklist'
import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId
} from '#shared/execution-host/execution-host'
import { selectWorktreesByRepo } from '../workspaces/catalog/workspace-record-fields'
import { ERROR_TOAST_DURATION, type AddRepoPathOptions } from './repo-state'

/** Add a non-git folder and reveal it in the sidebar, keeping the caller's target authority. */
export function createAddNonGitFolder(
  get: AppStoreGet,
  addRepoPath: (path: string, kind: 'folder', options?: AddRepoPathOptions) => Promise<Repo | null>
): (path: string, options?: AddRepoPathOptions) => Promise<Repo | null> {
  return async (path, options) => {
    try {
      const hadProjectBeforeAdd = get().repos.length > 0
      const repo = await addRepoPath(path, 'folder', options)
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
        const {
          resolveDismissedOnboardingFolderAgentLaunch,
          revealOnboardingFolderWithAgentLaunch
        } = await import('@/store/onboarding/onboarding-folder-agent-launch')
        // Why: adding the first folder from Landing skips onboarding, which would start the default agent; carry it into the first terminal here.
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
}
