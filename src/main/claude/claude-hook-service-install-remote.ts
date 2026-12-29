import type { SFTPWrapper } from 'ssh2'
import type { AgentHookInstallStatus } from '../../shared/agent-hook-listener/configuration/agent-hook-types'
import { errorMessage } from '../../shared/errors/error-message'
import { hooksJsonErrorStatus } from '../agent-hooks/installation/configuration/hooks-json-read'
import {
  readHooksJsonRemoteWithRaw,
  writeHooksJsonRemote
} from '../agent-hooks/installation/configuration/hooks-json-remote'
import { writeManagedScriptRemote } from '../agent-hooks/installation/scripts/managed-script-write-remote'
import { removeClaudeAgentViewRemote } from './agent-view/agent-view-install'
import { getPosixManagedEventHook } from './hooks/claude-managed-event-hook'
import {
  applyManagedHooks,
  getPosixManagedScriptFileName,
  getRemoteConfigPath
} from './hooks/hook-settings'
import { isPosixOnlyRemoteHook } from './hooks/posix-only-hook-location'
import {
  MAX_SETTINGS_WRITE_ATTEMPTS,
  type ClaudeHookInstallOptions,
  type ClaudeHookServiceOptions,
  type ClaudeManagedHookPlan
} from './claude-hook-service-options'

export async function installRemoteClaudeHook(
  sftp: SFTPWrapper,
  remoteHome: string,
  options: ClaudeHookInstallOptions,
  service: {
    options: ClaudeHookServiceOptions
    managedHookPlan: (
      options: ClaudeHookInstallOptions,
      posixScript?: boolean
    ) => ClaudeManagedHookPlan
    managedScript: (target?: 'local' | 'posix', spoolTools?: boolean) => string
    settingsKeptChanging: (configPath: string) => AgentHookInstallStatus
  }
): Promise<AgentHookInstallStatus> {
  // Remote hook installation targets POSIX hosts regardless of the client platform.
  const remoteConfigPath = getRemoteConfigPath(remoteHome, service.options.settings)
  const remoteScriptFileName = getPosixManagedScriptFileName(service.options.settings)
  const remoteScriptPath = `${remoteHome.replace(/\/$/, '')}/.orca/agent-hooks/${remoteScriptFileName}`
  try {
    const posixOnly = await isPosixOnlyRemoteHook(service.options.agent, sftp, remoteConfigPath)
    for (let attempt = 0; attempt < MAX_SETTINGS_WRITE_ATTEMPTS; attempt++) {
      const { raw, config } = await readHooksJsonRemoteWithRaw(sftp, remoteConfigPath)
      if (!config) {
        return {
          agent: service.options.agent,
          state: 'error',
          configPath: remoteConfigPath,
          managedHooksPresent: false,
          detail: `Could not parse remote ${service.options.displayName} settings.json`
        }
      }

      // Settings resolve HOME at runtime; SFTP writes to the discovered remote home.
      const nextConfig = applyManagedHooks(
        config,
        (eventName) => getPosixManagedEventHook(eventName, remoteScriptPath, posixOnly),
        remoteScriptFileName,
        service.managedHookPlan(options, true),
        true
      )

      // Publish scripts before settings can reference them.
      const script = service.managedScript('posix', options.spoolClaudeToolEvents)
      await writeManagedScriptRemote(sftp, remoteScriptPath, script)
      // Remote relays lack the statusline route, and remote account usage cannot be attributed locally.
      const written = await writeHooksJsonRemote(sftp, remoteConfigPath, nextConfig, {
        computedFrom: raw
      })
      if (!written) {
        continue
      }
      if (service.options.agent === 'claude') {
        await removeClaudeAgentViewRemote(sftp, remoteConfigPath).catch((error: unknown) => {
          console.warn('[agent-hooks] Remote Claude agent view migration failed', error)
        })
      }

      return {
        agent: service.options.agent,
        state: 'installed',
        configPath: remoteConfigPath,
        managedHooksPresent: true,
        detail: null
      }
    }
    return service.settingsKeptChanging(remoteConfigPath)
  } catch (err) {
    return hooksJsonErrorStatus(service.options.agent, remoteConfigPath, errorMessage(err))
  }
}
