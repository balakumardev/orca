import type {
  StructuredSessionOpenSource,
  StructuredSessionOpenResult,
  StructuredSessionOpenDeps,
  StructuredSessionOpenInventoryRecheck,
  StructuredSessionOpenTarget,
  StructuredSessionOpenTab
} from '../../../../../shared/agent-session/view/open-structured-agent-session'
import {
  findStructuredAgentSessionTab,
  activateStructuredAgentSessionById
} from '../structured-agent-session-tab-activation'
import { useAppStore } from '@/store/index'
import { runtimeEnvironmentIdOrLocalUnlessTwin } from '../../workspace/ownership/worktree-runtime-owner'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'
import { executionHostIdForStructuredTarget } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { LocatedBotGroupMember } from './open-bot-group-member-room'
import {
  refreshLocalStructuredSessionTab,
  refreshPairedStructuredSessionTab,
  revealStructuredSession as revealSessionWithSignal,
  type StructuredSessionInventoryReadOptions
} from './structured-session-restore'
import {
  refreshStructuredSessionTabs,
  revealStructuredSession,
  type StructuredSessionRevealOutcome
} from './structured-session-host-requests'
import { pairedBotThreadRecovery } from './paired-bot-thread-recovery'
import { historyChatOpenKey, watchChatOpenIntent } from './chat-open-intent'
import { executeDesktopStructuredSession } from './execute-desktop-structured-session'
import { withOwnerWindowHandling } from './open-existing-structured-session-owner-window'
import { withChatOpenPickFence } from './chat-open-still-wanted'

type RevealArgs = Parameters<typeof revealStructuredSession>[0]
type AdapterRevealOutcome = StructuredSessionRevealOutcome | StructuredSessionOpenInventoryRecheck
type Authority = { current?: () => boolean; expectedEnvironmentRuntimeId?: string }
type RefreshOptions = StructuredSessionInventoryReadOptions & {
  expectedEnvironmentRuntimeId?: string
}

export type StructuredSessionOpenAdapterDeps = {
  activate: (
    args: Parameters<typeof activateStructuredAgentSessionById>[0]
  ) => boolean | Promise<boolean>
  locate?: StructuredSessionOpenDeps['locate']
  tabs: (
    target: { sessionId: string; worktreeId: string },
    owner: RuntimeClientTarget
  ) => readonly StructuredSessionOpenTab[]
  refresh: (
    target: StructuredSessionOpenTarget,
    owner: RuntimeClientTarget,
    options: RefreshOptions
  ) => Promise<void>
  reveal: (target: RevealArgs) => Promise<AdapterRevealOutcome>
  current?: () => boolean
  signal?: AbortSignal
}

export const defaultDeps: StructuredSessionOpenAdapterDeps = {
  activate: activateStructuredAgentSessionById,
  tabs: (target, owner) => {
    const tab = findStructuredAgentSessionTab(useAppStore.getState().unifiedTabsByWorktree, {
      workspaceId: target.worktreeId,
      sessionId: target.sessionId,
      target: owner
    })
    return tab ? [{ id: tab.id, sessionId: tab.entityId, agent: tab.agentSessionAgent }] : []
  },
  refresh: async ({ worktreeId, sessionId }, owner, options) => {
    // A pinned host must be asked directly: the paired list cannot carry the pin.
    if (options.expectedEnvironmentRuntimeId) {
      await refreshStructuredSessionTabs(
        worktreeId,
        owner,
        options.current,
        options.expectedEnvironmentRuntimeId
      )
      return
    }
    await (owner.kind === 'environment'
      ? refreshPairedStructuredSessionTab(owner.environmentId, worktreeId, sessionId, options)
      : refreshLocalStructuredSessionTab(worktreeId))
  },
  reveal: revealStructuredSession
}

export function pairedBotThreadOpenDeps(
  linkedWorkspaceId: string,
  linkedSessionId: string,
  target: RuntimeClientTarget,
  signal: AbortSignal,
  current: () => boolean,
  activate: StructuredSessionOpenAdapterDeps['activate']
): StructuredSessionOpenAdapterDeps {
  const recovery =
    target.kind === 'environment'
      ? pairedBotThreadRecovery(target, linkedWorkspaceId, linkedSessionId, signal)
      : undefined
  return {
    ...defaultDeps,
    current,
    signal,
    activate,
    locate: recovery?.locate,
    reveal: recovery?.reveal ?? ((target) => revealSessionWithSignal({ ...target, signal })),
    refresh: async ({ worktreeId, sessionId }, owner, options) => {
      if (await recovery?.resumePending()) {
        return
      }
      if (!current()) {
        return
      }
      const minimumReceivedFrame =
        owner.kind === 'environment' && worktreeId === linkedWorkspaceId
          ? (recovery?.minimumInventoryFrame() ?? options.minimumReceivedFrame)
          : options.minimumReceivedFrame
      await defaultDeps.refresh({ worktreeId, sessionId }, owner, {
        ...options,
        minimumReceivedFrame
      })
    }
  }
}

export type StructuredSessionOpenOutcome = 'activated' | 'gone' | 'host-cannot-open' | 'unavailable'

export function structuredSessionOpenOutcome(
  result: StructuredSessionOpenResult
): StructuredSessionOpenOutcome {
  if (result.kind === 'opened') {
    return 'activated'
  }
  if (result.kind === 'failed' && result.failure.reason === 'gone') {
    return 'gone'
  }
  if (result.kind === 'failed' && result.failure.reason === 'unsupported') {
    return 'host-cannot-open'
  }
  return 'unavailable'
}

export type DesktopInteractionOptions = Authority & {
  target?: RuntimeClientTarget
  deps?: StructuredSessionOpenAdapterDeps
  locate?: StructuredSessionOpenDeps['locate']
  initialize?: () => boolean
  /** The caller's own authority, without the chat-open intent: it outlives the open's reveal. */
  transportCurrent?: () => boolean
  onGroupMember?: (member: LocatedBotGroupMember) => void
  present: (result: StructuredSessionOpenResult, owner: RuntimeClientTarget) => void
  onError?: () => void
}

const activationsInFlight = new Map<
  string,
  { current: () => boolean; result: Promise<StructuredSessionOpenResult> }
>()

/** Admission precedes every owner effect; joiners only observe the rich settlement. */
export async function openDesktopStructuredSessionInteraction(
  source: StructuredSessionOpenSource,
  options: DesktopInteractionOptions
): Promise<StructuredSessionOpenResult> {
  // A caller already superseded never reads the owner, which may itself have gone stale.
  if (options.current?.() === false || options.deps?.current?.() === false) {
    return { kind: 'superseded' }
  }
  const seedWorkspace =
    source.kind === 'history'
      ? source.structuredSession.workspaceId
      : source.kind === 'notification'
        ? source.worktreeId
        : source.fallback?.worktreeId
  let owner: RuntimeClientTarget
  try {
    owner =
      options.target ??
      runtimeTargetForOwnerEnvironment(
        runtimeEnvironmentIdOrLocalUnlessTwin(useAppStore.getState(), seedWorkspace ?? '')
      )
  } catch (error) {
    options.onError?.()
    throw error
  }
  const key = options.deps?.signal
    ? undefined
    : historyChatOpenKey(source, executionHostIdForStructuredTarget(owner))
  const intent = options.current ? undefined : watchChatOpenIntent(key)
  const pending = key === undefined ? undefined : activationsInFlight.get(key)
  if (pending?.current()) {
    intent?.stop()
    return pending.result
  }
  const { deps, stop: stopPickFence } = withChatOpenPickFence(options.deps ?? defaultDeps, source)
  // The caller's captured authority and a paired deps' own pairing must both still hold.
  const authority: Authority & { current: () => boolean } = {
    current: () => options.current?.() !== false && deps.current?.() !== false && !intent?.moved(),
    expectedEnvironmentRuntimeId: options.expectedEnvironmentRuntimeId
  }
  // Presenting the chat reveals its workspace, which retires the chat-open intent; the host pin must
  // still reach the queue, so it follows only the caller's authority.
  const transportAuthority: Authority & { current: () => boolean } = {
    current: () =>
      (options.transportCurrent ?? options.current)?.() !== false && deps.current?.() !== false,
    expectedEnvironmentRuntimeId: options.expectedEnvironmentRuntimeId
  }
  let initialized = true
  const execute = async (): Promise<StructuredSessionOpenResult> => {
    if (!authority.current()) {
      return { kind: 'superseded' }
    }
    if (options.initialize) {
      initialized = (intent ? intent.navigate(options.initialize) : options.initialize()) !== false
    }
    return initialized
      ? executeDesktopStructuredSession(
          source,
          owner,
          withOwnerWindowHandling({ ...deps, current: authority.current }, owner),
          authority,
          options,
          transportAuthority
        )
      : {
          kind: 'failed' as const,
          failure: { reason: 'unreachable' as const, beforeEffects: true }
        }
  }
  const activation = (key === undefined ? execute() : Promise.resolve().then(execute))
    .then(
      (result) => {
        if (!authority.current()) {
          return { kind: 'superseded' } as const
        }
        if (initialized) {
          options.present(result, owner)
        }
        return result
      },
      (error: unknown) => {
        options.onError?.()
        throw error
      }
    )
    .finally(() => {
      stopPickFence()
      intent?.stop()
      if (key !== undefined && activationsInFlight.get(key)?.result === activation) {
        activationsInFlight.delete(key)
      }
    })
  if (key !== undefined) {
    activationsInFlight.set(key, { current: authority.current, result: activation })
  }
  return activation
}

export async function openExistingStructuredSession(
  structured: { workspaceId: string; sessionId: string },
  options: Omit<DesktopInteractionOptions, 'present'> & {
    present: (outcome: StructuredSessionOpenOutcome, result: StructuredSessionOpenResult) => void
  }
): Promise<StructuredSessionOpenOutcome> {
  const result = await openDesktopStructuredSessionInteraction(
    { kind: 'history', structuredSession: structured },
    { ...options, present: (value) => options.present(structuredSessionOpenOutcome(value), value) }
  )
  return structuredSessionOpenOutcome(result)
}
