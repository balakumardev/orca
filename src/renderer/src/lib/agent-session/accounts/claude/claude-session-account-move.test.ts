import { acceptedAgentStatuses } from '@/store/slices/agent-status/status-ownership/accepted-agent-statuses'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { makePaneKey } from '../../../../../../shared/workspace-layout/stable-pane-id'
import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import {
  confirmRuntimeTerminalForegroundProcess,
  inspectRuntimeTerminalProcess
} from '@/runtime/hosted-terminals/inspection/runtime-terminal-process-inspection'
import {
  findClaudeSwitchSessions,
  findQueuedClaudeRestartsOnAccount
} from './claude-session-account-move'
import { buildPaneAccountRestartStartup } from '../agent-account-restart-startup'
import type { AgentProviderSessionMetadata } from '../../../../../../shared/agent-session/lifecycle/agent-session-resume'
import type { AgentStatusEntry } from '../../../../../../shared/agent-status/contracts/agent-status-types'
import type { TerminalTab } from '../../../../../../shared/workspace-layout/terminal-tab-types'
import type {
  ClaudeManagedAccount,
  ClaudeRateLimitAccountsState
} from '../../../../../../shared/agent-accounts/managed-account-types'
import type { ProjectExecutionRuntimeResolution } from '../../../../../../shared/execution-host/project-execution-runtime'
import type * as localPreflightContext from '@/runtime/hosts/preflight/local-preflight-context'
import type * as paneSelectionLane from '../codex-pane-selection-lane'
import type { ClaudeHostFolders } from '../../../../../../shared/agent-accounts/claude/claude-pane-account-folder'
import type * as projectAgentAccountsStore from '@/components/project-agent-accounts/project-agent-accounts-store'
import type { ProjectAgentAccountsSnapshot } from '../../../../../../shared/project-agent-accounts'
import type { Repo } from '../../../../../../shared/repository/repo-types'

const laneByPtyId: Record<string, string> = {}
let projectRuntime: ProjectExecutionRuntimeResolution | undefined
let projectPins: ProjectAgentAccountsSnapshot = { projects: {} }

vi.mock('@/runtime/hosted-terminals/inspection/runtime-terminal-process-inspection', () => ({
  inspectRuntimeTerminalProcess: vi.fn(),
  confirmRuntimeTerminalForegroundProcess: vi.fn()
}))
vi.mock('../../../../app-shell/platform/renderer-app-platform', () => ({
  getRendererAppPlatform: () => 'win32'
}))
vi.mock('@/runtime/hosts/preflight/local-preflight-context', async (importOriginal) => ({
  ...(await importOriginal<typeof localPreflightContext>()),
  getLocalProjectExecutionRuntimeContext: () => projectRuntime
}))
vi.mock(
  '@/components/project-agent-accounts/project-agent-accounts-store',
  async (importOriginal) => ({
    ...(await importOriginal<typeof projectAgentAccountsStore>()),
    readProjectAgentAccounts: () => ({ available: true, snapshot: projectPins })
  })
)
vi.mock('../codex-pane-selection-lane', async (importOriginal) => ({
  ...(await importOriginal<typeof paneSelectionLane>()),
  resolveCodexPaneSelectionLane: ({ ptyId }: { ptyId: string }) => ({
    laneKey: laneByPtyId[ptyId] ?? 'host',
    source: 'derived',
    derivedLaneKey: null
  })
}))

const LOCAL = { kind: 'local' } as const
const HOST = { runtime: 'host' } as const
const SESSION_ID = '01a006a6-1d07-70a1-bad5-f9110d5845c0'
const FOLDER_A = '/data/claude-accounts/acct-a'
const FOLDER_B = '/data/claude-accounts/acct-b'

function account(id: string, managedAuthPath: string): ClaudeManagedAccount {
  return {
    id,
    email: `${id}@example.com`,
    managedAuthPath,
    authMethod: 'subscription-oauth',
    createdAt: 1,
    updatedAt: 1,
    lastAuthenticatedAt: 1
  }
}

type SeededPane = {
  n: number
  agentType?: 'claude' | 'codex'
  state?: AgentStatusEntry['state']
  sessionId?: string | null
  /** Folder Claude writes this session's transcript under; null leaves it unreported. */
  configDir?: string | null
  launchAgent?: TerminalTab['launchAgent']
}

const tabId = (n: number): string => `tab-${n}`
const leafId = (n: number): string => `0195f2ce-1111-4000-8000-00000000000${n}`
const ptyId = (n: number): string => `pty-${n}`

function makeTab({ n, launchAgent }: SeededPane): TerminalTab {
  return {
    id: tabId(n),
    ptyId: ptyId(n),
    worktreeId: 'wt1',
    title: 'claude',
    customTitle: null,
    color: null,
    sortOrder: n,
    createdAt: n,
    ...(launchAgent ? { launchAgent } : {})
  }
}

function providerSession(pane: SeededPane): AgentStatusEntry['providerSession'] {
  // Why per pane: panes naming one session are a distinct case, seeded explicitly.
  const id = pane.sessionId ?? `${SESSION_ID.slice(0, -1)}${pane.n}`
  const configDir = pane.configDir === undefined ? FOLDER_A : pane.configDir
  return configDir
    ? { key: 'session_id', id, transcriptPath: `${configDir}/projects/-repo/${id}.jsonl` }
    : { key: 'session_id', id }
}

function seedPanes(panes: SeededPane[]): void {
  const statuses: Record<string, AgentStatusEntry> = {}
  for (const pane of panes) {
    if (!pane.agentType) {
      continue
    }
    const paneKey = makePaneKey(tabId(pane.n), leafId(pane.n))
    statuses[paneKey] = {
      paneKey,
      tabId: tabId(pane.n),
      state: pane.state ?? 'done',
      prompt: '',
      updatedAt: 1,
      stateStartedAt: 1,
      stateHistory: [],
      agentType: pane.agentType,
      ...(pane.sessionId === null ? {} : { providerSession: providerSession(pane) })
    }
  }
  useAppStore.setState({
    settings: {
      ...getDefaultSettings('/home/dev'),
      claudeManagedAccounts: [account('acct-a', FOLDER_A), account('acct-b', FOLDER_B)]
    },
    tabsByWorktree: { wt1: panes.map(makeTab) },
    ptyIdsByTabId: Object.fromEntries(panes.map((pane) => [tabId(pane.n), [ptyId(pane.n)]])),
    terminalLayoutsByTabId: Object.fromEntries(
      panes.map((pane) => [
        tabId(pane.n),
        {
          root: { type: 'leaf', leafId: leafId(pane.n) },
          activeLeafId: leafId(pane.n),
          expandedLeafId: null,
          ptyIdsByLeafId: { [leafId(pane.n)]: ptyId(pane.n) }
        }
      ])
    ),
    agentStatusByPaneKey: acceptedAgentStatuses(Object.entries(statuses)),
    paneForegroundAgentByPaneKey: {},
    agentLaunchConfigByPaneKey: {},
    sleepingAgentSessionsByPaneKey: {},
    pendingPaneAccountRestarts: {}
  })
}

const scan = (
  fromAccountId: string | null = 'acct-a',
  target: { runtime: 'host' | 'wsl'; wslDistro?: string } = HOST,
  host?: ClaudeHostFolders,
  toAccountId: string | null = 'acct-c'
) => findClaudeSwitchSessions({ owner: LOCAL, target, fromAccountId, toAccountId, host })

const movable = async (...args: Parameters<typeof scan>) =>
  (await scan(...args)).onAccount.map((pane) => pane.ptyId)

beforeEach(() => {
  projectRuntime = undefined
  projectPins = { projects: {} }
  for (const key of Object.keys(laneByPtyId)) {
    delete laneByPtyId[key]
  }
})

describe('findMovableClaudeSessions', () => {
  beforeEach(() => {
    // Why the version name: the native macOS install reports its version folder, not `claude`.
    vi.mocked(inspectRuntimeTerminalProcess).mockResolvedValue({
      foregroundProcess: '2.1.258',
      hasChildProcesses: true
    })
    vi.mocked(confirmRuntimeTerminalForegroundProcess).mockResolvedValue('claude')
  })

  it("keeps a shared session running after the other pane's sidebar row was dismissed", async () => {
    seedPanes([{ n: 1, agentType: 'claude', configDir: FOLDER_A, sessionId: SESSION_ID }, { n: 2 }])
    useAppStore.setState({
      sleepingAgentSessionsByPaneKey: {
        [makePaneKey(tabId(2), leafId(2))]: {
          paneKey: makePaneKey(tabId(2), leafId(2)),
          worktreeId: 'wt1',
          agent: 'claude',
          providerSession: { key: 'session_id', id: SESSION_ID },
          prompt: '',
          state: 'done',
          capturedAt: 1,
          updatedAt: 1
        }
      }
    })

    const found = await scan()

    expect(found.onAccount).toEqual([])
    // Pane 2's record names no transcript, so its account is unknown: listed, not skipped.
    expect(found.cantMove).toEqual([
      expect.objectContaining({ ptyId: ptyId(1), reason: 'shared-session' }),
      expect.objectContaining({ ptyId: ptyId(2), reason: 'unknown-account' })
    ])
  })

  it('leaves a node or python program the user started in a pane Claude has left', async () => {
    seedPanes([
      { n: 1, agentType: 'claude' },
      { n: 2, agentType: 'claude' }
    ])
    const program = (id: string): string => (id === ptyId(1) ? 'node' : 'python3')
    vi.mocked(inspectRuntimeTerminalProcess).mockImplementation(async (id) => ({
      foregroundProcess: program(id),
      hasChildProcesses: true
    }))
    // A fresh read of `npm run dev` or `python manage.py runserver` places it as no agent.
    vi.mocked(confirmRuntimeTerminalForegroundProcess).mockImplementation(async (id) => program(id))

    expect(await movable()).toEqual([])
  })

  it('finds an Agent Teams pane, whose packaged `orca claude-teams` wrapper leads the foreground', async () => {
    seedPanes([
      { n: 1, agentType: 'claude', launchAgent: 'claude-agent-teams' },
      { n: 2, agentType: 'claude', launchAgent: 'claude-agent-teams' }
    ])
    useAppStore.setState({
      paneForegroundAgentByPaneKey: {
        [makePaneKey(tabId(1), leafId(1))]: {
          agent: 'claude-agent-teams',
          agentEvidence: 'process-read',
          shellForeground: false
        },
        [makePaneKey(tabId(2), leafId(2))]: {
          agent: 'claude-agent-teams',
          agentEvidence: 'launch-record',
          shellForeground: false
        }
      }
    })
    vi.mocked(inspectRuntimeTerminalProcess).mockResolvedValue({
      foregroundProcess: 'Orca',
      hasChildProcesses: true
    })
    vi.mocked(confirmRuntimeTerminalForegroundProcess).mockResolvedValue('Orca')

    // Pane 2 is a Claude pane now running another `orca` command, such as `orca status`.
    expect(await movable()).toEqual([ptyId(1)])
  })

  it('reports a running Claude with no status row instead of skipping it', async () => {
    seedPanes([{ n: 1, launchAgent: 'claude' }, { n: 2 }, { n: 3 }])
    useAppStore.setState({
      paneForegroundAgentByPaneKey: {
        [makePaneKey(tabId(2), leafId(2))]: { agent: 'claude', shellForeground: false }
      }
    })
    const onStranded = vi.fn()

    const found = await findClaudeSwitchSessions({
      owner: LOCAL,
      target: HOST,
      fromAccountId: 'acct-a',
      toAccountId: 'acct-b',
      onStranded
    })

    expect(found.onAccount).toEqual([])
    expect(found.cantMove.map(({ ptyId, reason }) => [ptyId, reason])).toEqual([
      [ptyId(1), 'no-session'],
      [ptyId(2), 'no-session']
    ])
    expect(onStranded).toHaveBeenCalledWith([
      expect.objectContaining({ ptyId: ptyId(1) }),
      expect.objectContaining({ ptyId: ptyId(2) })
    ])
  })

  it('reports a WSL Claude with a live row but no session to resume', async () => {
    seedPanes([{ n: 1, agentType: 'claude', sessionId: null }])
    laneByPtyId[ptyId(1)] = 'wsl:Ubuntu'
    const found = await scan('acct-a', { runtime: 'wsl', wslDistro: 'Ubuntu' })
    expect(found.cantMove).toEqual([
      {
        ptyId: 'pty-1',
        worktreeId: 'wt1',
        tabId: 'tab-1',
        leafId: '0195f2ce-1111-4000-8000-000000000001',
        reason: 'no-session'
      }
    ])
  })

  it('does not restart a WSL pane from an old saved conversation alone', async () => {
    seedPanes([{ n: 1 }])
    const paneKey = makePaneKey(tabId(1), leafId(1))
    laneByPtyId[ptyId(1)] = 'wsl:Ubuntu'
    useAppStore.setState({
      sleepingAgentSessionsByPaneKey: {
        [paneKey]: {
          paneKey,
          worktreeId: 'wt1',
          agent: 'claude',
          providerSession: {
            key: 'session_id',
            id: SESSION_ID,
            transcriptPath: `${FOLDER_A}/projects/-repo/${SESSION_ID}.jsonl`
          },
          prompt: '',
          state: 'done',
          capturedAt: 1,
          updatedAt: 1
        }
      }
    })
    const onUnchecked = vi.fn()
    const found = await findClaudeSwitchSessions({
      owner: LOCAL,
      target: { runtime: 'wsl', wslDistro: 'Ubuntu' },
      fromAccountId: 'acct-a',
      toAccountId: 'acct-b',
      onUnchecked
    })
    expect(found).toEqual({ onAccount: [], elsewhere: [], cantMove: [] })
    expect(onUnchecked).toHaveBeenCalledWith([
      {
        ptyId: 'pty-1',
        worktreeId: 'wt1',
        tabId: 'tab-1',
        leafId: '0195f2ce-1111-4000-8000-000000000001'
      }
    ])
  })

  // WSL stores UNC and guest config paths, hooks report guest transcripts, and Windows sees only wsl.exe in the pane tree.
  it('finds WSL panes from the guest hook evidence the Windows process table cannot see', async () => {
    const guestHome = (id: string): string =>
      `/home/dev/.local/share/orca/claude-profiles/${id}/home`
    const wslAccount = (id: string): ClaudeManagedAccount => ({
      ...account(id, `\\\\wsl.localhost\\Ubuntu-24.04${guestHome(id).replace(/\//g, '\\')}`),
      managedAuthRuntime: 'wsl',
      wslDistro: 'Ubuntu-24.04',
      wslLinuxAuthPath: guestHome(id)
    })
    seedPanes([
      { n: 1, agentType: 'claude', configDir: guestHome('acct-a') },
      { n: 2, agentType: 'claude', configDir: guestHome('acct-a') }
    ])
    laneByPtyId[ptyId(1)] = 'wsl:Ubuntu-24.04'
    laneByPtyId[ptyId(2)] = 'wsl:Ubuntu-24.04'
    useAppStore.setState((state) => ({
      settings: {
        ...state.settings!,
        claudeManagedAccounts: [wslAccount('acct-a'), wslAccount('acct-b')]
      },
      // OSC 133;D from the guest shell: pane 2's Claude has exited.
      paneForegroundAgentByPaneKey: {
        [makePaneKey(tabId(2), leafId(2))]: { agent: null, shellForeground: true }
      }
    }))
    vi.mocked(inspectRuntimeTerminalProcess).mockResolvedValue({
      foregroundProcess: 'wsl.exe',
      hasChildProcesses: true
    })
    vi.mocked(confirmRuntimeTerminalForegroundProcess).mockResolvedValue(null)
    projectRuntime = {
      status: 'resolved',
      runtime: {
        kind: 'wsl',
        hostPlatform: 'wsl',
        projectId: 'project-1',
        distro: 'Ubuntu-24.04',
        reason: 'project-override',
        cacheKey: 'project-1:wsl:Ubuntu-24.04'
      }
    }

    expect(await movable('acct-a', { runtime: 'wsl', wslDistro: 'Ubuntu-24.04' })).toEqual([
      ptyId(1)
    ])
  })
})

describe('findQueuedClaudeRestartsOnAccount', () => {
  it('lists queued Claude restarts in the lane whose session already runs on the account', () => {
    seedPanes([
      { n: 1, agentType: 'claude', configDir: FOLDER_B },
      { n: 2, agentType: 'claude', configDir: FOLDER_A },
      { n: 3, agentType: 'claude', configDir: FOLDER_B },
      { n: 4, agentType: 'claude', configDir: FOLDER_B }
    ])
    laneByPtyId[ptyId(4)] = 'wsl:Ubuntu'
    useAppStore.setState({
      pendingPaneAccountRestarts: {
        [ptyId(1)]: 'claude',
        [ptyId(2)]: 'claude',
        [ptyId(4)]: 'claude'
      }
    })

    expect(
      findQueuedClaudeRestartsOnAccount({ owner: LOCAL, target: HOST, accountId: 'acct-b' })
    ).toEqual([ptyId(1)])
  })
})

describe('projects pinned to a Claude account', () => {
  const PINNED_WORKTREE = 'repo-pinned::/src/pinned'
  const pinnedRepo: Repo = {
    id: 'repo-pinned',
    path: '/src/pinned',
    displayName: 'pinned',
    badgeColor: '#888888',
    addedAt: 1,
    kind: 'git'
  }

  // Pane 1 is in the pinned project, pane 2 in an unpinned one; both run on acct-a.
  function seedPinnedProject(): void {
    seedPanes([
      { n: 1, agentType: 'claude', configDir: FOLDER_B },
      { n: 2, agentType: 'claude', configDir: FOLDER_A }
    ])
    useAppStore.setState({
      repos: [pinnedRepo],
      tabsByWorktree: {
        [PINNED_WORKTREE]: [{ ...makeTab({ n: 1 }), worktreeId: PINNED_WORKTREE }],
        wt1: [makeTab({ n: 2 })]
      }
    })
    projectPins = {
      projects: { 'repo-pinned': { claude: { kind: 'account', accountId: 'acct-b' } } }
    }
  }

  beforeEach(() => {
    vi.mocked(inspectRuntimeTerminalProcess).mockResolvedValue({
      foregroundProcess: 'claude',
      hasChildProcesses: true
    })
    vi.mocked(confirmRuntimeTerminalForegroundProcess).mockResolvedValue('claude')
  })

  it('never offers to move a pinned pane, even off the account being left', async () => {
    seedPinnedProject()

    const found = await scan('acct-b', HOST, undefined, 'acct-a')

    expect(found.onAccount).toEqual([])
    expect(found.elsewhere).toEqual([])
    expect(found.cantMove).toEqual([
      expect.objectContaining({ ptyId: ptyId(1), reason: 'repo-bound' })
    ])
  })

  it("cancels a pinned pane's queued restart, which would only relaunch it on its pin", () => {
    seedPinnedProject()
    useAppStore.setState({
      pendingPaneAccountRestarts: { [ptyId(1)]: 'claude', [ptyId(2)]: 'claude' }
    })

    expect(
      findQueuedClaudeRestartsOnAccount({ owner: LOCAL, target: HOST, accountId: 'acct-c' })
    ).toEqual([ptyId(1)])
  })
})

describe('a running Claude pane without a session', () => {
  const LEAF = '11111111-1111-4111-8111-111111111111'

  beforeEach(() => {
    useAppStore.setState(useAppStore.getInitialState(), true)
    useAppStore.setState({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the scan reads only these tab fields.
      tabsByWorktree: {
        'wt-1': [{ id: 'tab-1', worktreeId: 'wt-1', launchAgent: 'claude' }]
      } as never,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the scan reads only ptyIdsByLeafId.
      terminalLayoutsByTabId: { 'tab-1': { ptyIdsByLeafId: { [LEAF]: 'pty-1' } } } as never,
      ptyIdsByTabId: { 'tab-1': ['pty-1'] }
    })
    vi.mocked(inspectRuntimeTerminalProcess).mockResolvedValue({
      foregroundProcess: 'claude',
      hasChildProcesses: true
    })
    vi.mocked(confirmRuntimeTerminalForegroundProcess).mockResolvedValue('claude')
  })

  it.each([
    ['hooks on', {}, 'no-session'],
    ['the global switch off', { agentStatusHooksEnabled: false }, 'hooks-off'],
    ['Claude turned off', { disabledTuiAgents: ['claude'] }, 'hooks-off']
  ])(
    'names why a running Claude pane without a session cannot move with %s',
    async (_, settings, reason) => {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the scan reads only these settings.
      useAppStore.setState({ settings: settings as never })
      const found = await findClaudeSwitchSessions({
        owner: { kind: 'local' },
        target: {},
        fromAccountId: 'prev',
        toAccountId: 'next'
      })
      expect(found.cantMove).toEqual([
        { ptyId: 'pty-1', worktreeId: 'wt-1', tabId: 'tab-1', leafId: LEAF, reason }
      ])
    }
  )
})

function makeManagedAccount(
  id: string,
  email: string,
  managedAuthPath: string
): ClaudeManagedAccount {
  return {
    id,
    email,
    managedAuthPath,
    authMethod: 'subscription-oauth',
    createdAt: 0,
    updatedAt: 0,
    lastAuthenticatedAt: 0
  }
}

const managed: ClaudeManagedAccount[] = [
  makeManagedAccount('acct-a', 'a@example.test', '/tmp/claude-acct-a'),
  makeManagedAccount('acct-b', 'b@example.test', '/tmp/claude-acct-b')
]
const host: ClaudeRateLimitAccountsState = {
  accounts: managed.map((m) => ({
    id: m.id,
    email: m.email,
    authMethod: m.authMethod,
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
    lastAuthenticatedAt: m.lastAuthenticatedAt,
    home: m.managedAuthPath
  })),
  activeAccountId: 'acct-b',
  activeAccountIdsByRuntime: { host: 'acct-b', wsl: {} }
}
const leaf = (n: string) => `11111111-1111-4111-8111-1111111111${n}`
const sess = (id: string, onA = false): AgentProviderSessionMetadata => ({
  key: 'session_id',
  id,
  ...(onA ? { transcriptPath: `/tmp/claude-acct-a/projects/repo/${id}.jsonl` } : {})
})

it('excludes shared Claude viewers from switch moves and stranded notices while keeping saved-fallback refusal and shared Codex resume', async () => {
  vi.mocked(inspectRuntimeTerminalProcess).mockResolvedValue({
    foregroundProcess: 'claude',
    hasChildProcesses: true
  })
  vi.mocked(confirmRuntimeTerminalForegroundProcess).mockResolvedValue('claude')
  const specs = [
    { n: '01', ptyId: 'pty-shared', shared: true, session: sess('s-shared', true) },
    { n: '02', ptyId: 'pty-shared-no-path', shared: true, session: sess('s-np') },
    { n: '03', ptyId: 'pty-shared-empty', shared: true },
    { n: '04', ptyId: 'pty-own', session: sess('s-own', true) },
    { n: '05', ptyId: 'pty-unresolved', session: sess('s-unresolved') },
    { n: '06', ptyId: 'pty-codex', agent: 'codex' as const, shared: true, session: sess('s-codex') }
  ]
  useAppStore.setState(useAppStore.getInitialState(), true)
  const { setAgentStatus } = useAppStore.getState()
  useAppStore.setState({
    settings: {
      ...getDefaultSettings('/tmp'),
      agentStatusHooksEnabled: true,
      claudeManagedAccounts: managed
    },
    tabsByWorktree: {
      'wt-1': [
        {
          id: 't1',
          worktreeId: 'wt-1',
          ptyId: 'pty-shared',
          title: 'Claude',
          customTitle: null,
          color: null,
          sortOrder: 0,
          createdAt: 0
        }
      ]
    },
    ptyIdsByTabId: { t1: specs.map((s) => s.ptyId) },
    terminalLayoutsByTabId: {
      t1: {
        root: { type: 'leaf', leafId: leaf('01') },
        activeLeafId: leaf('01'),
        expandedLeafId: null,
        ptyIdsByLeafId: Object.fromEntries(specs.map((s) => [leaf(s.n), s.ptyId]))
      }
    }
  })
  for (const s of specs) {
    setAgentStatus(
      makePaneKey('t1', leaf(s.n)),
      { state: 'done', prompt: '', agentType: s.agent ?? 'claude' },
      undefined,
      { updatedAt: 1 },
      { tabId: 't1', worktreeId: 'wt-1', connectionId: null },
      {
        ...(s.session && { providerSession: s.session }),
        ...(s.shared && { executionHost: 'shared' })
      }
    )
  }

  const startup = (agent: 'claude' | 'codex', n: string) =>
    buildPaneAccountRestartStartup(agent, { tabId: 't1', leafId: leaf(n), worktreeId: 'wt-1' })
  expect(startup('claude', '01')).toBeNull()
  expect(startup('codex', '06')?.resumeProviderSession?.id).toBe('s-codex')

  const stranded: string[] = []
  const found = await findClaudeSwitchSessions({
    owner: { kind: 'local' },
    target: { runtime: 'host' },
    fromAccountId: 'acct-a',
    toAccountId: 'acct-b',
    host,
    onStranded: (rows) => stranded.push(...rows.map((r) => r.ptyId))
  })
  expect(found.onAccount.map((r) => r.ptyId)).toEqual(['pty-own'])
  expect(found.cantMove.map(({ ptyId, reason }) => [ptyId, reason])).toEqual([
    ['pty-shared', 'no-session'],
    ['pty-shared-no-path', 'unknown-account'],
    ['pty-shared-empty', 'no-session'],
    ['pty-unresolved', 'unknown-account']
  ])
  expect(stranded).toEqual(['pty-unresolved'])

  const savedPaneKey = makePaneKey('t1', leaf('03'))
  useAppStore.setState({
    sleepingAgentSessionsByPaneKey: {
      [savedPaneKey]: {
        paneKey: savedPaneKey,
        worktreeId: 'wt-1',
        agent: 'claude',
        providerSession: sess('s-saved', true),
        prompt: '',
        state: 'done',
        capturedAt: 1,
        updatedAt: 1
      }
    }
  })
  expect(startup('claude', '03')).toBeNull()
})
