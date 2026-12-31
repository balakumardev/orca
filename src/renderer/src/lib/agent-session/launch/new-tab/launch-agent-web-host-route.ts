import type { LaunchAgentInNewTabArgs } from './launch-agent-in-new-tab-args'
import type { AgentTabLaunchOutcome } from './launch-agent-in-new-tab-host-agents'
import type { AgentStartupShell } from '../../../../../../shared/agent-launch/startup/tui-agent-startup-shell'
import type { TuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent'
import { isWebRuntimeSessionActive } from '@/runtime/web-session-tabs-sync/identity/web-runtime-session-environment'
import { launchAgentInWebHostTab } from './launch-agent-web-host-tab'

type WebHostRouteInput = {
  args: LaunchAgentInNewTabArgs
  agent: TuiAgent
  runtimeEnvironmentId: string | null
  executionContext: { resolvedLaunchPlatform: NodeJS.Platform; queuedShell?: AgentStartupShell }
  trimmedPrompt: string
  promptDelivery: LaunchAgentInNewTabArgs['promptDelivery'] & string
  hasPrompt: boolean
}

/** Drives a host-published web session tab; undefined hands the launch back to local routes. */
export function launchAgentInWebRuntimeSession(
  input: WebHostRouteInput
): AgentTabLaunchOutcome | null | undefined {
  if (!isWebRuntimeSessionActive(input.runtimeEnvironmentId)) {
    return undefined
  }
  const { args } = input
  if (args.beforeSurfaceOpen?.({ kind: 'host-published' }) === false) {
    return null
  }
  const webHostDelivery = launchAgentInWebHostTab({
    agent: input.agent,
    worktreeId: args.worktreeId,
    environmentId: input.runtimeEnvironmentId,
    workspaceExecutionHostId: args.workspaceExecutionHostId,
    // Main must recheck this identity after the queued terminal request is released.
    targetGuard: args.targetGuard,
    groupId: args.groupId,
    cwd: args.initialCwd,
    ...(args.trustWorktreeId ? { trustWorktreeId: args.trustWorktreeId } : {}),
    sessionOptions: args.sessionOptions,
    prompt: input.trimmedPrompt,
    promptDelivery: input.promptDelivery,
    agentArgs: args.actionAgentArgs === undefined ? args.agentArgs : undefined,
    actionAgentArgs: args.actionAgentArgs,
    launchPlatform: input.executionContext.resolvedLaunchPlatform,
    launchShell: input.executionContext.queuedShell,
    viewMode: 'terminal',
    ...(args.activate === false ? { activate: args.activate } : {}),
    onPromptDelivered: args.onPromptDelivered,
    onPromptDeliveryUnconfirmed: args.onPromptDeliveryUnconfirmed
  })
  return {
    surface: { kind: 'host-published' },
    terminalCompletion: webHostDelivery,
    pasteDraftAfterLaunch: false,
    ...(input.hasPrompt ? { promptDeliveryResult: webHostDelivery } : {})
  }
}
