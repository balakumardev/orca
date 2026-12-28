import { app } from 'electron'
import { mainProcessState as state } from '../main-process-state'
import { hookServerSettings } from '../../agent-hooks/installation/agent-hook-host-settings'
import { agentHookServerStartOptions } from './agent-hook-server-start-options'

/** Applies fork source-update host rules, then the ordinary settings-derived hook options. */
export function agentHookServerStartupOptions(
  settings: Parameters<typeof agentHookServerStartOptions>[0]['settings']
) {
  return {
    ...agentHookServerStartOptions({
      isPackaged: app.isPackaged,
      isServeMode: state.isServeMode,
      settings,
      userDataPath: app.getPath('userData'),
      devAgentHookEndpointNamespace: state.devAgentHookEndpointNamespace
    }),
    ...hookServerSettings(settings, () => state.core.runtime)
  }
}
