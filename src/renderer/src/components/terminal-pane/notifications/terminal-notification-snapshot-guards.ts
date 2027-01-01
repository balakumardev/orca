import { shareCompatibleTitleIdentityGroup } from '#shared/agent-status/title/agent-title-owner'
import { isFreshNonDoneAgentStatus } from '#shared/agent-status/contracts/agent-status-freshness'
import type {
  AgentStatusEntry,
  AgentStatusState
} from '#shared/agent-status/contracts/agent-status-types'
import { withApprovalTitle } from '#shared/orchestration/workers/dispatched-worker-attention'

export type CompletionTurnEvent = {
  terminalTitle?: string
}

export const AGENT_NOTIFICATION_SNAPSHOT_MAX_AGE_MS = 10_000

/** Only a hook row proves a finish its coordinator hears about; a title waiting for approval outranks one. */
export function completionTurnState(
  event: CompletionTurnEvent,
  agentStatus: Pick<AgentStatusEntry, 'state'> | undefined
): AgentStatusState | undefined {
  // A title-only stop, or an agent that died mid-turn, reported to no one, so the person hears it.
  return withApprovalTitle(agentStatus?.state, event.terminalTitle)
}

export function agentSnapshotMatchesExplicitTitle(
  snapshot: { agentType?: string | null } | undefined,
  explicitTitleAgentType: string | null
): boolean {
  return !snapshot || !explicitTitleAgentType || snapshot.agentType === explicitTitleAgentType
}

export function hasFreshActiveHookStatus(
  snapshot: Pick<AgentStatusEntry, 'state' | 'updatedAt' | 'agentType'> | undefined,
  explicitTitleAgentType: string | null
): boolean {
  // Pi titles can wrap a live OMP hook; compatible-group frames do not prove pane reuse.
  const titleNamesDifferentKnownAgent =
    explicitTitleAgentType &&
    snapshot?.agentType &&
    snapshot.agentType !== 'unknown' &&
    !shareCompatibleTitleIdentityGroup(snapshot.agentType, explicitTitleAgentType)
  return Boolean(isFreshNonDoneAgentStatus(snapshot) && !titleNamesDifferentKnownAgent)
}
