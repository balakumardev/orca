import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { setAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { getOrcaCliCommandNameForPlatform } from '../../../shared/cli/orca-cli-command-name'
import {
  localOrchestrationCliCommand,
  resolveTerminalOrchestrationCliCommand,
  runtimeOrchestrationCliCommand
} from '../../runtime/orchestration/workers/launch/orchestration-cli-command'
import { buildDispatchPreamble } from '../../runtime/orchestration/workers/launch/worker-dispatch-preamble'
import { resolveClaudeAgentTeamsShimBin } from '../../runtime/terminal/launch/claude-agent-teams-shim-env'
import { getWslCliCommandName } from '../wsl/wsl-managed-cli'

const root = mkdtempSync(join(tmpdir(), 'dev-cli-profile-'))
const hostPlatform = process.platform
afterEach(() => stubPlatform(hostPlatform))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const appData = join(root, 'appData')
const productionProfile = join(appData, 'orca')
const globalBin = join(root, 'global-bin')

function stubPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true })
}

function touchExecutable(dir: string, ...names: string[]): void {
  mkdirSync(dir, { recursive: true })
  for (const name of names) {
    writeFileSync(join(dir, name), '#!/bin/sh\n')
    chmodSync(join(dir, name), 0o755)
  }
}

// The global launchers an old pane's PATH reaches, under every platform's file names.
touchExecutable(globalBin, 'orca', 'orca-ide', 'orca.cmd', 'orca-dev', 'orca-dev.cmd')
// What an unpackaged app writes for itself on the production profile (ensureDevLauncher).
touchExecutable(join(productionProfile, 'cli', 'bin'), 'orca', 'orca-dev', 'orca-dev.cmd')

function installApp(userData: string, isPackaged: boolean): void {
  setAppEnvironment({
    getPath: (name) => (name === 'appData' ? appData : userData),
    getAppPath: () => root,
    getVersion: () => '0.0.0',
    isPackaged: () => isPackaged,
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
}

// A source build on the real `orca` profile is the user's app, not a dev instance; its agents must run `orca`.
describe('the CLI an app tells its agents to run', () => {
  it.each([
    ['unpackaged on the orca profile', productionProfile, false, 'orca'],
    ['unpackaged on the orca-dev profile', join(appData, 'orca-dev'), false, 'orca-dev'],
    [
      'unpackaged on a worktree dev profile',
      join(appData, 'orca-dev-wt', '0123456789'),
      false,
      'orca-dev'
    ],
    ['unpackaged on a custom profile', join(root, 'custom-profile'), false, 'orca-dev'],
    ['packaged on the orca profile', productionProfile, true, 'orca']
  ])('%s', (_label, userData, isPackaged, expected) => {
    stubPlatform('darwin')
    installApp(userData, isPackaged)

    expect(localOrchestrationCliCommand()).toBe(expected)
    expect(runtimeOrchestrationCliCommand()).toBe(expected === 'orca-dev' ? 'orca-dev' : undefined)
    // The dev launcher always sends devMode; it cannot override the app's own answer on `orca`.
    const preamble = buildDispatchPreamble({
      taskId: 'task_1',
      dispatchId: 'dispatch_1',
      taskSpec: 'spec',
      coordinatorHandle: 'term_coordinator',
      workerHandle: 'term_worker',
      devMode: true
    })
    expect(preamble).toContain(`${expected} orchestration`)
    expect(preamble.includes('orca-dev')).toBe(expected === 'orca-dev')
  })

  it('folds case on macOS only, as the launcher handoff does', () => {
    installApp(join(appData, 'ORCA'), false)
    stubPlatform('darwin')
    expect(localOrchestrationCliCommand()).toBe('orca')
    stubPlatform('linux')
    expect(localOrchestrationCliCommand()).toBe('orca-dev')
  })

  // The managed WSL CLI is installed as orca-dev for every unpackaged app, so Windows keeps its old answers.
  it('leaves Windows and its WSL panes on the name the managed WSL CLI is installed under', () => {
    stubPlatform('win32')
    installApp(productionProfile, false)
    expect(localOrchestrationCliCommand()).toBe('orca-dev')
    expect(
      resolveTerminalOrchestrationCliCommand({
        connectionId: null,
        isWsl: true,
        worktreeId: 'worktree',
        runtimeCliCommand: runtimeOrchestrationCliCommand()
      })
    ).toBe(getWslCliCommandName(false))
  })
})

describe('the CLI the agent-teams shim runs', () => {
  const own = join(productionProfile, 'cli', 'bin')
  const launcherName = (platform: NodeJS.Platform): string =>
    platform === 'win32' ? 'orca-dev.cmd' : 'orca-dev'

  it.each(['darwin', 'linux'] as const)(
    'uses the app’s own launcher on the production profile, not the global orca-dev (%s)',
    (platform) => {
      stubPlatform(platform)
      installApp(productionProfile, false)
      expect(resolveClaudeAgentTeamsShimBin({ PATH: globalBin })).toBe(
        join(own, launcherName(platform))
      )
    }
  )

  it.each(['darwin', 'linux', 'win32'] as const)(
    'keeps the PATH orca-dev on every other profile (%s)',
    (platform) => {
      stubPlatform(platform)
      installApp(join(appData, 'orca-dev'), false)
      expect(resolveClaudeAgentTeamsShimBin({ PATH: globalBin })).toBe(
        join(globalBin, launcherName(platform))
      )
    }
  )

  it.each(['darwin', 'linux'] as const)(
    'falls back to the platform CLI name when the production profile has no launcher (%s)',
    (platform) => {
      stubPlatform(platform)
      const emptyAppData = join(root, 'empty-app-data')
      mkdirSync(join(emptyAppData, 'orca'), { recursive: true })
      setAppEnvironment({
        getPath: (name) => (name === 'appData' ? emptyAppData : join(emptyAppData, 'orca')),
        getAppPath: () => root,
        getVersion: () => '0.0.0',
        isPackaged: () => false,
        onWillQuit: () => {},
        exit: () => {},
        getAppMetrics: () => []
      })
      expect(resolveClaudeAgentTeamsShimBin({ PATH: globalBin })).toBe(
        join(globalBin, getOrcaCliCommandNameForPlatform(platform))
      )
    }
  )
})
