import {
  openStructuredAgentSession,
  structuredSessionOpenFailure
} from '../../../../../shared/agent-session/view/open-structured-agent-session'
import type {
  StructuredSessionOpenSource,
  StructuredSessionOpenResult,
  StructuredSessionOpenTarget,
  StructuredSessionOpenTab
} from '../../../../../shared/agent-session/view/open-structured-agent-session'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { ExecutionHostId } from '#shared/execution-host/execution-host'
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
import { useAppStore } from '@/store/index'
import { isWslMovedFolderChat } from '@/store/repos/wsl-moved-folder-chats'
import { executionHostIdForStructuredTarget } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import {
  currentWindowKey,
  isCurrentTabWindowWorkspace,
  isWorkspaceOwnedByThisWindow,
  ownerWindowKeyOfAgentSession,
  workspaceRefForRenderer
} from '../../workspace/ownership/window-ownership-client'
import { structuredAgentSessionHostTabId } from '#shared/agent-session/view/structured-agent-session-host-tab-id'
import type {
  DesktopInteractionOptions,
  StructuredSessionOpenAdapterDeps
} from './open-existing-structured-session'

type Authority = { current?: () => boolean; expectedEnvironmentRuntimeId?: string }

/** Main and the owner window resolve this id by session, whatever id the tab has there. */
function chatTabInOtherWindow(
  chat: StructuredSessionOpenTarget,
  hostId: ExecutionHostId
): StructuredSessionOpenTab | undefined {
  // The snapshot lists a moved folder under its WSL host only, so it cannot say who draws its local chats.
  if (
    isWslMovedFolderChat(useAppStore.getState().wslMovedProjects, chat.worktreeId, {
      id: chat.sessionId,
      contentType: 'agent-session',
      executionHostId: hostId
    })
  ) {
    return undefined
  }
  return ownerWindowKeyOfAgentSession(chat.worktreeId, chat.sessionId, hostId) ===
    currentWindowKey()
    ? undefined
    : {
        id: structuredAgentSessionHostTabId(chat.sessionId),
        sessionId: chat.sessionId,
        agent: chat.agent,
        inOwnerWindow: true
      }
}

async function selectChatInOwnerWindow(
  tabId: string,
  worktreeId: string,
  hostId: ExecutionHostId
): Promise<boolean> {
  try {
    const result = await window.api.ownership?.select(workspaceRefForRenderer(worktreeId, hostId), {
      focus: true,
      tabId
    })
    return result?.ok === true
  } catch {
    return false
  }
}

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
  const hostId = executionHostIdForStructuredTarget(owner)
  let minimumReceivedFrame: number | undefined
  let ownerWindowTab: StructuredSessionOpenTab | undefined
  const refusedSelections = new Set<string>()
  const selectInOwnerWindowOnce = async (tabId: string, chat: StructuredSessionOpenTarget) => {
    const ownerKey = ownerWindowKeyOfAgentSession(chat.worktreeId, chat.sessionId, hostId)
    const selection = JSON.stringify([ownerKey, chat.worktreeId, chat.sessionId])
    if (refusedSelections.has(selection)) {
      return false
    }
    const selected = await selectChatInOwnerWindow(tabId, chat.worktreeId, hostId)
    if (!selected) {
      refusedSelections.add(selection)
    }
    return selected
  }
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
    tabs: (target) => {
      if (captureBotGroupMemberTarget(target, owner, onGroupMember)) {
        return []
      }
      const tabs = deps.tabs(target, owner)
      if (tabs.length === 0) {
        return ownerWindowTab ? [ownerWindowTab] : tabs
      }
      // An older paired server's tabs are mirrored even into a window that does not draw them.
      const drawnHere =
        isWorkspaceOwnedByThisWindow(target.worktreeId, hostId) ||
        isCurrentTabWindowWorkspace(target.worktreeId, hostId)
      const elsewhere = drawnHere ? undefined : chatTabInOtherWindow(target, hostId)
      return elsewhere ? [elsewhere] : tabs
    },
    activate: (tab, target) =>
      tab.inOwnerWindow
        ? selectInOwnerWindowOnce(tab.id, target)
        : deps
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
      // Only a tab window can draw a chat of a workspace another window owns.
      if (ownerWindowTab && !isCurrentTabWindowWorkspace(target.worktreeId, hostId)) {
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
      const chat = revealedChat(outcome)
      ownerWindowTab = chat ? chatTabInOtherWindow(chat, hostId) : undefined
      if (owner.kind === 'environment' && chat) {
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
