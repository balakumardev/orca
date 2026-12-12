import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { resolveSessionCliHandoff } from './orca-dev-session-handoff.mjs'

const projectDir = path.resolve(import.meta.dirname, '../../../..')
const launcherFile = 'config/scripts/development/launch/orca-dev.mjs'
const nodeExecutable = process.env.ORCA_TEST_NODE_EXECUTABLE ?? process.execPath
const deadPid = spawnSync(nodeExecutable, ['-e', '']).pid

// An orca-dev run from a pane of an unpackaged production-profile app, with no dev app up, would only fail.
describe.skipIf(process.platform === 'win32')('orca-dev from a production-profile session', () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'orca-dev-handoff-')))
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  const home = path.join(root, 'home')
  // getAppDataDir's layout on the host: the real-launcher case below runs the launcher on it, and the Linux gate is ubuntu.
  const appDataDirOf = (platform) =>
    platform === 'darwin'
      ? path.join(home, 'Library', 'Application Support')
      : path.join(home, '.config')
  const appData = appDataDirOf(process.platform)
  const sessionProfile = path.join(appData, 'orca')
  const devProfile = path.join(appData, 'orca-dev')
  const repoRoot = path.join(root, 'checkout')
  const selfPath = path.join(repoRoot, 'orca-dev.mjs')
  const sessionCli = path.join(sessionProfile, 'cli', 'bin', 'orca')

  const writeRuntime = (profile, pid) => {
    mkdirSync(profile, { recursive: true })
    writeFileSync(path.join(profile, 'orca-runtime.json'), JSON.stringify({ pid }))
  }
  const writeRecord = (record) => {
    mkdirSync(path.join(repoRoot, 'out'), { recursive: true })
    writeFileSync(path.join(repoRoot, 'out', 'dev-instance.json'), JSON.stringify(record))
  }
  const resolve = (overrides = {}) =>
    resolveSessionCliHandoff({
      repoRoot,
      argv: ['orchestration', 'check'],
      selfPath,
      platform: process.platform,
      env: { HOME: home, ORCA_USER_DATA_PATH: sessionProfile },
      ...overrides
    })
  const withEnv = (extra) => ({
    env: { HOME: home, ORCA_USER_DATA_PATH: sessionProfile, ...extra }
  })

  beforeEach(() => {
    rmSync(path.join(repoRoot, 'out'), { recursive: true, force: true })
    rmSync(path.join(devProfile, 'orca-runtime.json'), { force: true })
    mkdirSync(repoRoot, { recursive: true })
    writeFileSync(selfPath, '')
    chmodSync(selfPath, 0o755)
    mkdirSync(path.dirname(sessionCli), { recursive: true })
    // A leftover symlink would make the write below land in the launcher file.
    rmSync(sessionCli, { force: true })
    writeFileSync(sessionCli, '#!/bin/sh\nprintf "session %s" "$*"\n')
    chmodSync(sessionCli, 0o755)
    writeRuntime(sessionProfile, process.pid)
  })

  it("hands off to the profile's own CLI shim when no dev app runs", () => {
    expect(resolve()).toBe(sessionCli)
    expect(resolve({ argv: ['--json', 'status'] })).toBe(sessionCli)
  })

  it("does not hand off when the profile has no CLI shim, whatever CLI the pane's own dir holds", () => {
    rmSync(sessionCli)
    const paneBin = path.join(root, 'pane-bin')
    mkdirSync(paneBin, { recursive: true })
    writeFileSync(path.join(paneBin, 'orca'), '#!/bin/sh\n')
    chmodSync(path.join(paneBin, 'orca'), 0o755)
    expect(
      resolve(withEnv({ ORCA_CLI_BIN_DIR: paneBin, ORCA_CLI_COMMAND: path.join(paneBin, 'orca') }))
    ).toBeNull()
  })

  it('never hands off to the launcher itself', () => {
    rmSync(sessionCli)
    symlinkSync(selfPath, sessionCli)
    expect(resolve()).toBeNull()
  })

  it('keeps `open` and `serve` on the dev app they start', () => {
    for (const command of ['open', 'serve', 'repo']) {
      expect(resolve({ argv: [command] })).toBeNull()
    }
  })

  it('lets an explicit dev target win, but not a copy of the session profile a dev app exported', () => {
    for (const extra of [
      { ORCA_DEV_USER_DATA_PATH: path.join(root, 'elsewhere') },
      { ORCA_DEV_PROFILE: 'shared' },
      { ORCA_DEV_CLI_ENTRY_PATH: path.join(root, 'cli.js') }
    ]) {
      expect(resolve(withEnv(extra))).toBeNull()
    }
    expect(resolve(withEnv({ ORCA_DEV_USER_DATA_PATH: sessionProfile }))).toBe(sessionCli)
  })

  it('does not apply to a session off the production profile or with a dead app', () => {
    expect(resolve(withEnv({ ORCA_USER_DATA_PATH: devProfile }))).toBeNull()
    // A live app with a shim on a custom profile: only the production-profile check keeps this null.
    const custom = path.join(root, 'other-profile')
    writeRuntime(custom, process.pid)
    mkdirSync(path.join(custom, 'cli', 'bin'), { recursive: true })
    writeFileSync(path.join(custom, 'cli', 'bin', 'orca'), '#!/bin/sh\n')
    chmodSync(path.join(custom, 'cli', 'bin', 'orca'), 0o755)
    expect(resolve(withEnv({ ORCA_USER_DATA_PATH: custom }))).toBeNull()
    expect(resolve({ env: { HOME: home } })).toBeNull()
    writeRuntime(sessionProfile, deadPid)
    expect(resolve()).toBeNull()
  })

  it('folds case on macOS only, as dev-cli-profile.ts does', () => {
    // Each platform gets its own `ORCA` profile on disk, so the verdict is the platform rule and not the host file system's case sensitivity.
    const shoutingProfile = (platform) => {
      const profile = path.join(appDataDirOf(platform), 'ORCA')
      writeRuntime(profile, process.pid)
      mkdirSync(path.join(profile, 'cli', 'bin'), { recursive: true })
      writeFileSync(path.join(profile, 'cli', 'bin', 'orca'), '#!/bin/sh\n')
      chmodSync(path.join(profile, 'cli', 'bin', 'orca'), 0o755)
      return profile
    }
    const handoffFrom = (platform) => {
      const profile = shoutingProfile(platform)
      return resolve({ platform, env: { HOME: home, ORCA_USER_DATA_PATH: profile } })
    }
    expect(handoffFrom('darwin')).toBe(
      path.join(appDataDirOf('darwin'), 'ORCA', 'cli', 'bin', 'orca')
    )
    expect(handoffFrom('linux')).toBeNull()
  })

  it('leaves a running dev app of this checkout alone, on any profile', () => {
    writeRuntime(devProfile, process.pid)
    expect(resolve()).toBeNull()
    writeRuntime(devProfile, deadPid)
    expect(resolve()).toBe(sessionCli)

    // A custom-profile dev app (and one still starting, with no runtime file) is only in out/dev-instance.json.
    const custom = path.join(root, 'custom-dev-profile')
    writeRecord({ userData: custom, profile: 'custom', runnerPid: process.pid })
    expect(resolve()).toBeNull()
    writeRecord({ userData: custom, profile: 'custom', runnerPid: deadPid })
    expect(resolve()).toBe(sessionCli)
    writeRuntime(custom, process.pid)
    expect(resolve()).toBeNull()
  })

  it('runs through the real launcher: session CLI for orchestration, dev CLI for open', () => {
    const files = [
      launcherFile,
      'config/scripts/development/launch/dev-cli-terminal-wrapper.mjs',
      'config/scripts/development/launch/orca-dev-session-handoff.mjs',
      'config/scripts/development/instance-isolation/dev-instance-isolation.mjs'
    ]
    for (const file of files) {
      mkdirSync(path.dirname(path.join(root, 'launcher', file)), { recursive: true })
      copyFileSync(path.join(projectDir, file), path.join(root, 'launcher', file))
    }
    mkdirSync(path.join(root, 'launcher', 'out', 'cli'), { recursive: true })
    writeFileSync(
      path.join(root, 'launcher', 'out', 'cli', 'index.js'),
      'process.stdout.write(`dev ${process.env.ORCA_USER_DATA_PATH}`)'
    )
    const run = (...args) =>
      spawnSync(nodeExecutable, [path.join(root, 'launcher', launcherFile), ...args], {
        env: {
          PATH: '/usr/bin:/bin',
          HOME: home,
          ORCA_USER_DATA_PATH: sessionProfile,
          // A dev app exports its own profile to its panes; a copy of the session's must not block the handoff.
          ORCA_DEV_USER_DATA_PATH: sessionProfile,
          ORCA_APP_EXECUTABLE: path.join(root, 'Electron')
        },
        encoding: 'utf8'
      })

    const handedOff = run('orchestration', 'check', '--terminal', 'term_x')
    expect(handedOff.status).toBe(0)
    expect(handedOff.stdout).toBe('session orchestration check --terminal term_x')
    expect(handedOff.stderr.trim().split('\n')).toHaveLength(1)
    expect(handedOff.stderr).toContain('WARNING')
    expect(handedOff.stderr).toContain(sessionProfile)

    const started = run('open')
    expect(started.status).toBe(0)
    expect(started.stdout).toBe(`dev ${sessionProfile}`)

    // A shim whose interpreter is missing cannot run: say why instead of exiting silently.
    writeFileSync(sessionCli, '#!/nonexistent/interpreter\n')
    const broken = run('status')
    expect(broken.status).toBe(1)
    expect(broken.stderr).toContain('could not run')
  })
})
