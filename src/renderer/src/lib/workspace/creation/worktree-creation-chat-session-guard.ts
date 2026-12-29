import { useAppStore } from '@/store/index'
import type { ActivateAndRevealResult } from '@/lib/workspace/activation/worktree-activation-outcome'
import type { WorktreeCreationRequest } from './pending-worktree-creation'
import type { WorktreeCreationCrossWindowHandoff } from './worktree-creation-cross-window-input-sync'
import type { AppState } from '@/store/types'
import { handOffWorktreeCreationChatDraft } from '../../../store/native-chat/drafts/worktree-creation-chat-draft-handoff'
import {
  watchCreationChatHost,
  worktreeCreationChatTargetError
} from './worktree-creation-chat-authority'

/** The saved chat authority for a creation request; a retry must confirm it is still current. */
export function isWorktreeCreationChatTargetCurrent(request: WorktreeCreationRequest): boolean {
  return worktreeCreationChatTargetError(request) === null
}

/** The error a retained creation input takes when the chat target is no longer current, else the fallback. */
export function creationChatOpenError(request: WorktreeCreationRequest, fallback: string): string {
  return worktreeCreationChatTargetError(request) ?? fallback
}

/** Local creations watch their chat host; a cross-window hand-off has no local pending entry to watch. */
export function watchCreationChatHostUnlessHandoff(
  handoff: WorktreeCreationCrossWindowHandoff | undefined,
  creationId: string,
  request: WorktreeCreationRequest,
  abandoned: AbortController,
  revealAbandoned: AbortController,
  isInFront?: (state: AppState) => boolean
): () => void {
  return handoff
    ? () => {}
    : watchCreationChatHost(creationId, request, abandoned, revealAbandoned, isInFront)
}

/** Moves the composer's captured input onto the opened tab; a cross-window hand-off moves its own. */
export function createWorktreeCreationDraftHandoff(
  args: {
    creationId: string
    worktreeId: string
    shouldActivateOnCompletion: boolean
  },
  handoff: WorktreeCreationCrossWindowHandoff | undefined,
  signals: {
    sourceScope: string
    abandoned: AbortController
    revealAbandoned: AbortController
    isTargetCurrent: () => boolean
  }
): (tabId: string | null) => Promise<void> {
  const { sourceScope, abandoned, revealAbandoned, isTargetCurrent } = signals
  if (handoff) {
    return () => Promise.resolve()
  }
  return (tabId) =>
    handOffWorktreeCreationChatDraft({
      creationId: args.creationId,
      worktreeId: args.worktreeId,
      sourceScope,
      tabId,
      shouldActivateOnCompletion: args.shouldActivateOnCompletion,
      abandonedSignal: abandoned.signal,
      revealAbandonedSignal: revealAbandoned.signal,
      isTargetCurrent
    })
}

/** Whether the still-open pending creation panel is the only surface left for this chat. */
export function isWorktreeCreationChatStillVisible(
  activation: ActivateAndRevealResult | false,
  creationId: string,
  request: WorktreeCreationRequest
): boolean {
  const state = useAppStore.getState()
  return (
    !activation &&
    isWorktreeCreationChatTargetCurrent(request) &&
    state.activeView === 'terminal' &&
    state.activePendingCreationId === creationId
  )
}
