import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  getAppEnvironment,
  hasAppEnvironment,
  setAppEnvironment,
  type AppEnvironment
} from '../../../shared/app-lifecycle/app-environment'
import { OpenCodeHookService } from './hook-service'
import { installOpenCodeStatusPluginInReportedConfigDirs } from './opencode-reported-config-dir'

const PLUGIN_SOURCE = 'export default { id: "orca-opencode-status" }\n'

describe.skipIf(process.platform === 'win32')(
  'installOpenCodeStatusPluginInReportedConfigDirs',
  () => {
    let root: string
    let previousEnvironment: AppEnvironment | null

    beforeEach(() => {
      root = mkdtempSync(join(tmpdir(), 'orca-opencode-reported-config-'))
      previousEnvironment = hasAppEnvironment() ? getAppEnvironment() : null
      setAppEnvironment({
        getPath: () => join(root, 'userData'),
        getAppPath: () => root,
        getVersion: () => '0.0.0-test',
        isPackaged: () => false,
        onWillQuit: () => {},
        exit: () => {},
        getAppMetrics: () => []
      })
    })

    afterEach(() => {
      if (previousEnvironment) {
        setAppEnvironment(previousEnvironment)
      }
      rmSync(root, { recursive: true, force: true })
    })

    // Stands in for a launcher that exports its own XDG_CONFIG_HOME before starting OpenCode.
    function writeFakeCli(name: string, reportedConfigDir: string, exitCode = 0): string {
      const bin = join(root, `bin-${name}-${exitCode}`)
      mkdirSync(bin, { recursive: true })
      const cli = join(bin, name)
      writeFileSync(
        cli,
        [
          '#!/bin/sh',
          '[ "$1 $2" = "debug paths" ] || exit 2',
          `printf 'home       %s\\nconfig     %s\\n' "$HOME" '${reportedConfigDir}'`,
          `exit ${exitCode}`,
          ''
        ].join('\n')
      )
      chmodSync(cli, 0o755)
      return bin
    }

    function install(bin: string, launch?: { command: string; agent: 'opencode2' }): Promise<void> {
      return installOpenCodeStatusPluginInReportedConfigDirs({
        ptyId: 'pty-1',
        service: new OpenCodeHookService(() => PLUGIN_SOURCE),
        defaultConfigDir: join(root, 'config', 'opencode'),
        launchCommand: launch?.command,
        options: { agentsOnPath: new Set(['opencode2']), launchAgent: launch?.agent },
        env: { PATH: bin, HOME: root },
        shellConfigHome: undefined
      })
    }

    it('installs the plugin where a plain shell OpenCode CLI reports its config', async () => {
      const reportedConfigDir = join(root, 'opencode2-config', 'opencode')
      await install(writeFakeCli('opencode2', reportedConfigDir))

      expect(
        readFileSync(join(reportedConfigDir, 'plugins', 'orca-opencode-status.js'), 'utf8')
      ).toBe(PLUGIN_SOURCE)
    })

    it('installs nothing when the probe fails, and never runs a launcher override', async () => {
      const failedConfigDir = join(root, 'failed-config', 'opencode')
      const launcherConfigDir = join(root, 'launcher-config', 'opencode')
      await install(writeFakeCli('opencode2', failedConfigDir, 1))
      // A launcher such as bunx would take `debug paths` as its own arguments.
      await install(writeFakeCli('bunx', launcherConfigDir), {
        command: 'bunx @opencode/cli',
        agent: 'opencode2'
      })

      expect(existsSync(failedConfigDir)).toBe(false)
      expect(existsSync(launcherConfigDir)).toBe(false)
    })
  }
)
