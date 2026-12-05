import { act, renderHook } from '@testing-library/react'
import { vi } from 'vitest'
import { useAppStore } from '@/store'
import { acceptedAgentStatuses } from '@/store/slices/agent-status/status-ownership/accepted-agent-statuses'
import {
  markRendererOwnedAgentStatusWrite,
  registerRendererOwnedAgentStatusPane,
  resolveRendererOwnedAgentStatusTiming
} from '@/components/terminal-pane/agent-status/renderer-owned-agent-status-registry'
import { applyWebSessionTabsSnapshot } from '@/runtime/web-session-tabs-sync/snapshots/snapshot-api'
import { resetWebSessionTabsSyncTestState } from '@/runtime/web-session-tabs-sync/testing/web-session-tabs-sync.test-fixture'
import type { RuntimeHostStatusSnapshot } from '../../../../../shared/remote-runtime/host-status/runtime-host-status'
import { runtimeEnvironmentStatusFromSnapshot } from '../../../../../shared/remote-runtime/host-status/runtime-host-status'
import type { AgentStatusPayload } from '@/store/slices/agent-status/contracts/agent-status-contract'
import type { AgentStatusEntry } from '../../../../../shared/agent-status/contracts/agent-status-types'
import type {
  RuntimeMobileSessionTerminalClientTab,
  RuntimeMobileSessionTerminalTab
} from '../../../../../shared/remote-runtime/session-graph/runtime-mobile-session-tab-contracts'
import type { RuntimeMobileSessionTabsResult } from '../../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { makePaneKey } from '../../../../../shared/workspace-layout/stable-pane-id'
import { toWebTerminalSurfaceTabId } from '../../../../../shared/workspace-layout/terminal-surface-id'
import { activityThreadStatusId } from './activity-thread-presentation'
import {
  BASE_NOW,
  REMOTE_ENV_ID,
  REMOTE_HOST_ID,
  makeRepo,
  makeWorktree
} from './activity-thread-projection.test-fixture'
import { useAgentPaneThreads } from './use-agent-pane-threads'

export const WORKTREE_ID = 'repo-1::/worktree'
export const LEAF_ID = '11111111-1111-4111-8111-111111111111'
export const HOST_TAB_ID = 'host-tab-1'
export const MIRROR_TAB_ID = toWebTerminalSurfaceTabId(HOST_TAB_ID)
export const MIRROR_PANE_KEY = makePaneKey(MIRROR_TAB_ID, LEAF_ID)
/** Free-text topic a real Claude session sets as its terminal title; names no agent. */
export const TOPIC_TITLE = 'Oce plugin Node version issue'

export type RowReading = [status: string, unread: boolean]

export function hostRow(overrides: Partial<AgentStatusEntry> = {}): AgentStatusEntry {
  return {
    paneKey: `${HOST_TAB_ID}:${LEAF_ID}`,
    state: 'done',
    agentType: 'claude',
    prompt: 'do the thing',
    updatedAt: BASE_NOW - 60_000,
    stateStartedAt: BASE_NOW - 60_000,
    stateHistory: [],
    worktreeId: WORKTREE_ID,
    terminalTitle: TOPIC_TITLE,
    ...overrides
  }
}

type SurfaceOverrides = {
  title?: string
  launchAttested?: boolean
  agentStatus?: AgentStatusEntry | null
}

function surfaceFields(overrides: SurfaceOverrides): RuntimeMobileSessionTerminalTab {
  return {
    type: 'terminal',
    id: `${HOST_TAB_ID}::${LEAF_ID}`,
    title: TOPIC_TITLE,
    parentTabId: HOST_TAB_ID,
    leafId: LEAF_ID,
    isActive: true,
    agentStatus: hostRow(),
    ...overrides
  }
}

/** A terminal surface the host has bound to a live PTY. */
export function hostSurface(
  overrides: SurfaceOverrides = {}
): RuntimeMobileSessionTerminalClientTab {
  return { ...surfaceFields(overrides), status: 'ready', terminal: 'term_1' }
}

/** A surface the host publishes before it has a terminal handle for it. */
export function pendingHostSurface(): RuntimeMobileSessionTerminalClientTab {
  return { ...surfaceFields({}), status: 'pending-handle', terminal: null }
}

function frame(surface: RuntimeMobileSessionTerminalClientTab): RuntimeMobileSessionTabsResult {
  return {
    worktree: WORKTREE_ID,
    publicationEpoch: 'epoch-1',
    snapshotVersion: 1,
    activeGroupId: 'host-group-1',
    activeTabId: surface.id,
    activeTabType: 'terminal',
    tabs: [surface]
  }
}

export function resetRemoteRuntimeScenario(): void {
  resetWebSessionTabsSyncTestState()
  vi.spyOn(Date, 'now').mockReturnValue(BASE_NOW)
  const repo = makeRepo('repo-1', 'Repo', REMOTE_HOST_ID)
  const worktree = makeWorktree(WORKTREE_ID, 'repo-1', 'feature', { hostId: REMOTE_HOST_ID })
  useAppStore.setState({
    repos: [repo],
    worktreesByRepo: { [repo.id]: [worktree] },
    activeWorktreeId: WORKTREE_ID,
    tabsByWorktree: {},
    unifiedTabsByWorktree: {},
    terminalLayoutsByTabId: {},
    ptyIdsByTabId: {},
    paneForegroundAgentByPaneKey: {},
    agentStatusByPaneKey: acceptedAgentStatuses([]),
    agentConversationsByPaneKey: {},
    runtimeStatusByEnvironmentId: new Map(),
    recentlyClosedAgentStatusTabIds: {},
    migrationUnsupportedByPtyId: {},
    acknowledgedAgentsByPaneKey: {},
    activityClearedAtByPaneKey: {},
    runtimeAgentOrchestrationByPaneKey: {},
    agentsVisibleHostIds: null,
    agentsFilterRepoIds: []
  })
}

/** The paired host's contact state as the status owner records it. */
export function setHostContact(overrides: Partial<RuntimeHostStatusSnapshot>): void {
  const snapshot: RuntimeHostStatusSnapshot = {
    environmentId: REMOTE_ENV_ID,
    pairingRevision: 1,
    sequence: 1,
    checkedAt: BASE_NOW,
    status: null,
    verification: 'unavailable',
    transport: 'ready',
    ...overrides
  }
  act(() =>
    useAppStore.setState({
      runtimeStatusByEnvironmentId: new Map([
        [REMOTE_ENV_ID, runtimeEnvironmentStatusFromSnapshot(snapshot)]
      ])
    })
  )
}

/** One paired-host frame through the real session mirror, written to the store as the subscription does. */
export function applyHostFrame(surface: RuntimeMobileSessionTerminalClientTab): void {
  act(() => {
    const state = useAppStore.getState()
    useAppStore.setState(
      applyWebSessionTabsSnapshot(state, frame(surface), REMOTE_ENV_ID, Date.now())
    )
  })
}

/** The write this client's own terminal pane makes from its bytes, through the store action it uses. */
export function writeClientOwnedStatus(
  payload: Partial<AgentStatusPayload>,
  title: string
): () => void {
  const release = registerRendererOwnedAgentStatusPane(MIRROR_PANE_KEY, REMOTE_ENV_ID)
  act(() => {
    const state = useAppStore.getState()
    markRendererOwnedAgentStatusWrite(MIRROR_PANE_KEY)
    const timing = resolveRendererOwnedAgentStatusTiming(
      state.agentStatusByPaneKey.get(MIRROR_PANE_KEY)
    )
    const status: AgentStatusPayload = {
      state: 'done',
      prompt: '',
      agentType: 'claude',
      ...payload
    }
    state.setAgentStatus(MIRROR_PANE_KEY, status, title, timing, {
      tabId: MIRROR_TAB_ID,
      worktreeId: WORKTREE_ID,
      connectionId: REMOTE_ENV_ID
    })
  })
  return release
}

export function mountActivity(): {
  read: () => RowReading
  acknowledge: (paneKey?: string) => void
} {
  const activity = renderHook(() =>
    useAgentPaneThreads({
      query: '',
      readFilter: 'all',
      groupBy: 'none',
      selectedPaneKey: null,
      showChildAgents: false
    })
  )
  return {
    read: () => {
      const thread = activity.result.current.visibleThreads[0]
      return [thread ? activityThreadStatusId(thread) : 'no row', thread?.unread ?? false]
    },
    acknowledge: (paneKey = MIRROR_PANE_KEY) =>
      act(() => useAppStore.getState().acknowledgeAgents([paneKey]))
  }
}
