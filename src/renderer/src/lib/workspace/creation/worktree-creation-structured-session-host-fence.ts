import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { RuntimeTargetGuard } from '@/runtime/rpc/targets/runtime-target-guard'
import { translate } from '@/i18n/i18n'
import type { WorktreeCreationRequest } from './pending-worktree-creation'
import {
  watchCreationChatHost,
  worktreeCreationChatTargetError
} from './worktree-creation-chat-authority'

type CreationChatHostFence = {
  readonly isTargetCurrent: () => boolean
  readonly retainedInputError: () => string
  readonly target: (worktreeId: string) => {
    worktreeId: string
    executionHostId?: ExecutionHostId
  }
  readonly activationOptions: {
    executionHostId?: ExecutionHostId
    targetGuard?: RuntimeTargetGuard
  }
  readonly hooks: (signal: AbortSignal) => {
    signal: AbortSignal
    beforeCreate: () => boolean
    targetGuard?: RuntimeTargetGuard
  }
  readonly subscribe: (
    creationId: string,
    abandoned: AbortController,
    revealAbandoned: AbortController
  ) => () => void
}

/** Keeps a retried structured chat on the creation's saved host while admission and handoff wait. */
export function creationChatHostFence(request: WorktreeCreationRequest): CreationChatHostFence {
  const isTargetCurrent = (): boolean => worktreeCreationChatTargetError(request) === null
  const executionHostId = request.executionHostId
  return {
    isTargetCurrent,
    retainedInputError: () =>
      worktreeCreationChatTargetError(request) ??
      translate(
        'components.native-chat.creationChatNotOpened',
        'Your worktree is ready, but the chat could not open. Retry to open it with your message.'
      ),
    target: (worktreeId) => ({
      worktreeId,
      ...(executionHostId ? { executionHostId } : {})
    }),
    activationOptions: {
      ...(executionHostId ? { executionHostId } : {}),
      ...(request.targetGuard ? { targetGuard: request.targetGuard } : {})
    },
    hooks: (signal) => ({
      signal,
      beforeCreate: isTargetCurrent,
      ...(request.targetGuard ? { targetGuard: request.targetGuard } : {})
    }),
    subscribe: (creationId, abandoned, revealAbandoned) =>
      watchCreationChatHost(creationId, request, abandoned, revealAbandoned)
  }
}
