// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { acceptedAgentStatuses } from '@/store/slices/agent-status/status-ownership/accepted-agent-statuses'
import { isAgentSubjectUnread } from './agent-attention-acknowledgement'
import { subscribeAutoAckPresenceSignals } from './agent-auto-ack-presence'
import { readAgentAttentionTurnRecords } from './agent-auto-ack-surfaces'
import { startOnScreenAttentionScan } from './on-screen-attention-scan'
import { makeUnifiedTab } from '@/store/slices/tabs/tab-group.test-fixture'
import type { Tab } from '../../../shared/workspace-layout/tab-groups/tab-types'
import type {
  TerminalLayoutSnapshot,
  TerminalTab
} from '../../../shared/workspace-layout/terminal-tab-types'
import { makePaneKey } from '../../../shared/workspace-layout/stable-pane-id'

vi.mock('@/store', async () => {
  const { createTestStore } = await import('@/store/testing/app-store-test-fixture')
  return { useAppStore: createTestStore() }
})

const LEAF = '11111111-1111-4111-8111-111111111111'
const AGENT_PANE = makePaneKey('tab-A', LEAF)
const OTHER_PANE = makePaneKey('tab-B', LEAF)
const route = (tabId: string) => ({ tabId, worktreeId: 'wt-1' })

function tab(id: string): TerminalTab {
  return {
    id,
    ptyId: `pty-${id}`,
    worktreeId: 'wt-1',
    title: id,
    customTitle: null,
    color: null,
    sortOrder: 0,
    createdAt: 1
  }
}

function terminalTab(id: string): Tab {
  return makeUnifiedTab({
    id: `unified-${id}`,
    entityId: id,
    worktreeId: 'wt-1',
    groupId: 'group-1',
    label: id,
    createdAt: 1
  })
}

function showTab(id: string): void {
  useAppStore.setState((s) => ({
    activeTabId: id,
    groupsByWorktree: {
      ...s.groupsByWorktree,
      'wt-1': [{ ...s.groupsByWorktree['wt-1'][0], activeTabId: `unified-${id}` }]
    }
  }))
}

function finishTurn(paneKey: string, tabId: string, at: number): void {
  vi.spyOn(Date, 'now').mockReturnValue(at - 1_000)
  useAppStore
    .getState()
    .setAgentStatus(
      paneKey,
      { state: 'working', prompt: 'go', agentType: 'claude' },
      undefined,
      { updatedAt: at - 1_000, stateStartedAt: at - 1_000 },
      route(tabId)
    )
  vi.spyOn(Date, 'now').mockReturnValue(at)
  useAppStore
    .getState()
    .setAgentStatus(
      paneKey,
      { state: 'done', prompt: 'go', agentType: 'claude', lastAssistantMessage: 'ok' },
      undefined,
      { updatedAt: at, stateStartedAt: at, turnEndedAt: at },
      route(tabId)
    )
}

const unread = (): boolean =>
  isAgentSubjectUnread(readAgentAttentionTurnRecords(useAppStore.getState()), AGENT_PANE)
const ackStamp = (): number | undefined =>
  useAppStore.getState().acknowledgedAgentsByPaneKey[AGENT_PANE]

let focused = true
let stopScan: (() => void) | null = null
let reportInput: () => void = () => undefined

function startScan(readDesktopAway: (() => Promise<boolean | undefined>) | null): void {
  stopScan?.()
  stopScan = startOnScreenAttentionScan(useAppStore, {
    readDesktopAway,
    subscribeStructuredViews: () => () => undefined,
    subscribePresenceSignals: (onRescan, onInput) => {
      reportInput = onInput
      const stop = subscribeAutoAckPresenceSignals(onRescan, onInput)
      return stop
    }
  })
}

const settle = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

beforeEach(() => {
  focused = true
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused)
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { notifications: { dismiss: () => undefined } }
  })
  const layout: TerminalLayoutSnapshot = {
    root: { type: 'leaf', leafId: LEAF },
    activeLeafId: LEAF,
    expandedLeafId: null
  }
  useAppStore.setState({
    tabsByWorktree: { 'wt-1': [tab('tab-A'), tab('tab-B')] },
    unifiedTabsByWorktree: { 'wt-1': [terminalTab('tab-A'), terminalTab('tab-B')] },
    groupsByWorktree: {
      'wt-1': [{ id: 'group-1', worktreeId: 'wt-1', activeTabId: 'unified-tab-A', tabOrder: [] }]
    },
    activeGroupIdByWorktree: { 'wt-1': 'group-1' },
    layoutByWorktree: {},
    activeView: 'terminal',
    activeWorktreeId: 'wt-1',
    activeTabId: 'tab-A',
    terminalLayoutsByTabId: { 'tab-A': layout, 'tab-B': layout },
    ptyIdsByTabId: { 'tab-A': ['pty-tab-A'], 'tab-B': ['pty-tab-B'] },
    refreshGitHubForWorktreeIfStale: () => undefined,
    agentStatusByPaneKey: acceptedAgentStatuses([]),
    acknowledgedAgentsByPaneKey: {},
    unreadAgentCompletionPanes: {},
    manuallyUnreadTurnsByPaneKey: {}
  })
  startScan(null)
})

afterEach(() => {
  stopScan?.()
  vi.restoreAllMocks()
})

it('keeps a turn that finishes on an unchanged, focused screen unread', () => {
  finishTurn(AGENT_PANE, 'tab-A', 5_000)
  expect(unread()).toBe(true)
  expect(ackStamp()).toBeUndefined()
})

it('does not ack the held turn on a later passive store change', () => {
  finishTurn(AGENT_PANE, 'tab-A', 5_000)
  finishTurn(OTHER_PANE, 'tab-B', 6_000)
  expect(unread()).toBe(true)
  expect(ackStamp()).toBeUndefined()
})

it('acks the held turn when the user leaves the tab and comes back', () => {
  finishTurn(AGENT_PANE, 'tab-A', 5_000)
  expect(unread()).toBe(true)
  showTab('tab-B')
  expect(unread()).toBe(true)
  vi.spyOn(Date, 'now').mockReturnValue(7_000)
  showTab('tab-A')
  expect(unread()).toBe(false)
  expect(ackStamp()).toBe(7_000)
})

it('acks the held turn when the screen is read again after the window was blurred', () => {
  finishTurn(AGENT_PANE, 'tab-A', 5_000)
  expect(unread()).toBe(true)
  focused = false
  finishTurn(OTHER_PANE, 'tab-B', 6_000)
  expect(unread()).toBe(true)
  focused = true
  finishTurn(OTHER_PANE, 'tab-B', 8_000)
  expect(unread()).toBe(false)
  expect(ackStamp()).toBe(7_000)
})

it('acks the held turn on a forced scan of the unchanged screen', () => {
  finishTurn(AGENT_PANE, 'tab-A', 5_000)
  expect(unread()).toBe(true)
  vi.spyOn(Date, 'now').mockReturnValue(7_000)
  window.dispatchEvent(new Event('focus'))
  expect(unread()).toBe(false)
  expect(ackStamp()).toBe(7_000)
})

it('keeps a finish that parked behind the presence gate unread when the first input after idle arrives', async () => {
  startScan(async () => true)
  finishTurn(AGENT_PANE, 'tab-A', 5_000)
  await settle()
  expect(unread()).toBe(true)
  reportInput()
  expect(unread()).toBe(true)
  showTab('tab-B')
  vi.spyOn(Date, 'now').mockReturnValue(7_000)
  showTab('tab-A')
  expect(unread()).toBe(false)
  expect(ackStamp()).toBe(7_000)
})

it('keeps a parked finish unread when the desktop turns out to be present, then acks a parked arrival', async () => {
  startScan(async () => false)
  finishTurn(AGENT_PANE, 'tab-A', 5_000)
  await settle()
  expect(unread()).toBe(true)
  showTab('tab-B')
  vi.spyOn(Date, 'now').mockReturnValue(7_000)
  showTab('tab-A')
  await settle()
  expect(unread()).toBe(false)
  expect(ackStamp()).toBe(7_000)
})
