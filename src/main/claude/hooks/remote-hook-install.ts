import type { SFTPWrapper } from 'ssh2'
import type {
  AgentHookInstallStatus,
  AgentHookTarget
} from '../../../shared/agent-hook-listener/configuration/agent-hook-types'
import { errorMessage } from '../../../shared/errors/error-message'
import { hooksJsonErrorStatus } from '../../agent-hooks/installation/configuration/hooks-json-read'
import {
  readHooksJsonRemoteWithRaw,
  writeHooksJsonRemote
} from '../../agent-hooks/installation/configuration/hooks-json-remote'
import { writeManagedScriptRemote } from '../../agent-hooks/installation/scripts/managed-script-write-remote'
import { removeClaudeAgentViewRemote } from '../agent-view/agent-view-install'
import { getPosixManagedEventHook } from './claude-managed-event-hook'
import type { ClaudeManagedHookPlan } from './claude-managed-hook-events'
import {
  applyManagedHooks,
  getPosixManagedScriptFileName,
  getRemoteConfigPath,
  type ClaudeCompatibleHookSettings
} from './hook-settings'
import { isPosixOnlyRemoteHook } from './posix-only-hook-location'

export type ClaudeHookInstallOptions = {
  claudeVersion?: string
  /** Leaves out Orca's PermissionRequest hook, which disables a variable this host uses. */
  skipsPermissionGuard?: boolean
  spoolClaudeToolEvents?: boolean
  shouldContinue?: () => boolean
}

export type RemoteClaudeHookInstallContext = {
  agent: AgentHookTarget
  displayName: string
  settings: ClaudeCompatibleHookSettings
  managedScript: (target?: 'local' | 'posix', spoolTools?: boolean) => string
  managedHookPlan: (
    options: ClaudeHookInstallOptions,
    posixScript?: boolean
  ) => ClaudeManagedHookPlan
  settingsKeptChanging: (configPath: string) => AgentHookInstallStatus
  maxSettingsWriteAttempts: number
}

export async function installRemoteClaudeHooks(
  context: RemoteClaudeHookInstallContext,
  sftp: SFTPWrapper,
  remoteHome: string,
  options: ClaudeHookInstallOptions = {}
): Promise<AgentHookInstallStatus> {
  // Remote hook installation targets POSIX hosts regardless of the client platform.
  const remoteConfigPath = getRemoteConfigPath(remoteHome, context.settings)
  const remoteScriptFileName = getPosixManagedScriptFileName(context.settings)
  const remoteScriptPath = `${remoteHome.replace(/\/$/, '')}/.orca/agent-hooks/${remoteScriptFileName}`
  try {
    const posixOnly = await isPosixOnlyRemoteHook(context.agent, sftp, remoteConfigPath)
    for (let attempt = 0; attempt < context.maxSettingsWriteAttempts; attempt++) {
      const { raw, config } = await readHooksJsonRemoteWithRaw(sftp, remoteConfigPath)
      if (!config) {
        return {
          agent: context.agent,
          state: 'error',
          configPath: remoteConfigPath,
          managedHooksPresent: false,
          detail: `Could not parse remote ${context.displayName} settings.json`
        }
      }

      // Settings resolve HOME at runtime; SFTP writes to the discovered remote home.
      const nextConfig = applyManagedHooks(
        config,
        (eventName) => getPosixManagedEventHook(eventName, remoteScriptPath, posixOnly),
        remoteScriptFileName,
        context.managedHookPlan(options, true),
        true
      )

      // Publish scripts before settings can reference them.
      const script = context.managedScript('posix', options.spoolClaudeToolEvents)
      await writeManagedScriptRemote(sftp, remoteScriptPath, script)
      // Remote relays lack the statusline route, and remote account usage cannot be attributed locally.
      const written = await writeHooksJsonRemote(sftp, remoteConfigPath, nextConfig, {
        computedFrom: raw
      })
      if (!written) {
        continue
      }
      if (context.agent === 'claude') {
        await removeClaudeAgentViewRemote(sftp, remoteConfigPath).catch((error: unknown) => {
          console.warn('[agent-hooks] Remote Claude agent view migration failed', error)
        })
      }

      return {
        agent: context.agent,
        state: 'installed',
        configPath: remoteConfigPath,
        managedHooksPresent: true,
        detail: null
      }
    }
    return context.settingsKeptChanging(remoteConfigPath)
  } catch (err) {
    return hooksJsonErrorStatus(context.agent, remoteConfigPath, errorMessage(err))
  }
}
