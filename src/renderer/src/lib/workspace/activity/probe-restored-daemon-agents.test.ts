import { describe, expect, it, vi } from 'vitest'
import { makePaneKey } from '#shared/workspace-layout/stable-pane-id'
import type { PaneForegroundAgentEntry } from '@/store/slices/agent-status/pane-authority/pane-foreground-agent'
import {
  probeRestoredDaemonTerminalAgents,
  type RestoredDaemonProbeState
} from './probe-restored-daemon-agents'

const LEAF_A = '11111111-1111-4111-8111-111111111111'
const LEAF_B = '22222222-2222-4222-8222-222222222222'
const LEAF_C = '33333333-3333-4333-8333-333333333333'

describe('probeRestoredDaemonTerminalAgents', () => {
  it('publishes process-read foreground agents for unmounted daemon PTYs and confirms wrapper/version names', async () => {
    const setPaneForegroundAgent = vi.fn()
    const paneA = makePaneKey('tab-a', LEAF_A)
    const paneB = makePaneKey('tab-b', LEAF_B)
    const paneC = makePaneKey('tab-c', LEAF_C)

    const liveState: RestoredDaemonProbeState & {
      setPaneForegroundAgent: typeof setPaneForegroundAgent
    } = {
      repos: [
        { id: 'local-repo', connectionId: undefined },
        { id: 'ssh-repo', connectionId: 'ssh-1' }
      ],
      tabsByWorktree: {
        'local-repo::/tmp/a': [{ id: 'tab-a', ptyId: 'pty-a' }],
        'local-repo::/tmp/b': [{ id: 'tab-b', ptyId: 'pty-b' }],
        'ssh-repo::/tmp/c': [{ id: 'tab-c', ptyId: 'pty-c' }]
      },
      ptyIdsByTabId: {
        'tab-a': ['pty-a'],
        'tab-b': ['pty-b'],
        'tab-c': ['pty-c']
      },
      terminalLayoutsByTabId: {
        'tab-a': {
          root: { type: 'leaf', leafId: LEAF_A },
          activeLeafId: LEAF_A,
          expandedLeafId: null,
          ptyIdsByLeafId: { [LEAF_A]: 'pty-a' }
        },
        'tab-b': {
          root: { type: 'leaf', leafId: LEAF_B },
          activeLeafId: LEAF_B,
          expandedLeafId: null,
          ptyIdsByLeafId: { [LEAF_B]: 'pty-b' }
        },
        'tab-c': {
          root: { type: 'leaf', leafId: LEAF_C },
          activeLeafId: LEAF_C,
          expandedLeafId: null,
          ptyIdsByLeafId: { [LEAF_C]: 'pty-c' }
        }
      },
      paneForegroundAgentByPaneKey: {},
      agentStatusByPaneKey: new Map(),
      setPaneForegroundAgent
    }

    const getForegroundProcess = vi.fn(async (ptyId: string) => {
      if (ptyId === 'pty-a') {
        return '2.1.336'
      }
      if (ptyId === 'pty-b') {
        return 'zsh'
      }
      return 'claude'
    })
    const confirmForegroundProcess = vi.fn(async (ptyId: string) =>
      ptyId === 'pty-a' ? 'claude' : null
    )

    await probeRestoredDaemonTerminalAgents(liveState, undefined, {
      getState: () => liveState,
      getForegroundProcess,
      confirmForegroundProcess
    })

    // macOS Claude version p_comm fell back to confirmForegroundProcess; zsh skipped confirm; SSH repo skipped entirely.
    expect(confirmForegroundProcess).toHaveBeenCalledTimes(1)
    expect(confirmForegroundProcess).toHaveBeenCalledWith('pty-a')
    expect(getForegroundProcess).not.toHaveBeenCalledWith('pty-c')
    expect(setPaneForegroundAgent).toHaveBeenCalledTimes(1)
    expect(setPaneForegroundAgent).toHaveBeenCalledWith(paneA, {
      agent: 'claude',
      agentEvidence: 'process-read',
      shellForeground: false
    })
    expect(setPaneForegroundAgent).not.toHaveBeenCalledWith(paneB, expect.anything())
    expect(setPaneForegroundAgent).not.toHaveBeenCalledWith(paneC, expect.anything())
  })

  it('does not overwrite a foreground entry published while the probe was in flight', async () => {
    const setPaneForegroundAgent = vi.fn()
    const paneA = makePaneKey('tab-a', LEAF_A)
    let resolveProbe!: (value: string | null) => void
    const paneForegroundAgentByPaneKey: Record<string, PaneForegroundAgentEntry> = {}

    const liveState: RestoredDaemonProbeState & {
      setPaneForegroundAgent: typeof setPaneForegroundAgent
    } = {
      repos: [{ id: 'local-repo', connectionId: undefined }],
      tabsByWorktree: {
        'local-repo::/tmp/a': [{ id: 'tab-a', ptyId: 'pty-a' }]
      },
      ptyIdsByTabId: { 'tab-a': ['pty-a'] },
      terminalLayoutsByTabId: {
        'tab-a': {
          root: { type: 'leaf', leafId: LEAF_A },
          activeLeafId: LEAF_A,
          expandedLeafId: null,
          ptyIdsByLeafId: { [LEAF_A]: 'pty-a' }
        }
      },
      paneForegroundAgentByPaneKey,
      agentStatusByPaneKey: new Map(),
      setPaneForegroundAgent
    }

    const pending = probeRestoredDaemonTerminalAgents(liveState, undefined, {
      getState: () => liveState,
      getForegroundProcess: () =>
        new Promise<string | null>((resolve) => {
          resolveProbe = resolve
        })
    })
    paneForegroundAgentByPaneKey[paneA] = {
      agent: null,
      shellForeground: true
    }
    resolveProbe('claude')
    await pending

    expect(setPaneForegroundAgent).not.toHaveBeenCalled()
  })
})
