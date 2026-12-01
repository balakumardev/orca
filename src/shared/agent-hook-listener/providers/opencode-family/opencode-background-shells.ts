import { agentChildWorkLivenessFromEvidence } from '../../../agent-status/child-work/agent-status-child-work-liveness'
import { normalizeBackgroundCommandsField } from '../../../agent-status/contracts/agent-status-field-normalization'
import type { ParsedAgentStatusPayload } from '../../../agent-status/contracts/agent-status-types'
import {
  foldAgentLeadStatus,
  heldTurnCountsAsFinished
} from '../../../agent-status/lifecycle/agent-lead-status-fold'
import type { AgentMainAgentStatus } from '../../../agent-status/lifecycle/main-agent-status'
import { runsOrcaOrchestrationWait } from '../../../cli/orca-cli-invocations'
import { redactString } from '../../../observability/redactor'
import type { HookListenerState } from '../../listener-state'

type OpenCodeBackgroundShellFields = Pick<
  ParsedAgentStatusPayload,
  'workingMode' | 'backgroundCommands' | 'turnCompletedAt'
>

/** The row fields that live background shells add to a finished OpenCode turn, which the plugin reports as `background_commands`. */
export function openCodeBackgroundShellFields(
  state: HookListenerState,
  paneKey: string,
  eventName: unknown,
  hookPayload: Record<string, unknown>,
  mainAgent: AgentMainAgentStatus | undefined
): OpenCodeBackgroundShellFields {
  if (eventName === 'SessionIdle') {
    // The all-clear restates the held turn's stamp so the turn end is announced only once.
    const previous = state.lastStatusByPaneKey.get(paneKey)?.payload
    return previous?.workingMode === 'monitoring'
      ? { turnCompletedAt: previous.turnCompletedAt }
      : {}
  }
  if (eventName !== 'SessionBusy' || mainAgent?.state !== 'done') {
    return {}
  }
  const reported = Array.isArray(hookPayload.background_commands)
    ? hookPayload.background_commands.filter(
        (command): command is string => typeof command === 'string'
      )
    : []
  // A shell blocked on `orca orchestration check --wait` waits on worker agents, so it is agent work and is never listed, as in Claude.
  const commands = normalizeBackgroundCommandsField(
    reported
      .filter((command) => !runsOrcaOrchestrationWait(command))
      .map((command) => redactString(command.trim())),
    'working'
  )
  // Shells alone make the same monitoring hold that Claude's background shells do.
  const held = foldAgentLeadStatus({
    leadState: 'done',
    childWorkLiveness: agentChildWorkLivenessFromEvidence({
      hasWaitingChildWork: false,
      hasLiveAgentWork: reported.some(runsOrcaOrchestrationWait),
      hasLiveNonAgentWork: commands !== undefined
    })
  })
  if (held.workingMode !== 'monitoring') {
    return {}
  }
  // A held turn is announced when it ends, except a cancelled one, as Claude does.
  const announced =
    mainAgent.outcome !== 'cancellation' && heldTurnCountsAsFinished(held, mainAgent.outcome, false)
  return {
    workingMode: held.workingMode,
    backgroundCommands: commands,
    ...(announced ? { turnCompletedAt: mainAgent.stateStartedAt } : {})
  }
}
