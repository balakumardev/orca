import type { TuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent'
import { resolveAgentStartupPlanInputs } from '../../../../../../shared/agent-launch/startup/agent-startup-plan-inputs'
import type { AgentStartupShell } from '../../../../../../shared/agent-launch/startup/tui-agent-startup-shell'
import { planLaunchAgentStartupPrompt } from '@/lib/agent-session/launch/prompt/launch-agent-startup-prompt-plan'
import { readAgentLaunchPreferencesForWorktree } from '@/runtime/agent-launch-settings/use-host-agent-launch-preferences'
import type { LaunchAgentInNewTabArgs } from './launch-agent-in-new-tab-args'
import type { agentTabLaunchStore } from './launch-agent-execution-context'

export function buildTerminalStartupPlan(args: {
  store: ReturnType<typeof agentTabLaunchStore>
  agent: TuiAgent
  worktreeId: string
  agentArgs: LaunchAgentInNewTabArgs['agentArgs']
  sessionOptions: LaunchAgentInNewTabArgs['sessionOptions']
  sessionOptionsYieldToAgentArgs?: LaunchAgentInNewTabArgs['sessionOptionsYieldToAgentArgs']
  resolvedLaunchPlatform: NodeJS.Platform
  queuedShell: AgentStartupShell | undefined
  isRemote: boolean
  trimmedPrompt: string
  promptDelivery: NonNullable<LaunchAgentInNewTabArgs['promptDelivery']>
  isFollowupPath: boolean
}) {
  const {
    store,
    agent,
    worktreeId,
    agentArgs,
    sessionOptions,
    sessionOptionsYieldToAgentArgs,
    resolvedLaunchPlatform,
    queuedShell,
    isRemote,
    trimmedPrompt,
    promptDelivery,
    isFollowupPath
  } = args
  const buildStartup = (
    agentLaunchChoices = readAgentLaunchPreferencesForWorktree(store, worktreeId).agentLaunchChoices
  ) =>
    planLaunchAgentStartupPrompt({
      base: resolveAgentStartupPlanInputs({
        agent,
        settings: { ...store.settings, agentLaunchChoices },
        agentArgs,
        sessionOptions,
        sessionOptionsYieldToAgentArgs,
        platform: resolvedLaunchPlatform,
        shell: queuedShell,
        isRemote
      }),
      prompt: trimmedPrompt,
      promptDelivery,
      isFollowupPath
    })
  return buildStartup()
}
