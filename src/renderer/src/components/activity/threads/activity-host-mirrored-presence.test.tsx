// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { acceptedAgentStatuses } from '@/store/slices/agent-status/status-ownership/accepted-agent-statuses'
import type { AgentStatusEntry } from '../../../../../shared/agent-status/contracts/agent-status-types'
import { makePaneKey } from '../../../../../shared/workspace-layout/stable-pane-id'
import { toWebTerminalSurfaceTabId } from '../../../../../shared/workspace-layout/terminal-surface-id'
import { activityThreadStatusId } from './activity-thread-presentation'
import {
  BASE_NOW,
  REMOTE_ENV_ID,
  REMOTE_HOST_ID,
  makeRepo,
  makeTerminalTab,
  makeWorktree
} from './activity-thread-projection.test-fixture'
import { useAgentPaneThreads } from './use-agent-pane-threads'

vi.mock('@/store', async () => {
  const { createTestStore } = await import('@/store/testing/app-store-test-fixture')
  return { useAppStore: createTestStore() }
})
vi.mock('@/runtime/native-chat/requests/structured-agent-session-subscriptions', () => ({
  subscribeStructuredAgentSessionStatus: async () => ({ unsubscribe: () => undefined })
}))

const LEAF_ID = '11111111-1111-4111-8111-111111111111'
const MIRROR_TAB_ID = toWebTerminalSurfaceTabId('host-tab-1')
const MIRROR_PANE_KEY = makePaneKey(MIRROR_TAB_ID, LEAF_ID)

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

type Seed = {
  entry?: Partial<AgentStatusEntry>
  livePty?: boolean
  mirrored?: boolean
}

/** A paired host's finished turn on a mirror tab; returns the row's [status, unread] before and after it is read. */
function finishedMirroredRow(seed: Seed): { unread: [string, boolean]; read: [string, boolean] } {
  vi.spyOn(Date, 'now').mockReturnValue(BASE_NOW)
  const repo = makeRepo('repo-1', 'Repo', REMOTE_HOST_ID)
  const worktree = makeWorktree('wt-1', 'repo-1', 'feature', { hostId: REMOTE_HOST_ID })
  const tab = makeTerminalTab(MIRROR_TAB_ID, worktree.id, 'Terminal')
  const entry: AgentStatusEntry = {
    paneKey: MIRROR_PANE_KEY,
    state: 'done',
    agentType: 'claude',
    prompt: 'do the thing',
    updatedAt: BASE_NOW - 60_000,
    stateStartedAt: BASE_NOW - 60_000,
    stateHistory: [],
    connectionId: REMOTE_ENV_ID,
    worktreeId: worktree.id,
    tabId: tab.id,
    ...(seed.mirrored === false ? {} : { mirroredEvidenceReceivedAt: BASE_NOW - 60_000 }),
    ...seed.entry
  }
  useAppStore.setState({
    repos: [repo],
    worktreesByRepo: { [repo.id]: [worktree] },
    tabsByWorktree: { [worktree.id]: [tab] },
    unifiedTabsByWorktree: {
      [worktree.id]: [
        {
          id: `unified-${tab.id}`,
          entityId: tab.id,
          contentType: 'terminal',
          executionHostId: REMOTE_HOST_ID,
          worktreeId: worktree.id,
          groupId: 'group-1',
          label: tab.title,
          customLabel: null,
          color: null,
          createdAt: tab.createdAt,
          sortOrder: 0
        }
      ]
    },
    terminalLayoutsByTabId: {
      [tab.id]: {
        root: { type: 'leaf', leafId: LEAF_ID },
        activeLeafId: LEAF_ID,
        expandedLeafId: null
      }
    },
    ptyIdsByTabId: seed.livePty === false ? {} : { [tab.id]: [tab.ptyId!] },
    paneForegroundAgentByPaneKey: {},
    agentStatusByPaneKey: acceptedAgentStatuses([[MIRROR_PANE_KEY, entry]]),
    migrationUnsupportedByPtyId: {},
    acknowledgedAgentsByPaneKey: {},
    activityClearedAtByPaneKey: {},
    runtimeAgentOrchestrationByPaneKey: {},
    agentsVisibleHostIds: null,
    agentsFilterRepoIds: []
  })
  const activity = renderHook(() =>
    useAgentPaneThreads({
      query: '',
      readFilter: 'all',
      groupBy: 'none',
      selectedPaneKey: null,
      showChildAgents: false
    })
  )
  const row = (): [string, boolean] => {
    const thread = activity.result.current.visibleThreads[0]
    return [thread ? activityThreadStatusId(thread) : 'no row', thread?.unread ?? false]
  }
  const unread = row()
  act(() => useAppStore.getState().acknowledgeAgents([MIRROR_PANE_KEY]))
  return { unread, read: row() }
}

it.each([
  ['an attested launch', { launchAttested: true, terminalTitle: '✳ Claude Code' }],
  ['an attested launch with no title', { launchAttested: true }],
  ['an agent title without attestation', { launchAttested: false, terminalTitle: '✳ Claude Code' }]
] as const)('a host-mirrored finished turn reads Idle once read, from %s', (_name, entry) => {
  // Unread, the finished turn stays Done; read, the live agent shows Idle instead of Done forever.
  expect(finishedMirroredRow({ entry })).toEqual({
    unread: ['done', true],
    read: ['idle', false]
  })
})

it.each([
  ['a shell title', { launchAttested: false, terminalTitle: 'zsh' }],
  [
    'a shell title over a lingering attested launch',
    { launchAttested: true, terminalTitle: 'zsh' }
  ],
  ['a management title', { launchAttested: false, terminalTitle: 'claude agents' }],
  ['no identity at all', { launchAttested: false }],
  ['a sleeping pane', { launchAttested: true, paneSleep: { ptyId: 'pty-sleeping' } }],
  ['a restored unconfirmed row', { launchAttested: true, restoredUnconfirmed: true }],
  [
    'a receipt older than the status window',
    { launchAttested: true, mirroredEvidenceReceivedAt: 1 }
  ]
] as const)('a host-mirrored finished turn stays Done with %s', (_name, entry) => {
  expect(finishedMirroredRow({ entry }).read).toEqual(['done', false])
})

it('a host-mirrored finished turn stays Done without a live PTY', () => {
  expect(
    finishedMirroredRow({
      entry: { launchAttested: true, terminalTitle: '✳ Claude Code' },
      livePty: false
    }).read
  ).toEqual(['done', false])
})

it('a finished turn this client wrote itself is not made Idle by host evidence', () => {
  expect(
    finishedMirroredRow({
      entry: { launchAttested: true, terminalTitle: '✳ Claude Code' },
      mirrored: false
    }).read
  ).toEqual(['done', false])
})
