import { runtimeEnvironmentIdOrLocalUnlessTwin } from '../workspace/ownership/worktree-runtime-owner'
import { requestNativeChatComposerFocus } from '@/components/native-chat/composer/focus/native-chat-composer-focus-intent'
import { flashChatPaneRim } from '@/components/terminal-pane/input/focus/focused-pane-rim-flash'
import { useAppStore } from '@/store/index'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'
import {
  executionHostIdForStructuredTarget,
  structuredAgentSessionOwnerForTab
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { toRuntimeWorktreeSelector } from '@/runtime/rpc/targets/runtime-worktree-selector'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import {
  structuredChatTabActivationParams,
  type StructuredChatTabActivationOptions
} from './structured-agent-session-host-navigation'

export function findStructuredAgentSessionTab(
  unifiedTabsByWorktree: Readonly<Record<string, readonly Tab[]>>,
  args: { workspaceId: string; sessionId: string; target?: RuntimeClientTarget }
): Tab | null {
  return (
    unifiedTabsByWorktree[args.workspaceId]?.find(
      (candidate) =>
        candidate.worktreeId === args.workspaceId &&
        candidate.contentType === 'agent-session' &&
        candidate.entityId === args.sessionId &&
        (!args.target ||
          structuredAgentSessionOwnerForTab(useAppStore.getState(), candidate) ===
            executionHostIdForStructuredTarget(args.target))
    ) ?? null
  )
}

export function activateStructuredAgentSessionTab(args: {
  worktreeId: string
  tabId: string
  sessionId?: string
  target?: RuntimeClientTarget
  current?: () => boolean
  expectedEnvironmentRuntimeId?: string
  /** Rim-flash the chat's pane, as locating a terminal pane flashes it. */
  flashPane?: boolean
}): boolean {
  if (args.current?.() === false) {
    return false
  }
  const state = useAppStore.getState()
  const tab = (state.unifiedTabsByWorktree[args.worktreeId] ?? []).find(
    (candidate) =>
      candidate.id === args.tabId &&
      (!args.sessionId || candidate.entityId === args.sessionId) &&
      candidate.contentType === 'agent-session' &&
      (!args.target ||
        structuredAgentSessionOwnerForTab(state, candidate) ===
          executionHostIdForStructuredTarget(args.target))
  )
  if (!tab) {
    return false
  }
  state.focusGroup(args.worktreeId, tab.groupId)
  state.activateTab(tab.id, { worktreeId: args.worktreeId })
  state.setActiveTabType('agent-session', args.worktreeId)
  requestNativeChatComposerFocus(tab.id)
  void activateStructuredAgentSessionTabOnOwner(args.worktreeId, tab.entityId, args.target, {
    shownHere: true,
    current: args.current,
    expectedEnvironmentRuntimeId: args.expectedEnvironmentRuntimeId
  }).catch(() => undefined)
  if (args.flashPane) {
    flashChatPaneRim(tab.id)
  }
  return true
}

/** The chat's host keeps this client's tab selection; every local activation must reach it.
 *  `shownHere`: this window already activated the tab. */
export function activateStructuredAgentSessionTabOnOwner(
  worktreeId: string,
  sessionId: string,
  target?: RuntimeClientTarget,
  options?: StructuredChatTabActivationOptions & {
    current?: () => boolean
    expectedEnvironmentRuntimeId?: string
  }
): Promise<void> {
  if (options?.current?.() === false) {
    return Promise.resolve()
  }
  const environmentId = runtimeEnvironmentIdOrLocalUnlessTwin(useAppStore.getState(), worktreeId)
  const owner = target ?? runtimeTargetForOwnerEnvironment(environmentId)
  const params = structuredChatTabActivationParams(
    toRuntimeWorktreeSelector(worktreeId),
    sessionId,
    owner,
    options
  )
  // Search-owned activations retain their runtime until the main queue sends the request.
  const activation =
    options?.current || options?.expectedEnvironmentRuntimeId
      ? callRuntimeRpc(owner, 'session.tabs.activate', params, {
          expectedEnvironmentRuntimeId: options.expectedEnvironmentRuntimeId,
          beforeSend: () => {
            if (options.current?.() === false) {
              throw new Error('structured_session_host_changed')
            }
          }
        })
      : callRuntimeRpc(owner, 'session.tabs.activate', params)
  void activation.catch((error: unknown) => {
    if (options?.current?.() !== false) {
      console.warn('[native-chat] could not activate session on host', error)
    }
  })
  return activation.then(() => undefined)
}

export function activateStructuredAgentSessionById(args: {
  worktreeId: string
  sessionId: string
  target?: RuntimeClientTarget
  current?: () => boolean
  expectedEnvironmentRuntimeId?: string
}): boolean {
  const tab = findStructuredAgentSessionTab(useAppStore.getState().unifiedTabsByWorktree, {
    workspaceId: args.worktreeId,
    sessionId: args.sessionId,
    target: args.target
  })
  return tab
    ? activateStructuredAgentSessionTab({
        worktreeId: args.worktreeId,
        tabId: tab.id,
        target: args.target,
        current: args.current,
        expectedEnvironmentRuntimeId: args.expectedEnvironmentRuntimeId
      })
    : false
}
