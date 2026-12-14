import { openDesktopStructuredSessionInteraction } from './open-existing-structured-session'
import type { StructuredSessionOpenAdapterDeps } from './open-existing-structured-session'
import {
  presentDesktopStructuredSession as presentDesktopStructuredSessionCore,
  structuredSessionOpenFeedback,
  type StructuredSessionOpenFeedback as PresentStructuredSessionOpenFeedback
} from './present-structured-session-open'
import { toast } from 'sonner'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type { AiVaultSession } from '../../../../../shared/ai-vault/contracts/ai-vault-types'
import type {
  StructuredSessionOpenSource,
  StructuredSessionOpenResult,
  StructuredSessionOpenDeps
} from '../../../../../shared/agent-session/view/open-structured-agent-session'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { RuntimeTargetGuard } from '@/runtime/rpc/targets/runtime-target-guard'
import { openOnPairedServer, pairedServerToAsk } from './paired-server-open'
import { cancelPendingBotThreadOpen } from './bot-thread-open-lifecycle'
import { historyChatOpenKey, watchChatOpenIntent } from './chat-open-intent'
import { isBotGroupMemberSession } from '../../../../../shared/bots/bot-group'
import {
  openBotGroupMemberRoom,
  openLocatedBotGroupMemberRoom,
  type LocatedBotGroupMember
} from './open-bot-group-member-room'
import { openingPairedHostId } from './structured-session-open-host'
import { focusOpenSessionInTwinRow } from './twin-row-session-focus'
import { structuredSessionOpenFeedbackText } from './structured-session-open-feedback-text'
import { ipcOrRuntimeTargetForHostId } from '@/runtime/rpc/targets/runtime-client-target'

export { structuredSessionOpenFeedback, structuredSessionOpenFeedbackText }

/** `ended` replaces every "nothing to open" answer (not found, chat removed, terminal exited)
 *  for an agent the caller knows has ended, so it can say how the agent ended instead. */
export type StructuredSessionOpenFeedback = PresentStructuredSessionOpenFeedback & {
  ended?: (agent?: string) => void
}

type StructuredSessionActivationDeps = StructuredSessionOpenAdapterDeps &
  StructuredSessionOpenFeedback

/** A caller may hand over the adapter deps alone, or pair them with its own retry remedy. */
type StructuredSessionActivationArgs =
  | StructuredSessionActivationDeps
  | {
      deps?: StructuredSessionActivationDeps
      feedback?: StructuredSessionOpenFeedback
      retry?: () => Promise<unknown>
      onSuperseded?: () => void
    }

function structuredSessionActivationArgs(value: StructuredSessionActivationArgs | undefined): {
  deps?: StructuredSessionActivationDeps
  feedback?: StructuredSessionOpenFeedback
  retry?: () => Promise<unknown>
  onSuperseded?: () => void
} {
  // Only the adapter itself carries the required activation callbacks.
  return !value ? {} : 'activate' in value ? { deps: value } : value
}

/** History clicks and drag payloads follow the same reveal path. */
export async function activateAiVaultStructuredSession(
  session: Pick<AiVaultSession, 'structuredSession'> & {
    agent?: string
    executionHostId?: ExecutionHostId
  },
  /** `retry`: what Retry repeats, so a caller with a prerequisite step repeats it too. */
  args?: StructuredSessionActivationArgs,
  target?: RuntimeClientTarget,
  callerCurrent?: () => boolean,
  expectedEnvironmentRuntimeId?: string,
  targetGuard?: RuntimeTargetGuard
): Promise<boolean> {
  if (!session.structuredSession) {
    return false
  }
  const { deps, feedback, retry: retryArg, onSuperseded } = structuredSessionActivationArgs(args)
  // Without a signal to bound it, a newer open supersedes whatever bot thread was pending.
  if (!deps?.signal) {
    cancelPendingBotThreadOpen()
  }
  const owner = target ?? ipcOrRuntimeTargetForHostId(session.executionHostId) ?? undefined
  // Retry repeats this open with the same runtime and guard.
  const reopen = (): Promise<boolean> =>
    activateAiVaultStructuredSession(
      session,
      { deps, feedback, onSuperseded },
      owner,
      callerCurrent,
      expectedEnvironmentRuntimeId,
      targetGuard
    )
  const retry = retryArg ?? reopen
  const source = {
    kind: 'history',
    structuredSession: session.structuredSession,
    agent: session.agent
  } as const
  const host = openingPairedHostId(source, owner) ?? LOCAL_EXECUTION_HOST_ID
  const intent = watchChatOpenIntent(deps?.signal ? undefined : historyChatOpenKey(source, host))
  const current = () => callerCurrent?.() !== false && !intent.moved()
  try {
    if (
      !isBotGroupMemberSession(session.structuredSession.sessionId) &&
      current() &&
      deps?.current?.() !== false &&
      focusOpenSessionInTwinRow(
        session.structuredSession.workspaceId,
        session.structuredSession.sessionId
      )
    ) {
      return true
    }
    if (isBotGroupMemberSession(session.structuredSession.sessionId)) {
      const outcome = await openBotGroupMemberRoom(session, host, {
        current: () => current() && deps?.current?.() !== false,
        feedback: feedback ?? deps ?? structuredSessionOpenFeedback,
        retry,
        signal: deps?.signal
      })
      if (outcome === 'superseded') {
        onSuperseded?.()
      }
      return outcome === 'opened'
    }
    const result = await openDesktopStructuredSessionWhileCurrent(
      source,
      {
        target: owner,
        deps,
        feedback,
        retry,
        transportCurrent: callerCurrent,
        expectedEnvironmentRuntimeId,
        targetGuard
      },
      current
    )
    if (result.kind === 'superseded') {
      onSuperseded?.()
    }
    // A failed or superseded open placed nothing, so its chat is not opened.
    return result.kind === 'opened'
  } finally {
    intent.stop()
  }
}

type DesktopStructuredSessionOpenOptions = {
  target?: RuntimeClientTarget
  pairedServer?: string
  deps?: StructuredSessionActivationDeps
  locate?: StructuredSessionOpenDeps['locate']
  feedback?: StructuredSessionOpenFeedback
  retry?: 'open' | (() => Promise<unknown>)
  current?: () => boolean
  /** The caller's own authority, without this open's intent: the host pin must outlive its reveal. */
  transportCurrent?: () => boolean
  expectedEnvironmentRuntimeId?: string
  targetGuard?: RuntimeTargetGuard
}

export async function openDesktopStructuredSession(
  source: StructuredSessionOpenSource,
  options: DesktopStructuredSessionOpenOptions = {}
): Promise<StructuredSessionOpenResult> {
  if (!options.deps?.signal) {
    cancelPendingBotThreadOpen()
  }
  const host = openingPairedHostId(source, options.target) ?? LOCAL_EXECUTION_HOST_ID
  const intent = watchChatOpenIntent(
    options.deps?.signal ? undefined : historyChatOpenKey(source, host)
  )
  const current = () => options.current?.() !== false && !intent.moved()
  return openDesktopStructuredSessionWhileCurrent(source, options, current).finally(intent.stop)
}

async function openDesktopStructuredSessionWhileCurrent(
  source: StructuredSessionOpenSource,
  options: DesktopStructuredSessionOpenOptions,
  current: () => boolean
): Promise<StructuredSessionOpenResult> {
  const { target, deps, locate, feedback, retry } = options
  const { expectedEnvironmentRuntimeId, targetGuard } = options
  // Read when the open starts: the selection may move before it settles.
  const pairedHostId = openingPairedHostId(source, target)
  const retryOpen = retry === 'open' ? () => openDesktopStructuredSession(source, options) : retry
  let pairedServer: string | undefined
  let groupMember: LocatedBotGroupMember | undefined
  const result = await openDesktopStructuredSessionInteraction(source, {
    target,
    deps,
    current,
    transportCurrent: options.transportCurrent,
    locate,
    // Keep the search-selected runtime through restoration and the main-process queue.
    expectedEnvironmentRuntimeId,
    onGroupMember: (found) => {
      groupMember = found
    },
    present: (answer, owner) => {
      if (groupMember) {
        return
      }
      pairedServer = pairedServerToAsk(answer, owner, options.pairedServer)
      if (!pairedServer) {
        presentDesktopStructuredSession(
          answer,
          source,
          feedback ?? deps ?? structuredSessionOpenFeedback,
          pairedHostId,
          { owner, retry: retryOpen },
          targetGuard
        )
      }
    }
  })
  if (groupMember) {
    return openLocatedBotGroupMemberRoom(
      groupMember,
      source.kind === 'sender' ? source.displayName : source.agent,
      {
        current: () => current() && deps?.current?.() !== false,
        feedback: feedback ?? deps ?? structuredSessionOpenFeedback,
        retry: retryOpen ?? (() => openDesktopStructuredSession(source, options)),
        signal: deps?.signal
      }
    )
  }
  if (!pairedServer || !current()) {
    return pairedServer ? { kind: 'superseded' } : result
  }
  // This computer started it on a paired server, which alone knows where it runs: ask there, as
  // `worker-show --environment` does.
  const agent = source.kind === 'sender' ? source.displayName : source.agent
  const base = feedback ?? deps ?? structuredSessionOpenFeedback
  return openOnPairedServer(pairedServer, agent, base, (host, onServer) =>
    openDesktopStructuredSessionWhileCurrent(
      source,
      { ...options, pairedServer: undefined, locate: undefined, target: host, feedback: onServer },
      current
    )
  )
}

function presentDesktopStructuredSession(
  result: StructuredSessionOpenResult,
  source: StructuredSessionOpenSource,
  deps: StructuredSessionOpenFeedback,
  pairedHostId: ExecutionHostId | null,
  opening: { owner: RuntimeClientTarget; retry?: () => Promise<unknown> },
  targetGuard?: RuntimeTargetGuard
): void {
  if (result.kind === 'failed') {
    const agent = source.kind === 'sender' ? (source.displayName ?? '') : (source.agent ?? '')
    if (
      deps.ended &&
      (result.failure.reason === 'gone' ||
        (result.failure.reason === 'unknown' && source.kind === 'sender'))
    ) {
      deps.ended(agent)
      return
    }
    if (result.failure.reason === 'unsupported' && result.failure.code === 'forbidden') {
      toast.error(structuredSessionOpenFeedbackText.permissionDenied())
      return
    }
  }
  presentDesktopStructuredSessionCore(result, source, deps, pairedHostId, opening, targetGuard)
}
