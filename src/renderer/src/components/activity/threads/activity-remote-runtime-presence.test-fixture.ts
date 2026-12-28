import { act, renderHook } from '@testing-library/react'
import { vi } from 'vitest'
import { useAppStore } from '@/store'
import { acceptedAgentStatuses } from '@/store/slices/agent-status/status-ownership/accepted-agent-statuses'
import {
  markRendererOwnedAgentStatusWrite,
  registerRendererOwnedAgentStatusPane,
  resolveRendererOwnedAgentStatusTiming
} from '@/lib/agent-status/ownership/renderer-owned-agent-status-registry'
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
import { useAgentPaneThreads } from './use-agent-pane-threads'
import {
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { TerminalTab } from '../../../../../shared/workspace-layout/terminal-tab-types'
import type { Worktree } from '../../../../../shared/worktree/types'

export const BASE_NOW = 1_700_000_000_000
export const REMOTE_ENV_ID = 'env-remote-1'
export const REMOTE_HOST_ID = toRuntimeExecutionHostId(REMOTE_ENV_ID)

export function makeRepo(id: string, displayName: string, executionHostId?: ExecutionHostId): Repo {
  return {
    id,
    path: `/repos/${id}`,
    displayName,
    badgeColor: '#6366f1',
    addedAt: BASE_NOW - 100_000,
    ...(executionHostId ? { executionHostId } : {})
  }
}

export function makeWorktree(
  id: string,
  repoId: string,
  displayName: string,
  overrides: Partial<Worktree> = {}
): Worktree {
  return {
    id,
    repoId,
    path: `/repos/${repoId}/${displayName}`,
    head: 'abc1234',
    branch: displayName,
    isBare: false,
    isMainWorktree: false,
    displayName,
    comment: '',
    linkedIssue: null,
    linkedPR: null,
    linkedLinearIssue: null,
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: BASE_NOW - 10_000,
    ...overrides
  }
}

export function makeTerminalTab(
  id: string,
  worktreeId: string,
  title: string,
  overrides: Partial<TerminalTab> = {}
): TerminalTab {
  return {
    id,
    ptyId: `pty-${id}`,
    worktreeId,
    title,
    customTitle: null,
    color: null,
    isPinned: false,
    sortOrder: 0,
    createdAt: BASE_NOW - 50_000,
    ...overrides
  }
}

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
