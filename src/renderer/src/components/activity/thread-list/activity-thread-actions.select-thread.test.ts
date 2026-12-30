// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { acceptedAgentStatuses } from '@/store/slices/agent-status/status-ownership/accepted-agent-statuses'
import { isAgentSubjectUnread } from '@/attention/agent-attention-acknowledgement'
import { readAgentAttentionTurnRecords } from '@/attention/agent-auto-ack-surfaces'
import { FOCUS_TERMINAL_PANE_EVENT, type FocusTerminalPaneDetail } from '@/constants/terminal'
import { handleFocusTerminalPaneDetail } from '@/components/terminal-pane/input/focus/focus-terminal-pane-event'
import { makePaneKey, parsePaneKey } from '../../../../../shared/workspace-layout/stable-pane-id'
import type { AgentStatusEntry } from '../../../../../shared/agent-status/contracts/agent-status-types'
import type { TerminalTab } from '../../../../../shared/workspace-layout/terminal-tab-types'
import type { Worktree } from '../../../../../shared/worktree/types'
import type { AgentPaneThread } from '../threads/activity-thread-types'

const BASE_NOW = 1_700_000_000_000

function makeWorktree(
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

function makeTerminalTab(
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

function makeStatusEntry(
  paneKey: string,
  overrides: Partial<AgentStatusEntry> = {}
): AgentStatusEntry {
  return {
    state: 'working',
    prompt: `prompt for ${paneKey}`,
    updatedAt: BASE_NOW - 1_000,
    stateStartedAt: BASE_NOW - 2_000,
    agentType: 'claude',
    paneKey,
    terminalTitle: 'claude',
    stateHistory: [],
    ...overrides
  }
}
import { createActivityThreadActions } from './activity-thread-actions'

vi.mock('@/store', async () => {
  const { createTestStore } = await import('@/store/testing/app-store-test-fixture')
  return { useAppStore: createTestStore() }
})
vi.mock('@/lib/workspace/activation/worktree-activation', () => ({
  activateAndRevealWorkspace: () => true,
  activateAndRevealWorkspaceWithOutcome: () => ({ opened: {} })
}))
vi.mock('@/lib/agent-session/structured-agent-session-tab-activation', () => ({
  activateStructuredAgentSessionTab: () => false,
  activateStructuredAgentSessionById: () => false
}))

const PANE = makePaneKey('tab-A', '11111111-1111-4111-8111-111111111111')
const parsedPane = parsePaneKey(PANE)
if (!parsedPane) {
  throw new Error('fixture pane key must parse')
}
const LEAF = parsedPane.leafId
const tab = makeTerminalTab('tab-A', 'wt-1', 'A')
const worktree = makeWorktree('wt-1', 'repo-1', 'feature')
const thread: AgentPaneThread = {
  paneKey: PANE,
  paneTitle: 'A',
  worktree,
  repo: null,
  tab,
  agentType: 'claude',
  currentAgentState: null,
  currentAgentEntry: null,
  responsePreview: '',
  latestTimestamp: 5_000,
  latestEvent: null,
  events: [],
  unread: true
}

beforeEach(() => {
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { notifications: { dismiss: () => undefined } }
  })
  useAppStore.setState({
    tabsByWorktree: { [worktree.id]: [tab] },
    activeWorktreeId: worktree.id,
    agentStatusByPaneKey: acceptedAgentStatuses([
      [
        PANE,
        makeStatusEntry(PANE, {
          state: 'done',
          prompt: 'go',
          updatedAt: 5_000,
          stateStartedAt: 5_000
        })
      ]
    ]),
    acknowledgedAgentsByPaneKey: {}
  })
})

afterEach(() => vi.restoreAllMocks())

const unread = (): boolean =>
  isAgentSubjectUnread(readAgentAttentionTurnRecords(useAppStore.getState()), PANE)

it('acks the finished turn of a row whose tab is already on screen when the row is clicked', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(7_000)
  const focusDetail = new Promise<FocusTerminalPaneDetail>((resolve) => {
    window.addEventListener(
      FOCUS_TERMINAL_PANE_EVENT,
      (event) => {
        if (event instanceof CustomEvent) {
          resolve(event.detail)
        }
      },
      { once: true }
    )
  })
  const { selectThread } = createActivityThreadActions({
    getMarkAllReadThreads: () => [],
    acknowledgeAgents: () => undefined,
    unacknowledgeAgents: () => undefined
  })
  expect(unread()).toBe(true)

  selectThread(thread)
  handleFocusTerminalPaneDetail(await focusDetail, {
    tabId: tab.id,
    manager: {
      getNumericIdForLeaf: () => 1,
      getPanes: () => [{ id: 1, leafId: LEAF, container: document.createElement('div') }],
      setActivePane: () => undefined
    },
    acknowledgeAgents: (paneKeys) => useAppStore.getState().acknowledgeAgents(paneKeys),
    surfaceStaleAgentRow: () => undefined,
    expandedPaneIdRef: { current: null as number | null },
    toggleExpandPane: vi.fn(),
    persistLayoutSnapshot: vi.fn()
  })

  expect(unread()).toBe(false)
  expect(useAppStore.getState().acknowledgedAgentsByPaneKey[PANE]).toBe(7_000)
})
