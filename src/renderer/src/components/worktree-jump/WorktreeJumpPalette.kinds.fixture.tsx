import { defineFixture } from '../../component-fixtures/component-fixture'
import { useAppStore } from '@/store'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { ProjectGroup } from '../../../../shared/project/groups/project-group-types'
import type { SshConnectionState } from '../../../../shared/remote-runtime/ssh/ssh-types'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { AppState } from '@/store/types'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { createCompatibleRuntimeStatusResponse } from '@/runtime/rpc/testing/runtime-compatibility-test-fixture'
import { paletteRuntimeEnvironment } from '../cmd-j/palette-runtime-host.test-fixture'
import { sessionHit } from '../cmd-j/palette-session-hit.test-fixture'
import WorktreeJumpPalette from './WorktreeJumpPalette'
import {
  makeGroup,
  makeTerminalTab,
  makeUnifiedTab,
  makeWorktree
} from './worktree-jump-palette-test-fixtures'

// Synthetic data only: one row of every kind and host the palette can show, for kind/host color review.
const repo = (id: string, displayName: string, color: string, extra: Partial<Repo> = {}): Repo => ({
  id,
  path: `/repos/${id}`,
  displayName,
  badgeColor: color,
  addedAt: 0,
  ...extra
})

const repos: Repo[] = [
  repo('repo-local', 'acme/orca', '#22c55e'),
  repo('repo-platform', 'acme/billing-platform', '#60a5fa'),
  repo('repo-ssh', 'infra/deploy', '#f97316', { connectionId: 'build-box' }),
  repo('repo-down', 'infra/legacy', '#a855f7', { connectionId: 'old-box' }),
  repo('repo-paired', 'acme/api', '#eab308', { executionHostId: 'runtime:atlas' }),
  repo('repo-wsl', 'acme/sync', '#14b8a6', { executionHostId: 'runtime:ubuntu-wsl' })
]

const wslEnvironment = {
  ...paletteRuntimeEnvironment('ubuntu-wsl'),
  orcadDeployment: {
    kind: 'wsl' as const,
    distro: 'Ubuntu-24.04',
    localPort: 7003,
    remotePort: 7004
  }
}

const sshState = (targetId: string, status: SshConnectionState['status']): SshConnectionState => ({
  targetId,
  status,
  error: null,
  reconnectAttempt: 0
})

const worktrees = {
  'repo-local': [
    makeWorktree('wt-local', 'billing-cleanup', {
      repoId: 'repo-local',
      path: '/work/billing-cleanup',
      branch: 'refs/heads/feat/billing-cleanup',
      lastActivityAt: Date.now() - 20 * 60_000
    }),
    makeWorktree('wt-local-2', 'billing-exports', {
      repoId: 'repo-local',
      path: '/work/billing-exports',
      branch: 'refs/heads/fix/billing-exports',
      lastActivityAt: Date.now() - 3 * 3_600_000
    })
  ],
  'repo-platform': [
    makeWorktree('wt-platform', 'billing-platform', {
      repoId: 'repo-platform',
      path: '/work/billing-platform',
      branch: 'refs/heads/main',
      isMainWorktree: true,
      lastActivityAt: Date.now() - 26 * 3_600_000
    })
  ],
  'repo-ssh': [
    makeWorktree('wt-ssh', 'billing-deploy', {
      repoId: 'repo-ssh',
      path: '/srv/billing-deploy',
      branch: 'refs/heads/release/billing',
      lastActivityAt: Date.now() - 50 * 60_000
    })
  ],
  'repo-down': [
    makeWorktree('wt-down', 'billing-legacy', {
      repoId: 'repo-down',
      path: '/srv/billing-legacy',
      branch: 'refs/heads/maint/billing',
      lastActivityAt: Date.now() - 5 * 86_400_000
    })
  ],
  'repo-paired': [
    makeWorktree('wt-paired', 'billing-api', {
      repoId: 'repo-paired',
      path: '/home/dev/billing-api',
      branch: 'refs/heads/feat/billing-api',
      runtimeOwnerEnvironmentId: 'atlas',
      lastActivityAt: Date.now() - 2 * 3_600_000
    })
  ],
  'repo-wsl': [
    makeWorktree('wt-wsl', 'billing-sync', {
      repoId: 'repo-wsl',
      path: '/home/dev/billing-sync',
      branch: 'refs/heads/feat/billing-sync',
      runtimeOwnerEnvironmentId: 'ubuntu-wsl',
      lastActivityAt: Date.now() - 4 * 3_600_000
    })
  ]
}

const projectGroup: ProjectGroup = {
  id: 'group-notes',
  name: 'Billing notes',
  parentPath: '/work/notes',
  parentGroupId: null,
  createdFrom: 'manual',
  tabOrder: 0,
  isCollapsed: false,
  color: null,
  createdAt: 0,
  updatedAt: 0
}

const openFiles: OpenFile[] = [
  {
    id: 'file-exporter',
    filePath: '/work/billing-cleanup/src/billing-exporter.ts',
    relativePath: 'src/billing-exporter.ts',
    worktreeId: 'wt-local',
    language: 'typescript',
    isDirty: false,
    mode: 'edit'
  }
]

const tabs: Record<string, Tab[]> = {
  'wt-local': [
    {
      ...makeUnifiedTab('tab-exporter', 'wt-local', 'file-exporter', 'file-exporter'),
      contentType: 'editor'
    },
    makeUnifiedTab('tab-term', 'wt-local', 'term-billing', 'billing dev server'),
    {
      ...makeUnifiedTab('tab-chat', 'wt-local', 'chat-billing', 'Billing review chat'),
      contentType: 'agent-session',
      agentSessionAgent: 'claude'
    }
  ]
}

const store: Partial<AppState> = {
  activeModal: 'worktree-palette',
  repos,
  projectGroups: [projectGroup],
  worktreesByRepo: worktrees,
  folderWorkspaces: [
    makeFolderWorkspace({
      id: 'fw-notes',
      projectGroupId: 'group-notes',
      name: 'billing-notes',
      folderPath: '/work/notes/billing-notes',
      lastActivityAt: Date.now() - 90 * 60_000
    })
  ],
  showSleepingWorkspaces: true,
  openFiles,
  ptyIdsByTabId: { 'term-billing': ['pty-billing'] },
  tabsByWorktree: {
    'wt-local': [makeTerminalTab('term-billing', 'wt-local', 'billing dev server')]
  },
  unifiedTabsByWorktree: tabs,
  groupsByWorktree: {
    'wt-local': [
      makeGroup(
        'wt-local',
        tabs['wt-local'].map((tab) => tab.id)
      )
    ]
  },
  activeGroupIdByWorktree: { 'wt-local': 'group-wt-local' },
  sshTargetLabels: new Map([
    ['build-box', 'build-box'],
    ['old-box', 'old-box']
  ]),
  sshConnectionStates: new Map([
    ['build-box', sshState('build-box', 'connected')],
    ['old-box', sshState('old-box', 'disconnected')]
  ]),
  runtimeEnvironments: [paletteRuntimeEnvironment('atlas'), wslEnvironment]
}

const folders = [
  { path: '/work/billing-archive', kind: 'folder' as const },
  { path: '/work/billing-service', kind: 'git-root' as const },
  { path: '/work/billing-service-hotfix', kind: 'linked-worktree' as const }
]

function answerRuntimeCall(hostId: string, method: string) {
  const results: Record<string, unknown> = {
    'bots.list': { bots: [], waits: {} },
    'bots.groups.list': { groups: [] },
    'bots.chatTree': { chats: [], workspaceChats: {} },
    'bots.upNext.unseen': { unseen: {} },
    'bots.roster': { bots: [] }
  }
  if (method === 'status.get') {
    return createCompatibleRuntimeStatusResponse(hostId)
  }
  return method in results
    ? { ok: true, result: results[method] }
    : { ok: false, error: { code: 'runtime_unavailable', message: method } }
}

function setupSources(): void {
  Reflect.set(window.api, 'runtime', {
    ...window.api.runtime,
    call: async ({ method }: { method: string }) => answerRuntimeCall('local', method)
  })
  Reflect.set(window.api, 'runtimeEnvironments', {
    ...window.api.runtimeEnvironments,
    call: async ({ method }: { method: string }) => answerRuntimeCall('atlas', method)
  })
  useAppStore.setState((state) => ({
    settings: state.settings
      ? { ...state.settings, aiVaultSearch: { enabled: true, historyDays: null } }
      : state.settings
  }))
  Reflect.set(window.api, 'folderSearch', {
    list: async () => ({ entries: folders, truncated: false }),
    resolve: async () => null
  })
  const status = {
    enabled: true,
    phase: 'current',
    filesIndexed: 12,
    filesDue: 0,
    filesFailed: 0,
    degradedRoots: [],
    lastReconcileAt: 1,
    lastSweepCompletedAt: 1,
    generation: 1
  }
  Reflect.set(window.api, 'aiVault', {
    ...window.api.aiVault,
    searchStatus: async () => status,
    searchSessions: async () => ({
      kind: 'results',
      hits: [
        sessionHit('s-1', {
          title: 'Billing exporter retries',
          cwd: '/work/billing-cleanup',
          branch: 'feat/billing-cleanup'
        }),
        sessionHit('s-2', {
          title: 'Invoice rounding bug',
          agent: 'codex',
          cwd: '/work/billing-service'
        })
      ],
      page: { cursor: null, hasMore: false },
      generation: 1,
      truncated: { candidates: false, snippets: 0, query: false, freshness: false },
      durationMs: 1
    })
  })
}

function kindsCase({
  query,
  width,
  dialogWidth,
  steps = 0,
  scrollTo
}: {
  query: string
  width: number
  dialogWidth?: number
  steps?: number
  scrollTo?: 'end' | string
}) {
  return defineFixture({
    width,
    store,
    setup: setupSources,
    render: () => <WorktreeJumpPalette />,
    interact: async (frame) => {
      const doc = frame.ownerDocument
      const frames = async (count: number): Promise<void> => {
        for (let index = 0; index < count; index += 1) {
          await new Promise((resolve) => requestAnimationFrame(resolve))
        }
      }
      for (let attempt = 0; attempt < 60 && !doc.querySelector('[cmdk-input]'); attempt += 1) {
        await frames(1)
      }
      const input = doc.querySelector<HTMLInputElement>('[cmdk-input]')
      if (!input) {
        return
      }
      const dialog = doc.querySelector<HTMLElement>('[role="dialog"]')
      if (dialogWidth && dialog) {
        dialog.style.width = `${dialogWidth}px`
        dialog.style.maxWidth = `${dialogWidth}px`
      }
      if (query) {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
          input,
          query
        )
        input.dispatchEvent(new Event('input', { bubbles: true }))
        await new Promise((resolve) => setTimeout(resolve, 600))
        await frames(4)
      }
      for (let step = 0; step < steps; step += 1) {
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
        await frames(2)
      }
      const list = doc.querySelector<HTMLElement>('[cmdk-list]')
      if (scrollTo && list) {
        const heading = [...list.querySelectorAll<HTMLElement>('div')].find(
          (node) => node.children.length <= 2 && node.textContent === scrollTo
        )
        list.scrollTop =
          scrollTo === 'end' || !heading
            ? list.scrollHeight
            : heading.offsetTop - list.offsetTop - 8
        await frames(3)
      }
    }
  })
}

export const emptyQuery = kindsCase({ query: '', width: 900 })
export const typedManyKinds = kindsCase({ query: 'billing', width: 900 })
export const typedSelectedRow = kindsCase({ query: 'billing', width: 900, steps: 3 })
export const typedFolders = kindsCase({ query: 'billing', width: 900, scrollTo: 'Folders' })
export const typedExtras = kindsCase({ query: 'billing', width: 900, scrollTo: 'end' })
export const typedDisconnected = kindsCase({ query: 'legacy', width: 900 })
export const typedNarrow = kindsCase({ query: 'billing', width: 900, dialogWidth: 520 })
export const typedNarrowFolders = kindsCase({
  query: 'billing',
  width: 900,
  dialogWidth: 520,
  scrollTo: 'Folders'
})
