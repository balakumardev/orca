import type { AgentHookSource } from '../../../shared/agent-hook-listener/transport/agent-hook-relay'

/** The managed hook script options, with Claude-only gates enabled for Claude targets. */
export function claudeManagedScriptOptions(
  options: { agent: string; source?: AgentHookSource },
  spoolTools: boolean
) {
  const isClaude = options.agent === 'claude'
  return {
    source: options.source,
    skipExternalClaudeHooks: isClaude,
    decidesPreToolUse: isClaude,
    admitClaudeJobHooks: isClaude,
    spoolToolEvents: isClaude && spoolTools
  }
}
