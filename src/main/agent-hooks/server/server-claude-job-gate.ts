import type { AgentHookSource } from '../../../shared/agent-hook-listener/transport/agent-hook-relay'
import { ClaudeJobContinuationGate } from './claude-job-continuation-gate'
import { AgentHookServerClaudeStatusLineModel } from './server-claude-statusline-model'

export abstract class AgentHookServerClaudeJobGate extends AgentHookServerClaudeStatusLineModel {
  private readonly claudeJobs = new ClaudeJobContinuationGate({
    tracker: this.claudeContinuations,
    rows: () => this.state.lastStatusByPaneKey,
    leadSession: (paneKey) => this.state.claudePromptTurnsByPaneKey.get(paneKey)?.sessionId,
    epoch: () => `${this.token}:${this.statusHookGeneration}:${this.statusHooksEnabled}`
  })

  /** The HTTP handler's first seam: a Claude daemon job's hook is admitted (its body stripped of the
   *  worker's process) or answered as handled and dropped; every other hook goes straight on. */
  protected override ingestTmuxHook(source: AgentHookSource, body: unknown): Promise<boolean> {
    const dropped = this.claudeJobs.gate(source, body)
    return dropped
      ? dropped.then((drop) => drop || super.ingestTmuxHook(source, body))
      : super.ingestTmuxHook(source, body)
  }
}
