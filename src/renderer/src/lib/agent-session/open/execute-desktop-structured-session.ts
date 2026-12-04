import {
  openStructuredAgentSession,
  structuredSessionOpenFailure
} from '../../../../../shared/agent-session/view/open-structured-agent-session'
import type {
  StructuredSessionOpenSource,
  StructuredSessionOpenResult
} from '../../../../../shared/agent-session/view/open-structured-agent-session'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { throwIfSignalAborted } from '../../../../../shared/concurrency/abort-signal-reason'
import {
  captureBotGroupMemberTarget,
  wrapLocateForBotGroupMember
} from './open-bot-group-member-room'
import {
  callStructuredSessionParty,
  withStructuredSessionRestoreTimeout
} from './structured-session-restore'
import { revealedChat } from './paired-bot-thread-recovery'
import { nextReceivedSessionTabsFrame } from '@/runtime/web-session-tabs-sync/state'
import type {
  DesktopInteractionOptions,
  StructuredSessionOpenAdapterDeps
} from './open-existing-structured-session'

type Authority = { current?: () => boolean; expectedEnvironmentRuntimeId?: string }

export async function executeDesktopStructuredSession(
  source: StructuredSessionOpenSource,
  owner: RuntimeClientTarget,
  deps: StructuredSessionOpenAdapterDeps,
  authority: Authority & { current: () => boolean },
  options: Pick<DesktopInteractionOptions, 'locate' | 'onGroupMember'>,
  transportAuthority: Authority & { current: () => boolean }
): Promise<StructuredSessionOpenResult> {
  const { locate, onGroupMember } = options
  const { expectedEnvironmentRuntimeId } = authority
  const isCurrent = authority.current
  let minimumReceivedFrame: number | undefined
  const party = (method: 'orchestration.partyLocation' | 'orchestration.partyOpen') =>
    wrapLocateForBotGroupMember(
      async (address, messageIds) => {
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
      },
      owner,
      onGroupMember
    )
  const baseLocate = locate ?? deps.locate
  return openStructuredAgentSession(source, {
    current: isCurrent,
    locate: baseLocate
      ? wrapLocateForBotGroupMember(baseLocate, owner, onGroupMember)
      : party('orchestration.partyLocation'),
    ...(locate ? {} : { open: party('orchestration.partyOpen') }),
    tabs: (target) =>
      captureBotGroupMemberTarget(target, owner, onGroupMember) ? [] : deps.tabs(target, owner),
    activate: (tab, target) =>
      deps
        .tabs(target, owner)
        .some((row) => row.id === tab.id && row.sessionId === target.sessionId) &&
      deps.activate({ ...target, target: owner, ...transportAuthority }),
    refresh: async (target) => {
      if (captureBotGroupMemberTarget(target, owner, onGroupMember)) {
        return
      }
      if (!isCurrent()) {
        return
      }
      await deps.refresh(target, owner, {
        current: isCurrent,
        signal: deps.signal,
        minimumReceivedFrame,
        ...(expectedEnvironmentRuntimeId ? { expectedEnvironmentRuntimeId } : {})
      })
    },
    reveal: async (target) => {
      if (captureBotGroupMemberTarget(target, owner, onGroupMember)) {
        return { reason: 'unknown', beforeEffects: true }
      }
      const outcome = await deps.reveal({ ...target, target: owner, ...authority })
      if (owner.kind === 'environment' && revealedChat(outcome)) {
        // A list already in flight before the reveal may predate the new tab.
        minimumReceivedFrame = nextReceivedSessionTabsFrame()
      }
      return typeof outcome === 'object'
        ? outcome
        : {
            reason: outcome === 'host-cannot-open' ? 'unsupported' : outcome,
            beforeEffects: outcome !== 'unreachable'
          }
    }
  })
}
