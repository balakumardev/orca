import { openDesktopStructuredSessionInteraction } from './open-existing-structured-session'
import type { StructuredSessionOpenAdapterDeps } from './open-existing-structured-session'
import {
  presentDesktopStructuredSession,
  structuredSessionOpenFeedback,
  type StructuredSessionOpenFeedback
} from './present-structured-session-open'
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
import {
  followPairedOpenRedirect,
  selectPairedOpenRedirect,
  type PairedOpenRedirect
} from './remote-paired-server-redirect'
import { cancelPendingBotThreadOpen } from './bot-thread-open-lifecycle'
import { historyChatOpenKey, watchChatOpenIntent } from './chat-open-intent'
import { isBotGroupMemberSession } from '../../../../../shared/bots/groups/bot-group'
import {
  openBotGroupMemberRoom,
  openLocatedBotGroupMemberRoom,
  type LocatedBotGroupMember
} from './open-bot-group-member-room'
import { openingPairedHostId } from './structured-session-open-host'
import { focusOpenSessionInTwinRow } from './twin-row-session-focus'
import { ipcOrRuntimeTargetForHostId } from '@/runtime/rpc/targets/runtime-client-target'

export {
  structuredSessionOpenFeedback,
  structuredSessionOpenFeedbackText,
  type StructuredSessionOpenFeedback
} from './present-structured-session-open'

type StructuredSessionActivationDeps = StructuredSessionOpenAdapterDeps &
  StructuredSessionOpenFeedback

/** A caller may hand over the adapter deps alone, or pair them with its own retry remedy. */
type StructuredSessionActivationArgs =
  | (StructuredSessionActivationDeps & { current?: () => boolean; onSuperseded?: () => void })
  | {
      deps?: StructuredSessionActivationDeps
      feedback?: StructuredSessionOpenFeedback
      retry?: () => Promise<unknown>
      current?: () => boolean
      onSuperseded?: () => void
    }

function structuredSessionActivationArgs(value: StructuredSessionActivationArgs | undefined): {
  deps?: StructuredSessionActivationDeps
  feedback?: StructuredSessionOpenFeedback
  retry?: () => Promise<unknown>
  current?: () => boolean
  onSuperseded?: () => void
} {
  // Only the adapter itself carries the required activation callbacks.
  return !value ? {} : 'activate' in value ? { deps: value, current: value.current } : value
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
  const {
    deps,
    feedback,
    retry: retryArg,
    current: argsCurrent,
    onSuperseded
  } = structuredSessionActivationArgs(args)
  if (!session.structuredSession || argsCurrent?.() === false) {
    return false
  }
  // Without a signal to bound it, a newer open supersedes whatever bot thread was pending.
  if (!deps?.signal) {
    cancelPendingBotThreadOpen()
  }
  const owner = target ?? ipcOrRuntimeTargetForHostId(session.executionHostId) ?? undefined
  // Retry repeats this open with the same runtime and guard.
  const reopen = (): Promise<boolean> =>
    activateAiVaultStructuredSession(
      session,
      { deps, feedback, ...(argsCurrent ? { current: argsCurrent } : {}), onSuperseded },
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
  const current = () => callerCurrent?.() !== false && argsCurrent?.() !== false && !intent.moved()
  try {
    if (
      !isBotGroupMemberSession(session.structuredSession.sessionId) &&
      current() &&
      deps?.current?.() !== false &&
      focusOpenSessionInTwinRow(
        session.structuredSession.workspaceId,
        session.structuredSession.sessionId,
        { host: session.executionHostId ?? host }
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
  allowPairedRedirect?: boolean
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
  const { target, deps, locate, feedback, retry, allowPairedRedirect = true } = options
  const { expectedEnvironmentRuntimeId, targetGuard } = options
  const agent = source.kind === 'sender' ? source.displayName : source.agent
  const base = feedback ?? deps ?? structuredSessionOpenFeedback
  // Read when the open starts: the selection may move before it settles.
  const pairedHostId = openingPairedHostId(source, target)
  const retryOpen = retry === 'open' ? () => openDesktopStructuredSession(source, options) : retry
  let redirect: PairedOpenRedirect | undefined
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
      redirect = allowPairedRedirect
        ? selectPairedOpenRedirect(answer, owner, options.pairedServer)
        : undefined
      if (!redirect) {
        // Another desktop window owns the chat and already shows it; this one has nothing to reveal.
        if (answer.kind === 'opened' && answer.tab.inOwnerWindow) {
          return
        }
        presentDesktopStructuredSession(
          answer,
          source,
          base,
          pairedHostId,
          { owner, retry: retryOpen },
          targetGuard
        )
      }
    }
  })
  if (groupMember) {
    return openLocatedBotGroupMemberRoom(groupMember, agent, {
      current: () => current() && deps?.current?.() !== false,
      feedback: base,
      retry: retryOpen ?? (() => openDesktopStructuredSession(source, options)),
      signal: deps?.signal
    })
  }
  if (!redirect) {
    return result
  }
  const redirectOptions = (host: RuntimeClientTarget, onHost: StructuredSessionOpenFeedback) => ({
    ...options,
    pairedServer: undefined,
    allowPairedRedirect: false,
    locate: undefined,
    target: host,
    feedback: onHost
  })
  return followPairedOpenRedirect(
    redirect,
    agent,
    base,
    (host, onHost) =>
      openDesktopStructuredSessionWhileCurrent(source, redirectOptions(host, onHost), current),
    { current: () => current() && deps?.current?.() !== false, signal: deps?.signal }
  )
}
