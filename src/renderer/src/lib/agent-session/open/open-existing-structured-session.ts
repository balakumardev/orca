import {
  openStructuredAgentSession,
  structuredSessionOpenFailure,
  type StructuredSessionOpenSource,
  type StructuredSessionOpenResult,
  type StructuredSessionOpenDeps,
  type StructuredSessionOpenInventoryRecheck,
  type StructuredSessionOpenTarget,
  type StructuredSessionOpenTab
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
import { throwIfSignalAborted } from '../../../../../shared/concurrency/abort-signal-reason'
import {
  callStructuredSessionParty,
  revealStructuredSession as revealSessionWithSignal,
  STRUCTURED_SESSION_RESTORE_TIMEOUT_MS,
  withStructuredSessionRestoreTimeout
} from './structured-session-restore'
import {
  refreshStructuredSessionTabs,
  revealStructuredSession,
  type StructuredSessionRevealOutcome
} from './structured-session-host-requests'
import { pairedBotThreadRecovery, revealedChat } from './paired-bot-thread-recovery'
import { nextReceivedSessionTabsFrame } from '@/runtime/web-session-tabs-sync/state'

type RevealArgs = Parameters<typeof revealStructuredSession>[0]
type TabTarget = { sessionId: string; worktreeId: string }
type AdapterRevealOutcome = StructuredSessionRevealOutcome | StructuredSessionOpenInventoryRecheck
type Authority = { current?: () => boolean; expectedEnvironmentRuntimeId?: string }

export type StructuredSessionOpenAdapterDeps = {
  activate: typeof activateStructuredAgentSessionById
  locate?: StructuredSessionOpenDeps['locate']
  tabs: (target: TabTarget, owner: RuntimeClientTarget) => readonly StructuredSessionOpenTab[]
  refresh: (
    target: StructuredSessionOpenTarget,
    owner: RuntimeClientTarget,
    authority?: Authority
  ) => Promise<void>
  reveal: (target: RevealArgs) => Promise<AdapterRevealOutcome>
  current?: () => boolean
  signal?: AbortSignal
}

const defaultDeps: StructuredSessionOpenAdapterDeps = {
  activate: activateStructuredAgentSessionById,
  tabs: (target, owner) => {
    const tab = findStructuredAgentSessionTab(useAppStore.getState().unifiedTabsByWorktree, {
      workspaceId: target.worktreeId,
      sessionId: target.sessionId,
      target: owner
    })
    return tab ? [{ id: tab.id, sessionId: tab.entityId, agent: tab.agentSessionAgent }] : []
  },
  refresh: ({ worktreeId }, owner, { current, expectedEnvironmentRuntimeId } = {}) =>
    refreshStructuredSessionTabs(worktreeId, owner, current, expectedEnvironmentRuntimeId),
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
    refresh: async ({ worktreeId, sessionId }, owner) => {
      if (await recovery?.resumePending()) {
        return
      }
      if (!current()) {
        return
      }
      await (owner.kind === 'environment' && worktreeId === linkedWorkspaceId
        ? readPairedChatTabFromList(owner.environmentId, worktreeId, sessionId, {
            minimumReceivedFrame: recovery?.minimumInventoryFrame(),
            signal,
            current
          })
        : defaultDeps.refresh({ worktreeId, sessionId }, owner))
    }
  }
}

/** Adds the chat's tab from the paired server's own list, within the restore deadline. */
async function readPairedChatTabFromList(
  environmentId: string,
  worktreeId: string,
  sessionId: string,
  options: { minimumReceivedFrame?: number; signal?: AbortSignal; current?: () => boolean }
): Promise<void> {
  const timeout = new AbortController()
  const signal = options.signal ? AbortSignal.any([options.signal, timeout.signal]) : timeout.signal
  await withStructuredSessionRestoreTimeout(
    import('@/runtime/web-session-tabs-sync/inventory/paired-chat-tab-reply').then(
      ({ readPairedChatTab }) =>
        readPairedChatTab({
          environmentId,
          worktreeId,
          sessionId,
          timeoutMs: STRUCTURED_SESSION_RESTORE_TIMEOUT_MS,
          minimumReceivedFrame: options.minimumReceivedFrame,
          signal,
          current: options.current ?? (() => true)
        })
    ),
    { onTimeout: () => timeout.abort() }
  )
}

/** A server bot's row open: its Home's tab stream may trail the reveal, so the tab is read from the server's list. */
export function pairedBotChatOpenDeps(homeWorkspaceId: string): StructuredSessionOpenAdapterDeps {
  let minimumReceivedFrame: number | undefined
  return {
    ...defaultDeps,
    reveal: async (target) => {
      const outcome = await revealStructuredSession(target)
      if (revealedChat(outcome)) {
        // A list read still in flight from before the reveal cannot hold the revealed tab.
        minimumReceivedFrame = nextReceivedSessionTabsFrame()
      }
      return outcome
    },
    refresh: async (target, owner) => {
      await (owner.kind === 'environment' && target.worktreeId === homeWorkspaceId
        ? readPairedChatTabFromList(owner.environmentId, target.worktreeId, target.sessionId, {
            minimumReceivedFrame
          })
        : defaultDeps.refresh(target, owner))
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
  const reason = result.kind === 'failed' ? result.failure.reason : null
  return reason === 'gone' ? 'gone' : reason === 'unsupported' ? 'host-cannot-open' : 'unavailable'
}

type DesktopInteractionOptions = Authority & {
  target?: RuntimeClientTarget
  deps?: StructuredSessionOpenAdapterDeps
  locate?: StructuredSessionOpenDeps['locate']
  initialize?: () => boolean
  present: (result: StructuredSessionOpenResult, owner: RuntimeClientTarget) => void
  onError?: () => void
}

type InFlightActivation = { promise: Promise<StructuredSessionOpenResult>; current?: () => boolean }

const activationsInFlight = new Map<string, InFlightActivation>()

/** Admission precedes every owner effect; joiners only observe the rich settlement. */
export async function openDesktopStructuredSessionInteraction(
  source: StructuredSessionOpenSource,
  options: DesktopInteractionOptions
): Promise<StructuredSessionOpenResult> {
  const deps = options.deps ?? defaultDeps
  // The caller's captured authority and a paired deps' own pairing must both still hold.
  const authority = {
    current: (): boolean => options.current?.() !== false && (deps.current?.() ?? true),
    expectedEnvironmentRuntimeId: options.expectedEnvironmentRuntimeId
  }
  if (!authority.current()) {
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
  const key =
    source.kind === 'history' && !options.deps?.signal
      ? `${executionHostIdForStructuredTarget(owner)}\0${source.structuredSession.workspaceId}\0${source.structuredSession.sessionId}`
      : undefined
  const pending = key === undefined ? undefined : activationsInFlight.get(key)
  if (pending && pending.current?.() !== false) {
    return pending.promise
  }
  let initialized = true
  const execute = async (): Promise<StructuredSessionOpenResult> => {
    if (!authority.current()) {
      return { kind: 'superseded' }
    }
    initialized = options.initialize?.() !== false
    return initialized
      ? executeDesktopStructuredSession(source, owner, deps, authority, options.locate)
      : {
          kind: 'failed' as const,
          failure: { reason: 'unreachable' as const, beforeEffects: true }
        }
  }
  const activation = (key === undefined ? execute() : Promise.resolve().then(execute))
    .then(
      (result) => {
        if (initialized && authority.current()) {
          options.present(result, owner)
        }
        return authority.current() ? result : { kind: 'superseded' as const }
      },
      (error: unknown) => {
        options.onError?.()
        throw error
      }
    )
    .finally(() => {
      if (key !== undefined && activationsInFlight.get(key)?.promise === activation) {
        activationsInFlight.delete(key)
      }
    })
  if (key !== undefined) {
    // A replacement pairing never joins an earlier open still waiting on the retired host.
    activationsInFlight.set(key, { promise: activation, current: authority.current })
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

async function executeDesktopStructuredSession(
  source: StructuredSessionOpenSource,
  owner: RuntimeClientTarget,
  deps: StructuredSessionOpenAdapterDeps,
  authority: Authority & { current: () => boolean },
  locate?: StructuredSessionOpenDeps['locate']
): Promise<StructuredSessionOpenResult> {
  const { expectedEnvironmentRuntimeId } = authority
  const isCurrent = authority.current
  const party =
    (method: 'orchestration.partyLocation' | 'orchestration.partyOpen') =>
    async (address: string, messageIds: readonly string[]) => {
      try {
        return await withStructuredSessionRestoreTimeout(
          callStructuredSessionParty(owner, method, address, messageIds, {
            beforeSend: () => {
              throwIfSignalAborted(deps.signal)
              // A replaced pairing must never reach the retired host's record.
              if (!isCurrent()) {
                throw new Error('structured_session_host_changed')
              }
            },
            // The helper forwards these options, so the pin reaches callRuntimeRpc unchanged.
            ...(expectedEnvironmentRuntimeId ? { expectedEnvironmentRuntimeId } : {})
          }),
          { signal: deps.signal }
        )
      } catch (error) {
        return structuredSessionOpenFailure(error)
      }
    }
  return openStructuredAgentSession(source, {
    current: isCurrent,
    locate: locate ?? deps.locate ?? party('orchestration.partyLocation'),
    ...(locate ? {} : { open: party('orchestration.partyOpen') }),
    tabs: (target) => deps.tabs(target, owner),
    activate: (tab, target) =>
      deps
        .tabs(target, owner)
        .some((row) => row.id === tab.id && row.sessionId === target.sessionId) &&
      deps.activate({ ...target, target: owner, ...authority }),
    refresh: (target) => (isCurrent() ? deps.refresh(target, owner, authority) : Promise.resolve()),
    reveal: async (target) => {
      const outcome = await deps.reveal({ ...target, target: owner, ...authority })
      return typeof outcome === 'object'
        ? outcome
        : {
            reason: outcome === 'host-cannot-open' ? 'unsupported' : outcome,
            beforeEffects: outcome !== 'unreachable'
          }
    }
  })
}
