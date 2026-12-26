import type { ComposerModalData } from './composer-modal-data'
import type { ComposerCardProps } from '@/hooks/useComposerState'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import { composerRecoverySnapshot } from '../composer-auto-submit-open'
import type { ParentBranchPrefill } from '@/hooks/composer-state/workspace-start-point/parent-branch-start-point'
import { reopenedBaseBranch } from './reopened-base-branch'
import { paletteProjectCreateGuard } from '@/components/cmd-j/palette-project-create-composer'

/**
 * Background creation and Retry keep the same authority as the palette selection that opened the dialog.
 */
export function forkComposerTargetGuard(
  modalData: ComposerModalData
): ReturnType<typeof paletteProjectCreateGuard> | undefined {
  return modalData.autoSubmit ? paletteProjectCreateGuard(modalData.autoSubmitHost) : undefined
}

/** What the failure toast's Reopen opens: the dialog data plus the form as it was. */
export function forkComposerRecoverySnapshot(
  modalData: ComposerModalData,
  cardProps: ComposerCardProps,
  parentBranchPrefill: ParentBranchPrefill | undefined,
  quickAgentPick: Omit<NonNullable<ComposerModalData['recovery']>, 'note'>,
  quickAgent: TuiAgent | null
): ComposerModalData {
  return composerRecoverySnapshot(modalData, {
    prefilledName: cardProps.name,
    initialRepoId: cardProps.repoId,
    ...reopenedBaseBranch(modalData, parentBranchPrefill, cardProps),
    initialWorkspaceTarget:
      cardProps.selectedProjectId && cardProps.selectedRepoExecutionHostId
        ? {
            projectId: cardProps.selectedProjectId,
            hostId: cardProps.selectedRepoExecutionHostId,
            projectHostSetupId: cardProps.selectedProjectHostSetupId ?? null
          }
        : modalData.initialWorkspaceTarget,
    linkedWorkItem: cardProps.linkedWorkItem,
    recovery: { ...quickAgentPick, agent: quickAgent, note: cardProps.note }
  })
}
