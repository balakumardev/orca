import { useAppStore } from '@/store/index'
import type { WorktreeCreationStructuredSessionResult } from './worktree-creation-structured-session'
import { translate } from '@/i18n/i18n'
import type { ActivateAndRevealResult } from '@/lib/workspace/activation/worktree-activation-outcome'
import type { WorktreeCreationRequest } from '@/lib/workspace/creation/pending-worktree-creation'
import type { WorktreeCreationCrossWindowHandoff } from '@/lib/workspace/creation/worktree-creation-cross-window-input-sync'
import { creationChatOpenError } from './worktree-creation-chat-session-guard'

type RetainArgs = {
  creationId: string
  worktreeId: string
  request: WorktreeCreationRequest
  handoff: WorktreeCreationCrossWindowHandoff | undefined
  activation: ActivateAndRevealResult | false
  primaryTabId: string | null
}

/** Keeps the creation panel open with the chat error so the captured input can be retried. */
export function retainWorktreeCreationChatInput(
  args: RetainArgs
): WorktreeCreationStructuredSessionResult {
  const { activation, primaryTabId } = args
  if (args.handoff) {
    return { accepted: false, cancelled: false, activation, primaryTabId }
  }
  useAppStore.getState().updatePendingWorktreeCreation(args.creationId, {
    worktreeId: args.worktreeId,
    status: 'error',
    error: creationChatOpenError(
      args.request,
      translate(
        'components.native-chat.creationChatNotOpened',
        'Your worktree is ready, but the chat could not open. Retry to open it with your message.'
      )
    )
  })
  return { accepted: true, cancelled: false, retainedInput: true, activation, primaryTabId }
}
