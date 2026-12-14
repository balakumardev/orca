// @vitest-environment happy-dom
import { act, cleanup } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { acceptedAgentStatuses } from '@/store/slices/agent-status/status-ownership/accepted-agent-statuses'
import { toRemoteRuntimePtyId } from '../../../../../shared/remote-runtime/remote-runtime-pty-id'
import {
  BASE_NOW,
  REMOTE_ENV_ID,
  REMOTE_HOST_ID,
  makeTerminalTab
} from './activity-thread-projection.test-fixture'
import {
  LEAF_ID,
  MIRROR_PANE_KEY,
  MIRROR_TAB_ID,
  TOPIC_TITLE,
  WORKTREE_ID,
  applyHostFrame,
  hostRow,
  hostSurface,
  mountActivity,
  pendingHostSurface,
  resetRemoteRuntimeScenario,
  setHostContact,
  writeClientOwnedStatus,
  type RowReading
} from './activity-remote-runtime-presence.test-fixture'

vi.mock('@/store', async () => {
  const { createTestStore } = await import('@/store/testing/app-store-test-fixture')
  const useAppStore = createTestStore()
  const subscribeKeys = (
    _keys: readonly PropertyKey[],
    listener: (state: unknown, previous: unknown) => void
  ) => useAppStore.subscribe(listener)
  return { useAppStore: Object.assign(useAppStore, { subscribeKeys }) }
})
vi.mock('@/runtime/native-chat/requests/structured-agent-session-subscriptions', () => ({
  subscribeStructuredAgentSessionStatus: async () => ({ unsubscribe: () => undefined })
}))

const MINUTE = 60_000

let releasePane: (() => void) | undefined

beforeEach(() => resetRemoteRuntimeScenario())
afterEach(() => {
  releasePane?.()
  releasePane = undefined
  cleanup()
  vi.restoreAllMocks()
})

/** The thread's reading before and after the finished turn is acknowledged, `later` ms after the finish. */
function readThenAcknowledge(later = 0): { unread: RowReading; read: RowReading } {
  const activity = mountActivity()
  const unread = activity.read()
  vi.spyOn(Date, 'now').mockReturnValue(BASE_NOW + later)
  activity.acknowledge()
  return { unread, read: activity.read() }
}

describe('a finished agent on a paired remote server', () => {
  it('reads Idle from the host row alone: no attestation, a topic-text title, never opened here', () => {
    applyHostFrame(hostSurface())
    // The unread finish stays Done; only once it is read does the live agent show Idle.
    expect(readThenAcknowledge()).toEqual({ unread: ['done', true], read: ['idle', false] })
  })

  it('reads Idle for a row this client wrote itself after opening the tab (host, client write, host)', () => {
    applyHostFrame(hostSurface())
    releasePane = writeClientOwnedStatus({}, TOPIC_TITLE)
    applyHostFrame(hostSurface())
    // The precondition that broke the stamp rule: the row is now client-owned and carries no receipt stamp.
    const row = useAppStore.getState().agentStatusByPaneKey.get(MIRROR_PANE_KEY)
    expect(row?.state).toBe('done')
    expect(row?.mirroredEvidenceReceivedAt).toBeUndefined()
    expect(readThenAcknowledge().read).toEqual(['idle', false])
  })

  it.each([
    ['31 minutes', 31 * MINUTE],
    ['3 hours', 3 * 60 * MINUTE]
  ])(
    'still reads Idle %s after the finish (a settled agent sends no new evidence)',
    (_name, later) => {
      applyHostFrame(hostSurface())
      expect(readThenAcknowledge(later).read).toEqual(['idle', false])
    }
  )

  it.each([
    ['at the finish', 0],
    ['31 minutes on', 31 * MINUTE],
    ['3 hours on', 3 * 60 * MINUTE]
  ])('an attested launch with an agent title reads Idle %s', (_name, later) => {
    applyHostFrame(
      hostSurface({
        launchAttested: true,
        agentStatus: hostRow({ terminalTitle: '✳ Claude Code' })
      })
    )
    expect(readThenAcknowledge(later).read).toEqual(['idle', false])
  })

  it.each([
    ['31 minutes', 31 * MINUTE],
    ['3 hours', 3 * 60 * MINUTE]
  ])('a client-owned row still reads Idle %s on', (_name, later) => {
    applyHostFrame(hostSurface())
    releasePane = writeClientOwnedStatus({}, TOPIC_TITLE)
    applyHostFrame(hostSurface())
    expect(readThenAcknowledge(later).read).toEqual(['idle', false])
  })

  it('reads Idle for a client-owned row that carries the host attestation and an agent title', () => {
    const attested = hostSurface({
      launchAttested: true,
      agentStatus: hostRow({ terminalTitle: '✳ Claude Code' })
    })
    applyHostFrame(attested)
    releasePane = writeClientOwnedStatus({}, '✳ Claude Code')
    applyHostFrame(attested)
    const row = useAppStore.getState().agentStatusByPaneKey.get(MIRROR_PANE_KEY)
    expect(row).toMatchObject({ launchAttested: true, terminalTitle: '✳ Claude Code' })
    expect(row?.mirroredEvidenceReceivedAt).toBeUndefined()
    expect(readThenAcknowledge().read).toEqual(['idle', false])
  })

  it('stays Done when the host reports a plain shell title (the agent quit)', () => {
    applyHostFrame(hostSurface({ agentStatus: hostRow({ terminalTitle: 'zsh' }) }))
    expect(readThenAcknowledge().read).toEqual(['done', false])
  })

  it.each([
    ['31 minutes', 31 * MINUTE],
    ['3 hours', 3 * 60 * MINUTE]
  ])('a host frame %s on takes over the lapsed client row and still reads Idle', (_name, later) => {
    applyHostFrame(hostSurface())
    releasePane = writeClientOwnedStatus({}, TOPIC_TITLE)
    applyHostFrame(hostSurface())
    vi.spyOn(Date, 'now').mockReturnValue(BASE_NOW + later)
    applyHostFrame(hostSurface())
    // The client's 30 minute fence lapsed, so the host's row replaced it and carries a fresh receipt.
    const row = useAppStore.getState().agentStatusByPaneKey.get(MIRROR_PANE_KEY)
    expect(row?.mirroredEvidenceReceivedAt).toBe(BASE_NOW + later)
    const activity = mountActivity()
    activity.acknowledge()
    expect(activity.read()).toEqual(['idle', false])
  })

  it('stays Done when the agent quits after the tab was opened (stale row title, shell tab title)', () => {
    applyHostFrame(hostSurface())
    releasePane = writeClientOwnedStatus({}, TOPIC_TITLE)
    applyHostFrame(hostSurface({ title: 'zsh' }))
    // The fenced client row keeps the title it was written under; only the tab's own title names the shell.
    expect(useAppStore.getState().agentStatusByPaneKey.get(MIRROR_PANE_KEY)?.terminalTitle).toBe(
      TOPIC_TITLE
    )
    expect(useAppStore.getState().tabsByWorktree[WORKTREE_ID]?.[0]?.title).toBe('zsh')
    expect(readThenAcknowledge().read).toEqual(['done', false])
  })

  it('stays Done when the client-owned row was written under a shell title', () => {
    applyHostFrame(hostSurface())
    releasePane = writeClientOwnedStatus({}, 'zsh')
    applyHostFrame(hostSurface())
    expect(readThenAcknowledge().read).toEqual(['done', false])
  })

  it('stays Done for a sleeping pane', () => {
    applyHostFrame(hostSurface({ agentStatus: hostRow({ paneSleep: { ptyId: 'term_1' } }) }))
    expect(readThenAcknowledge().read).toEqual(['done', false])
  })

  it('stays Done for a restored row the host could not confirm', () => {
    applyHostFrame(hostSurface({ agentStatus: hostRow({ restoredUnconfirmed: true }) }))
    expect(readThenAcknowledge().read).toEqual(['done', false])
  })

  it('stays Done when the finished row names no agent', () => {
    applyHostFrame(hostSurface({ agentStatus: hostRow({ agentType: undefined }) }))
    expect(readThenAcknowledge().read).toEqual(['done', false])
  })

  it('does not make a lapsed working row Idle: only a finished turn is settled', () => {
    applyHostFrame(
      hostSurface({ agentStatus: hostRow({ state: 'working', updatedAt: BASE_NOW - 40 * MINUTE }) })
    )
    expect(mountActivity().read()[0]).not.toBe('idle')
  })

  it('stays Done while the host has no live terminal for the pane yet', () => {
    applyHostFrame(pendingHostSurface())
    expect(readThenAcknowledge().read).toEqual(['done', false])
  })

  it.each([
    ['refuses this client', { verification: 'blocked', blockedReason: 'access-revoked' }],
    ['was retired', { retired: true }],
    ['has lost its transport', { transport: 'disconnected' }]
  ] as const)('stays Done once the host %s', (_name, contact) => {
    applyHostFrame(hostSurface())
    setHostContact(contact)
    expect(readThenAcknowledge().read).toEqual(['done', false])
  })

  it.each([
    ['is reconnecting', { transport: 'connecting' }],
    ['is probing again', { verification: 'checking' }]
  ] as const)('keeps reading Idle while the host %s', (_name, contact) => {
    applyHostFrame(hostSurface())
    setHostContact(contact)
    expect(readThenAcknowledge().read).toEqual(['idle', false])
  })

  it('reads Idle again when the host regains contact', () => {
    applyHostFrame(hostSurface())
    setHostContact({ transport: 'disconnected' })
    const activity = mountActivity()
    activity.acknowledge()
    expect(activity.read()).toEqual(['done', false])
    setHostContact({ transport: 'ready' })
    expect(activity.read()).toEqual(['idle', false])
  })

  it('leaves a working row working and a blocked row blocked', () => {
    applyHostFrame(hostSurface({ agentStatus: hostRow({ state: 'working' }) }))
    const working = mountActivity()
    expect(working.read()[0]).toBe('working')
    cleanup()
    applyHostFrame(
      hostSurface({ agentStatus: hostRow({ state: 'blocked', updatedAt: BASE_NOW - MINUTE / 2 }) })
    )
    expect(mountActivity().read()[0]).toBe('blocked')
  })
})

describe('a pane that is not on a remote runtime', () => {
  it('a local pane without a process read stays Done', () => {
    const tab = makeTerminalTab(MIRROR_TAB_ID, WORKTREE_ID, TOPIC_TITLE)
    useAppStore.setState({
      tabsByWorktree: { [WORKTREE_ID]: [tab] },
      terminalLayoutsByTabId: {
        [tab.id]: {
          root: { type: 'leaf', leafId: LEAF_ID },
          activeLeafId: LEAF_ID,
          expandedLeafId: null,
          ptyIdsByLeafId: { [LEAF_ID]: 'pty-local-1' }
        }
      },
      ptyIdsByTabId: { [tab.id]: ['pty-local-1'] },
      agentStatusByPaneKey: acceptedAgentStatuses([
        [MIRROR_PANE_KEY, hostRow({ paneKey: MIRROR_PANE_KEY, tabId: tab.id })]
      ])
    })
    expect(readThenAcknowledge().read).toEqual(['done', false])
  })

  it('a tab this client opened on a paired server reads Idle through its own remote PTY binding', () => {
    const ptyId = toRemoteRuntimePtyId('term_9', REMOTE_ENV_ID)
    const tab = makeTerminalTab('tab-opened-here', WORKTREE_ID, TOPIC_TITLE, { ptyId })
    const paneKey = `${tab.id}:${LEAF_ID}`
    useAppStore.setState({
      tabsByWorktree: { [WORKTREE_ID]: [tab] },
      unifiedTabsByWorktree: {
        [WORKTREE_ID]: [
          {
            id: `unified-${tab.id}`,
            entityId: tab.id,
            contentType: 'terminal',
            executionHostId: REMOTE_HOST_ID,
            worktreeId: WORKTREE_ID,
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
          expandedLeafId: null,
          ptyIdsByLeafId: { [LEAF_ID]: ptyId }
        }
      },
      ptyIdsByTabId: { [tab.id]: [ptyId] },
      agentStatusByPaneKey: acceptedAgentStatuses([
        [paneKey, hostRow({ paneKey, tabId: tab.id, connectionId: REMOTE_ENV_ID })]
      ])
    })
    const activity = mountActivity()
    expect(activity.read()).toEqual(['done', true])
    act(() => useAppStore.getState().acknowledgeAgents([paneKey]))
    expect(activity.read()).toEqual(['idle', false])
  })
})
