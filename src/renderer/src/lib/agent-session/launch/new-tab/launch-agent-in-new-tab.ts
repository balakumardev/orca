import {
  agentLaunchCheckSettingsMessage,
  notifyAgentLaunchFailure
} from '@/lib/agent-session/launch/failure/agent-launch-failure'
import { refuseAgentTabLaunch } from './launch-agent-tab-refusal'
import type { LaunchAgentInNewTabArgs } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab-args'
import { openAgentInNewTab } from './launch-agent-in-new-tab-opener'
import type { AgentTabLaunchOutcome } from './launch-agent-in-new-tab-host-agents'

/**
 * Create a new terminal tab and queue the agent's launch command, optionally
 * with an initial prompt.
 *
 * Submission mode follows `promptInjectionMode`: argv/flag agents fold the
 * prompt into the launch command; followup-path agents launch empty and get a
 * post-ready draft paste. Callers can override via `promptDelivery`.
 *
 * Returns `null` for cancellation; preparation failures return a notified refusal.
 */
export function launchAgentInNewTabWithOutcome(
  args: LaunchAgentInNewTabArgs,
  notifyFailure = true
): AgentTabLaunchOutcome {
  const notify = () => notifyAgentLaunchFailure(args.agent)
  try {
    return openAgentInNewTab(args, notifyFailure, notify, launchAgentInNewTabWithOutcome)
  } catch {
    return refuseAgentTabLaunch(args, agentLaunchCheckSettingsMessage(), notify, notifyFailure)
  }
}
