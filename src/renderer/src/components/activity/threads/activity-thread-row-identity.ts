import { getActivityThreadWorkspaceTitle } from '@/lib/workspace/activity/activity-thread-display'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../shared/worktree/types'
import type { ActivityGroupBy } from '../../../../../shared/agent-status/presentation/agents-view-thread-filters'

/** The row names what its group header doesn't: the project chip, the workspace, or both. */
export function activityThreadRowIdentity(
  thread: {
    repo: Pick<Repo, 'displayName'> | null
    worktree: Pick<Worktree, 'displayName' | 'branch'>
  },
  groupBy: ActivityGroupBy
): { showProject: boolean; showWorkspace: boolean } {
  const showProject = thread.repo !== null && groupBy !== 'project'
  // Why: the worktree group header shows the raw display name, which can be empty.
  const headerNamesWorkspace =
    groupBy === 'worktree' && Boolean(thread.worktree.displayName?.trim())
  // Why: a folder workspace without a custom name falls back to the project name; the chip lowercases it.
  const repeatsProject =
    showProject &&
    getActivityThreadWorkspaceTitle(thread.worktree).toLowerCase() ===
      thread.repo?.displayName.trim().toLowerCase()
  return {
    showProject,
    showWorkspace: !showProject || !(headerNamesWorkspace || repeatsProject)
  }
}
