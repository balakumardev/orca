import { spawnSync } from 'node:child_process'
import { accessSync, constants, readFileSync, realpathSync, statSync } from 'node:fs'
import path from 'node:path'
import {
  getAppDataDir,
  readDevInstanceRecord,
  resolveDevCliUserDataPath,
  sameFilesystemPath
} from '../instance-isolation/dev-instance-isolation.mjs'

// Groups Orca's own pointers and worker preambles name, plus `status`. `open` and `serve` start a dev app, so they never hand off.
const HANDOFF_COMMANDS = new Set(['orchestration', 'terminal', 'status'])
// PRIMARY_RUNTIME_METADATA_FILE in src/shared/remote-runtime/bootstrap/runtime-bootstrap.ts.
const RUNTIME_METADATA_FILE = 'orca-runtime.json'
const PRODUCTION_PROFILE_DIR_NAME = 'orca'

// A recycled pid or an EPERM counts as alive: a dev-app check then skips the handoff, and a stale session runtime hands off to a shim that reports it.
function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false
  }
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

function hasLiveRuntime(userDataPath) {
  try {
    return isPidAlive(
      JSON.parse(readFileSync(path.join(userDataPath, RUNTIME_METADATA_FILE), 'utf8'))?.pid
    )
  } catch {
    return false
  }
}

// A dev app still starting has no runtime file yet, and the profile resolver ignores a custom profile's record.
function devAppIsRunning(repoRoot) {
  const record = readDevInstanceRecord(repoRoot)
  return Boolean(record && (isPidAlive(record.runnerPid) || hasLiveRuntime(record.userData)))
}

function isRunnableFile(candidate) {
  try {
    if (!statSync(candidate).isFile()) {
      return false
    }
    accessSync(candidate, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/**
 * The session's own CLI, or null. An `orca-dev` run from a pane of an unpackaged app on the production
 * profile has nothing to reach when no dev app is up, so these commands go to that app's CLI instead of failing.
 * Anything that asks for a dev target (a different ORCA_DEV_USER_DATA_PATH, ORCA_DEV_PROFILE, ORCA_DEV_CLI_ENTRY_PATH)
 * or a running dev app of this checkout wins.
 */
export function resolveSessionCliHandoff({
  repoRoot,
  argv,
  selfPath,
  env = process.env,
  platform = process.platform
}) {
  const sessionProfile = env.ORCA_USER_DATA_PATH
  if (
    platform === 'win32' ||
    !sessionProfile ||
    env.ORCA_DEV_PROFILE ||
    env.ORCA_DEV_CLI_ENTRY_PATH
  ) {
    return null
  }
  if (!HANDOFF_COMMANDS.has(argv.find((arg) => !arg.startsWith('-')))) {
    return null
  }
  // Accepts every profile dev-cli-profile.ts counts as production (it folds case on macOS only), plus the same folder reached through a symlink, which sameFilesystemPath resolves.
  const fold = (value) => (platform === 'darwin' ? value.toLowerCase() : value)
  const productionProfile = path.join(getAppDataDir(env, platform), PRODUCTION_PROFILE_DIR_NAME)
  if (
    !sameFilesystemPath(fold(sessionProfile), fold(productionProfile), platform) ||
    !hasLiveRuntime(sessionProfile)
  ) {
    return null
  }
  // An unpackaged app started through its CLI shim has this pinned to its own profile (pinLaunchUserDataPath) and its panes inherit it: no dev target.
  const devEnv = { ...env }
  if (devEnv.ORCA_DEV_USER_DATA_PATH) {
    if (!sameFilesystemPath(fold(devEnv.ORCA_DEV_USER_DATA_PATH), fold(sessionProfile), platform)) {
      return null
    }
    delete devEnv.ORCA_DEV_USER_DATA_PATH
  }
  if (
    devAppIsRunning(repoRoot) ||
    hasLiveRuntime(resolveDevCliUserDataPath({ repoRoot, env: devEnv, platform }))
  ) {
    return null
  }
  // Only an unpackaged app writes this shim, but one left on the profile also reaches a packaged app that runs there later (at worst a CLI older than the app).
  const sessionCli = path.join(sessionProfile, 'cli', 'bin', 'orca')
  return isRunnableFile(sessionCli) && realpathSync(sessionCli) !== realpathSync(selfPath)
    ? sessionCli
    : null
}

export function runSessionCli(sessionCli, argv, env = process.env) {
  // JSON-quoted so a path with control characters cannot rewrite the terminal.
  console.error(
    `orca-dev: WARNING: no dev app of this checkout is running, so this goes to the Orca app on ${JSON.stringify(env.ORCA_USER_DATA_PATH)} through ${JSON.stringify(sessionCli)}`
  )
  const result = spawnSync(sessionCli, argv, { stdio: 'inherit', env })
  if (result.error) {
    console.error(`orca-dev: could not run ${JSON.stringify(sessionCli)}: ${result.error.message}`)
  }
  if (result.signal) {
    process.kill(process.pid, result.signal)
  }
  process.exit(result.status ?? (result.error ? 1 : 0))
}
