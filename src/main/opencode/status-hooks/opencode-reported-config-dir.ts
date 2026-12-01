import { createHash } from 'node:crypto'
import path from 'node:path'
import { runProcess } from '@orca/process-host'
import { isTuiAgentEnabled } from '../../../shared/agent-launch/catalog/tui-agent-selection'
import { getAgentLaunchExecutableName } from '../../../shared/agent-launch/startup/agent-command-line-intent'
import { resolveCommandOnLocalPath } from '../../ipc/command-path/command-path-resolver'
import type { BuildPtyHostEnvOptions } from '../../ipc/pty/host-env/types'
import { getOpenCodeLaunchExecutable } from '../model-launch/opencode-launch-capabilities'
import type { OpenCodeHookService } from './hook-service'

/** A pane whose plugin `applyOpenCodeStatusPluginEnv` just installed into `defaultConfigDir`. */
export type OpenCodeReportedConfigDirInstall = {
  ptyId: string
  service: OpenCodeHookService
  defaultConfigDir: string
  launchCommand: string | undefined
  options: Pick<BuildPtyHostEnvOptions, 'launchAgent' | 'agentsOnPath' | 'disabledTuiAgents'>
  /** The pane's execution env; `shellConfigHome` overrides its XDG_CONFIG_HOME as for the default dir. */
  env: NodeJS.ProcessEnv
  shellConfigHome: string | undefined
}

const OPENCODE_CLIS = ['opencode', 'opencode2'] as const
const PROBE_TTL_MS = 60_000
const MAX_CACHED_PROBES = 64
const probes = new Map<string, { expiresAt: number; configDir: Promise<string | null> }>()

/** The `config` row of `opencode debug paths`, which both OpenCode majors print. */
const CONFIG_ROW_RE = /^config[ \t]+(\S(?:.*\S)?)[ \t]*$/m

/** A launcher exporting its own XDG_CONFIG_HOME moves the CLI's config dir, so also install where the CLI reports it. */
export async function installOpenCodeStatusPluginInReportedConfigDirs(
  install: OpenCodeReportedConfigDirInstall
): Promise<void> {
  const env = probeEnvironment(install)
  await Promise.all(
    probedCommands(install).map(async (command) => {
      const configDir = await probeReportedConfigDir(command, env)
      if (!configDir || path.resolve(configDir) === path.resolve(install.defaultConfigDir)) {
        return
      }
      // With no source directory, buildPtyEnv is the canonical install into the dir it is given.
      try {
        install.service.buildPtyEnv(install.ptyId, undefined, configDir)
      } catch (error) {
        // buildPtyEnv swallows write errors itself; nothing else may reject this unawaited install.
        console.warn('[OpenCode] Status plugin install threw for CLI config dir:', configDir, error)
      }
    })
  )
}

/** An OpenCode launch's own CLI; any other pane (plain shell, another agent) can start every enabled OpenCode on PATH. */
function probedCommands(install: OpenCodeReportedConfigDirInstall): string[] {
  const { launchAgent, agentsOnPath, disabledTuiAgents } = install.options
  const launchExecutable = getOpenCodeLaunchExecutable(install.launchCommand, launchAgent)
  if (launchExecutable) {
    const name = getAgentLaunchExecutableName(install.launchCommand)
    // A launcher such as `bunx @opencode/cli` would take `debug paths` as its own arguments.
    return name === 'opencode' || name === 'opencode2' ? [launchExecutable] : []
  }
  return OPENCODE_CLIS.filter(
    (agent) => agentsOnPath?.has(agent) === true && isTuiAgentEnabled(agent, disabledTuiAgents)
  )
}

// Pane and hook variables cannot change the paths a CLI reports, and would split the cache per pane.
function probeEnvironment(install: OpenCodeReportedConfigDirInstall): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries({
    ...install.env,
    XDG_CONFIG_HOME: install.shellConfigHome ?? install.env.XDG_CONFIG_HOME
  })) {
    // The caller saw no OPENCODE_CONFIG_DIR in the pane; an inherited retired one would redirect the report.
    if (value !== undefined && !key.startsWith('ORCA_') && key !== 'OPENCODE_CONFIG_DIR') {
      env[key] = value
    }
  }
  return env
}

function probeReportedConfigDir(command: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  const key = createHash('sha256')
    .update(
      JSON.stringify([
        command,
        Object.entries(env).sort(([left], [right]) => left.localeCompare(right))
      ])
    )
    .digest('hex')
  const cached = probes.get(key)
  if (cached && cached.expiresAt > Date.now()) {
    return cached.configDir
  }
  const configDir = runReportedConfigDirProbe(command, env)
  probes.delete(key)
  probes.set(key, { expiresAt: Date.now() + PROBE_TTL_MS, configDir })
  if (probes.size > MAX_CACHED_PROBES) {
    const oldest = probes.keys().next().value
    if (oldest !== undefined) {
      probes.delete(oldest)
    }
  }
  return configDir
}

async function runReportedConfigDirProbe(
  command: string,
  env: NodeJS.ProcessEnv
): Promise<string | null> {
  try {
    const executablePath = await resolveCommandOnLocalPath(command, { env })
    if (!executablePath) {
      return null
    }
    // As in the version probe, the CLI's own directory leads PATH so an npm shim finds its runtime.
    const pathKey = process.platform === 'win32' && env.Path !== undefined ? 'Path' : 'PATH'
    const executableDir = path.dirname(executablePath)
    const inheritedPath = env[pathKey]
    const result = await runProcess({
      program: executablePath,
      args: ['debug', 'paths'],
      env: {
        ...env,
        [pathKey]: inheritedPath
          ? `${executableDir}${path.delimiter}${inheritedPath}`
          : executableDir
      },
      timeoutMs: 5_000,
      maxOutputBytes: 8_192
    })
    const configDir =
      result.code === 0 && !result.timedOut ? CONFIG_ROW_RE.exec(result.stdout)?.[1] : undefined
    return configDir && path.isAbsolute(configDir) ? configDir : null
  } catch {
    return null
  }
}
