import { isAgentStatusHooksEnabled } from '../../../shared/agent-hook-listener/configuration/agent-status-hooks-setting'
import { isManagedSourceUpdateHost } from '../../updater/custom/source-update-host-mode'
import type { HookServerStartOptions } from '../../agent-hooks/server/transport/hook-server-start-options'

type AgentHookServerStartOptionsInput = {
  isPackaged: boolean
  isServeMode: boolean
  settings: Parameters<typeof isAgentStatusHooksEnabled>[0]
  userDataPath: string
  devAgentHookEndpointNamespace: string | undefined
}

/**
 * Surviving agents retain the packaged profile's endpoint and session cache across source builds, so a
 * managed source-update host starts hooks as production and drops the per-worktree dev namespace.
 */
export function agentHookServerStartOptions({
  isPackaged,
  isServeMode,
  settings,
  userDataPath,
  devAgentHookEndpointNamespace
}: AgentHookServerStartOptionsInput): HookServerStartOptions {
  const managedSource = isManagedSourceUpdateHost({ isPackaged, isServeMode })
  return {
    statusHooksEnabled: isAgentStatusHooksEnabled(settings),
    env: isPackaged || managedSource ? 'production' : 'development',
    // Hooks read this file at invocation to reach the new process after restart; dev worktrees share orca-dev.
    userDataPath,
    endpointNamespace: managedSource ? undefined : devAgentHookEndpointNamespace
  }
}
