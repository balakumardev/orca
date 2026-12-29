import { useAppStore } from '@/store/index'
import { isWslMovedFolderChat } from '@/store/repos/wsl-moved-folder-chats'
import { executionHostIdForStructuredTarget } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import type { ExecutionHostId } from '#shared/execution-host/execution-host'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type {
  StructuredSessionOpenTab,
  StructuredSessionOpenTarget
} from '../../../../../shared/agent-session/view/open-structured-agent-session'
import { revealedChat } from './paired-bot-thread-recovery'
import {
  currentWindowKey,
  isCurrentTabWindowWorkspace,
  isWorkspaceOwnedByThisWindow,
  ownerWindowKeyOfAgentSession,
  workspaceRefForRenderer
} from '../../workspace/ownership/window-ownership-client'
import { structuredAgentSessionHostTabId } from '#shared/agent-session/view/structured-agent-session-host-tab-id'
import type { StructuredSessionOpenAdapterDeps } from './open-existing-structured-session'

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

/** Owner-window tab routing for the split executor, which only sees adapter deps. */
export function withOwnerWindowHandling(
  deps: StructuredSessionOpenAdapterDeps,
  owner: RuntimeClientTarget
): StructuredSessionOpenAdapterDeps {
  const hostId = executionHostIdForStructuredTarget(owner)
  let ownerWindowTab: StructuredSessionOpenTab | undefined
  const refusedSelections = new Set<string>()
  const ownerWindowTargets = new Set<string>()
  const targetKey = (target: StructuredSessionOpenTarget) =>
    `${target.worktreeId}\0${target.sessionId}`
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
  return {
    ...deps,
    tabs: (target) => {
      const key = targetKey(target)
      const tabs = deps.tabs(target, owner)
      if (tabs.length === 0) {
        if (ownerWindowTab) {
          ownerWindowTargets.add(key)
          return [ownerWindowTab]
        }
        ownerWindowTargets.delete(key)
        return tabs
      }
      // An older paired server's tabs are mirrored even into a window that does not draw them.
      const drawnHere =
        isWorkspaceOwnedByThisWindow(target.worktreeId, hostId) ||
        isCurrentTabWindowWorkspace(target.worktreeId, hostId)
      const elsewhere = drawnHere ? undefined : chatTabInOtherWindow(target, hostId)
      if (elsewhere) {
        ownerWindowTargets.add(key)
        return [elsewhere]
      }
      ownerWindowTargets.delete(key)
      return tabs
    },
    activate: (args) =>
      ownerWindowTargets.has(targetKey(args)) && ownerWindowTab
        ? selectInOwnerWindowOnce(ownerWindowTab.id, args)
        : deps.activate(args),
    refresh: async (target, refreshOwner, options) => {
      // Only a tab window can draw a chat of a workspace another window owns.
      if (ownerWindowTab && !isCurrentTabWindowWorkspace(target.worktreeId, hostId)) {
        return
      }
      await deps.refresh(target, refreshOwner, options)
    },
    reveal: async (target) => {
      const outcome = await deps.reveal(target)
      const chat = revealedChat(outcome)
      ownerWindowTab = chat ? chatTabInOtherWindow(chat, hostId) : undefined
      return outcome
    }
  }
}
