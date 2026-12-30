// @vitest-environment happy-dom

import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { makeRepo } from '../worktree-jump/worktree-jump-palette-test-fixtures'
import { endProjectNameStep, getProjectNameStep } from './palette-project-name-step-store'
import {
  paletteRuntimeEnvironment,
  paletteRuntimeStatus
} from './palette-runtime-host.test-fixture'
import { usePaletteFolderSource } from './use-palette-folder-source'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock('@/store/onboarding/onboarding-project-checklist', () => ({
  markOnboardingProjectAdded: vi.fn(async () => ({}))
}))

const initial = useAppStore.getInitialState()
const server = paletteRuntimeEnvironment()
const folder = { path: '/code/app', kind: 'git-root' as const }

beforeEach(() => {
  useAppStore.setState(
    {
      ...initial,
      activeModal: 'worktree-palette',
      runtimeEnvironments: [server],
      runtimeStatusByEnvironmentId: new Map([['builder', paletteRuntimeStatus(server)]]),
      repos: [],
      projects: [],
      projectHostSetups: [],
      fetchWorktrees: vi.fn().mockResolvedValue(true),
      addRepoPath: async (path, _kind, target) => {
        const repo = {
          ...makeRepo(),
          path,
          executionHostId: target?.runtimeEnvironmentId
            ? ('runtime:builder' as const)
            : ('local' as const)
        }
        useAppStore.setState({ repos: [...useAppStore.getState().repos, repo] })
        return repo
      }
    },
    true
  )
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      folderSearch: {
        list: async () => ({ entries: [folder], truncated: false }),
        resolve: async () => folder
      }
    }
  })
})

afterEach(() => {
  cleanup()
  endProjectNameStep()
  useAppStore.setState(initial, true)
  Reflect.deleteProperty(window, 'api')
})

describe('Cmd+J folders on connected hosts', () => {
  it('keeps identical paths distinct and creates the selected project on its server', async () => {
    const { result } = renderHook(() => usePaletteFolderSource({ query: 'app', visible: true }))
    await waitFor(() => expect(result.current?.results).toHaveLength(2))
    const rows = result.current!.results
    expect(new Set(rows.map((row) => row.id)).size).toBe(2)

    await act(async () => rows.find((row) => row.id.includes('runtime:builder'))!.onModEnter?.())
    await waitFor(() =>
      expect(getProjectNameStep()).toMatchObject({
        projectPath: '/code/app',
        workspaceTarget: { hostId: 'runtime:builder' }
      })
    )
    expect(useAppStore.getState().repos.map((repo) => repo.executionHostId)).toEqual([
      'runtime:builder'
    ])
  })

  it('applies a host filter before producing folder choices', async () => {
    const { result } = renderHook(() =>
      usePaletteFolderSource({ query: 'app', visible: true, hostIds: ['runtime:builder'] })
    )
    await waitFor(() => expect(result.current?.results).toHaveLength(1))
    await act(async () => result.current!.results[0].onModEnter?.())
    await waitFor(() =>
      expect(getProjectNameStep()).toMatchObject({ workspaceTarget: { hostId: 'runtime:builder' } })
    )
  })

  it('matches remote folders by server name and exposes overflow past the 6-row preview cap', async () => {
    const manyLocal = Array.from({ length: 8 }, (_, index) => ({
      path: `/local/${index}/factors`,
      kind: 'folder' as const
    }))
    const remoteFactors = { path: '/home/dev/workspace/factors', kind: 'git-root' as const }
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        folderSearch: {
          list: async (hostId?: string) => ({
            entries: hostId === 'runtime:builder' ? [remoteFactors] : manyLocal,
            truncated: false
          }),
          resolve: async () => remoteFactors
        }
      }
    })

    const byHost = renderHook(() =>
      usePaletteFolderSource({ query: 'Builder factors', visible: true })
    )
    await waitFor(() => expect(byHost.result.current?.results).toHaveLength(1))
    expect(byHost.result.current!.results[0].id).toContain('runtime:builder')

    const allHosts = renderHook(() => usePaletteFolderSource({ query: 'factors', visible: true }))
    await waitFor(() => expect(allHosts.result.current?.results).toHaveLength(9))
    expect(allHosts.result.current!.typedQueryCap).toBe(6)
    expect(allHosts.result.current!.results.slice(0, 2).map((row) => row.id)).toEqual([
      '/local/0/factors',
      expect.stringContaining('runtime:builder')
    ])
  })

  it('does not open a saved row after the server pairing has been replaced', async () => {
    const { result } = renderHook(() =>
      usePaletteFolderSource({ query: 'app', visible: true, hostIds: ['runtime:builder'] })
    )
    await waitFor(() => expect(result.current?.results).toHaveLength(1))
    const oldRow = result.current!.results[0]
    const replacement = { ...server, pairingRevision: 2 }
    act(() => {
      useAppStore.setState({
        runtimeEnvironments: [replacement],
        runtimeStatusByEnvironmentId: new Map([['builder', paletteRuntimeStatus(replacement)]])
      })
    })
    await act(async () => oldRow.onModEnter?.())
    expect(useAppStore.getState().repos).toEqual([])
    expect(getProjectNameStep()).toBeNull()
  })
})
