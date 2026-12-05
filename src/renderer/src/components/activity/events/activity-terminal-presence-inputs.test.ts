import { expect, it } from 'vitest'
import { acceptedAgentStatuses } from '@/store/slices/agent-status/status-ownership/accepted-agent-statuses'
import type { AgentStatusEntry } from '../../../../../shared/agent-status/contracts/agent-status-types'
import {
  runtimeEnvironmentStatusFromSnapshot,
  type RuntimeHostStatusSnapshot
} from '../../../../../shared/remote-runtime/host-status/runtime-host-status'
import { toRemoteRuntimePtyId } from '../../../../../shared/remote-runtime/remote-runtime-pty-id'
import type { TerminalLayoutSnapshot } from '../../../../../shared/workspace-layout/terminal-tab-types'
import {
  selectActivityTerminalPresenceInputs,
  type ActivityTerminalPresenceSource
} from './activity-terminal-presence-inputs'

const LEAF = '11111111-1111-4111-8111-111111111111'

function layout(ptyId: string): TerminalLayoutSnapshot {
  return {
    root: { type: 'leaf', leafId: LEAF },
    activeLeafId: LEAF,
    expandedLeafId: null,
    ptyIdsByLeafId: { [LEAF]: ptyId }
  }
}

function row(tabId: string, overrides: Partial<AgentStatusEntry> = {}): [string, AgentStatusEntry] {
  const paneKey = `${tabId}:${LEAF}`
  return [
    paneKey,
    {
      paneKey,
      state: 'done',
      agentType: 'claude',
      prompt: '',
      updatedAt: 1,
      stateStartedAt: 1,
      stateHistory: [],
      ...overrides
    }
  ]
}

function source(
  overrides: Partial<ActivityTerminalPresenceSource> = {}
): ActivityTerminalPresenceSource {
  return {
    paneForegroundAgentByPaneKey: {},
    runtimePaneTitlesByTabId: { remote: { 0: 'topic' }, local: { 0: 'zsh' }, working: { 0: 'x' } },
    terminalLayoutsByTabId: {
      remote: layout(toRemoteRuntimePtyId('term_1', 'env-1')),
      local: layout('pty-local-1'),
      working: layout(toRemoteRuntimePtyId('term_2', 'env-1')),
      unnamed: layout(toRemoteRuntimePtyId('term_3', 'env-1'))
    },
    runtimeStatusByEnvironmentId: new Map(),
    agentStatusByPaneKey: acceptedAgentStatuses([
      row('remote'),
      row('local'),
      row('working', { state: 'working' }),
      row('unnamed', { agentType: undefined })
    ]),
    ...overrides
  }
}

function hostContact(
  overrides: Partial<RuntimeHostStatusSnapshot>
): ActivityTerminalPresenceSource {
  return source({
    runtimeStatusByEnvironmentId: new Map([
      [
        'env-1',
        runtimeEnvironmentStatusFromSnapshot({
          environmentId: 'env-1',
          pairingRevision: 1,
          sequence: 1,
          checkedAt: 1,
          status: null,
          verification: 'unavailable',
          transport: 'ready',
          ...overrides
        })
      ]
    ])
  })
}

it('carries layouts and titles only for tabs with a settled row on a remote-runtime PTY', () => {
  const inputs = selectActivityTerminalPresenceInputs(source())
  expect(Object.keys(inputs.terminalLayoutsByTabId)).toEqual(['remote'])
  expect(Object.keys(inputs.runtimePaneTitlesByTabId)).toEqual(['remote'])
})

it('keeps its identity through layout and title writes of tabs it does not carry', () => {
  const before = source()
  const first = selectActivityTerminalPresenceInputs(before)
  const after = source({
    terminalLayoutsByTabId: { ...before.terminalLayoutsByTabId, local: layout('pty-local-2') },
    runtimePaneTitlesByTabId: { ...before.runtimePaneTitlesByTabId, local: { 0: 'bash' } }
  })
  expect(selectActivityTerminalPresenceInputs(after)).toBe(first)
})

it('changes when a carried tab gets a new title or loses its remote binding', () => {
  const before = source()
  const first = selectActivityTerminalPresenceInputs(before)
  const retitled = selectActivityTerminalPresenceInputs(
    source({
      runtimePaneTitlesByTabId: { ...before.runtimePaneTitlesByTabId, remote: { 0: 'zsh' } }
    })
  )
  expect(retitled).not.toBe(first)
  const unbound = selectActivityTerminalPresenceInputs(
    source({
      terminalLayoutsByTabId: { ...before.terminalLayoutsByTabId, remote: layout('pty-1') }
    })
  )
  expect(Object.keys(unbound.terminalLayoutsByTabId)).toEqual([])
})

it.each([
  ['refuses this client', { verification: 'blocked' }],
  ['is retired', { retired: true }],
  ['has lost its transport', { transport: 'disconnected' }]
] as const)('drops a tab once its host %s', (_name, contact) => {
  expect(
    Object.keys(selectActivityTerminalPresenceInputs(hostContact(contact)).terminalLayoutsByTabId)
  ).toEqual([])
})

it.each([
  ['is reconnecting', { transport: 'connecting' }],
  ['is probing again', { verification: 'checking' }]
] as const)('keeps a tab while its host %s', (_name, contact) => {
  expect(
    Object.keys(selectActivityTerminalPresenceInputs(hostContact(contact)).terminalLayoutsByTabId)
  ).toEqual(['remote'])
})
