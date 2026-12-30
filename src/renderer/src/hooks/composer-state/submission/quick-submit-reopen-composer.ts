import {
  getRepoWorkspaceCreationTargetHint,
  type WorkspaceCreationTargetHint
} from '@/lib/workspace/creation/project-host-workspace-target'
import { canPinProjectHostSetup } from '@/lib/workspace/creation/project-host-workspace-target-legacy'
import type { WorktreeCreationRequest } from '@/lib/workspace/creation/pending-worktree-creation'
import { useAppStore } from '@/store/index'
import type { ComposerGroups } from '../composer-groups'
import type { QuickSubmitOptions } from './quick-creation-request'

type ReopenGroups = Pick<
  ComposerGroups,
  | 'composerTargetStore'
  | 'runtimeTargetSelection'
  | 'sourceContextState'
  | 'workspaceIdentityState'
  | 'asyncComposerState'
>

export function reopenQuickSubmitComposer(args: {
  groups: ReopenGroups
  options: Pick<QuickSubmitOptions, 'onReopen'> | undefined
  workspaceRunContext: WorktreeCreationRequest['workspaceRunContext']
  repoId: string
  selectedRepo: NonNullable<ComposerGroups['runtimeTargetSelection']['selectedRepo']>
  initialNoteIsAuto: boolean
}): void {
  if (args.options?.onReopen?.()) {
    return
  }
  const { telemetrySource } = args.groups.composerTargetStore
  const { selectedRepo } = args
  const { agentPrompt, linkedWorkItem, name, note, taskSourceContext } =
    args.groups.sourceContextState
  const { baseBranch, parentBranchPrefill, parentWorktreeId } = args.groups.workspaceIdentityState
  const source = args.groups.asyncComposerState.smartSourceSelectionRef.current
  const { workspaceRunContext, repoId, initialNoteIsAuto } = args
  const liveSetups = useAppStore.getState().projectHostSetups
  let reopenTarget: WorkspaceCreationTargetHint | undefined
  if (workspaceRunContext) {
    if (
      canPinProjectHostSetup(
        liveSetups,
        workspaceRunContext.projectHostSetupId,
        workspaceRunContext.hostId
      )
    ) {
      reopenTarget = {
        projectId: workspaceRunContext.projectId,
        hostId: workspaceRunContext.hostId,
        projectHostSetupId: workspaceRunContext.projectHostSetupId
      }
    }
  } else {
    const hint = getRepoWorkspaceCreationTargetHint(selectedRepo, liveSetups)
    if (liveSetups.length === 0 || hint.projectHostSetupId) {
      reopenTarget = hint
    }
  }
  useAppStore.getState().openModal('new-workspace-composer', {
    reopened: true,
    prefilledName: name,
    initialRepoId: repoId,
    ...(reopenTarget ? { initialWorkspaceTarget: reopenTarget } : {}),
    ...(parentBranchPrefill
      ? {
          initialBaseBranch: baseBranch,
          initialBaseBranchStartPoint: 'parent-branch',
          initialParentWorktreeId: parentWorktreeId ?? undefined
        }
      : {}),
    linkedWorkItem,
    initialGitHubWorkItem: source?.kind === 'github-pr' ? source.item : null,
    initialNote: note,
    initialNoteIsAuto,
    taskSourceContext,
    telemetrySource,
    ...(agentPrompt ? { initialPrompt: agentPrompt } : {})
  })
}
