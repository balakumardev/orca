import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  state: {
    activeWorktreeId: 'workspace-1',
    activeView: 'terminal',
    activeWorkspaceExecutionHostId: 'local',
    activePendingCreationId: null,
    pendingWorktreeCreations: {},
    startPages: [],
    unifiedTabsByWorktree: {}
  },
  activateAndRevealWorkspace: vi.fn(),
  activateAndRevealWorktree: vi.fn()
}))

vi.mock('@/store', () => ({
  useAppStore: { getState: () => mocks.state, subscribe: () => () => {} }
}))
vi.mock('./workspace/activation/worktree-activation', () => ({
  activateAndRevealWorkspace: mocks.activateAndRevealWorkspace,
  activateAndRevealWorktree: mocks.activateAndRevealWorktree
}))
vi.mock('./workspace/activation/wsl-moved-chat-activation', () => ({
  activateWslMovedWorkspace: () => false
}))

import { activateAiVaultStructuredSession } from './agent-session/open/activate-ai-vault-structured-session'

const structuredSession = {
  structuredSession: { sessionId: 'session-1', workspaceId: 'workspace-1' }
}

const deps = () => ({
  activate: vi.fn(() => true),
  tabs: vi.fn(() => [{ id: 'issued', sessionId: 'session-1' }]),
  refresh: vi.fn(async () => undefined),
  reveal: vi.fn(async () => ({ sessionId: 'session-1', worktreeId: 'workspace-1' })),
  unavailable: vi.fn(),
  gone: vi.fn(),
  hostCannotOpen: vi.fn()
})

describe('activateAiVaultStructuredSession view', () => {
  beforeEach(() => {
    mocks.activateAndRevealWorkspace.mockClear()
    mocks.activateAndRevealWorktree.mockClear()
  })

  it('leaves Settings to show a chat in the workspace it covers (an Open in Orca link)', async () => {
    mocks.state = { ...mocks.state, activeView: 'settings' }

    await activateAiVaultStructuredSession(structuredSession, deps(), { kind: 'local' })

    expect(mocks.activateAndRevealWorktree).toHaveBeenCalledWith('workspace-1', {
      executionHostId: 'local',
      providesInitialSurface: true
    })
  })

  it('leaves an already shown workspace alone', async () => {
    mocks.state = { ...mocks.state, activeView: 'terminal' }

    await activateAiVaultStructuredSession(structuredSession, deps(), { kind: 'local' })

    expect(mocks.activateAndRevealWorkspace).not.toHaveBeenCalled()
    expect(mocks.activateAndRevealWorktree).not.toHaveBeenCalled()
  })

  it('reveals the owning computer when another computer shows a workspace with the same ID', async () => {
    mocks.state = {
      ...mocks.state,
      activeView: 'terminal',
      activeWorkspaceExecutionHostId: 'runtime:other'
    }

    await activateAiVaultStructuredSession(structuredSession, deps(), { kind: 'local' })

    expect(mocks.activateAndRevealWorktree).toHaveBeenCalledWith('workspace-1', {
      executionHostId: 'local',
      providesInitialSurface: true
    })
  })

  it('resolves a folder workspace through the workspace form that worktree-only reveals refuse', async () => {
    mocks.state = { ...mocks.state, activeView: 'settings' }
    const folderSession = {
      structuredSession: { sessionId: 'session-1', workspaceId: 'folder:research-home' }
    }
    const folderDeps = {
      ...deps(),
      reveal: vi.fn(async () => ({ sessionId: 'session-1', worktreeId: 'folder:research-home' }))
    }

    await activateAiVaultStructuredSession(folderSession, folderDeps, { kind: 'local' })

    expect(mocks.activateAndRevealWorkspace).toHaveBeenCalledWith('folder:research-home', {
      executionHostId: 'local',
      providesInitialSurface: true
    })
    expect(mocks.activateAndRevealWorktree).not.toHaveBeenCalled()
  })
})
