import type { ActivateAndRevealResult } from '@/lib/workspace/activation/worktree-activation-outcome'
import type { AgentLaunchRoute } from '@/lib/agent-session/launch/routing/agent-launch-routing'
import type { WorktreeCreationRequest } from '@/lib/workspace/creation/pending-worktree-creation'
import type { WorktreeCreationCrossWindowHandoff } from '@/lib/workspace/creation/worktree-creation-cross-window-input-sync'

export type WorktreeCreationStructuredSessionResult = {
  accepted: boolean
  cancelled: boolean
  retainedInput?: true
  activation: ActivateAndRevealResult | false
  primaryTabId: string | null
}

export type LaunchStructuredWorktreeSessionArgs = {
  creationId: string
  request: WorktreeCreationRequest
  /** Required: a non-structured route opens no session here, so the caller must have gated on it. */
  agentLaunchRoute: AgentLaunchRoute
  worktreeId: string
  shouldActivateOnCompletion: boolean
  activation: ActivateAndRevealResult | false
  primaryTabId: string | null
  /** The Setup tab this create opened. */
  setupTabId?: string
  crossWindowHandoff?: WorktreeCreationCrossWindowHandoff
}
