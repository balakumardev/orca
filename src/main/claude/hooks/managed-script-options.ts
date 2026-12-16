import type { AgentHookSource } from '../../../shared/agent-hook-listener/transport/agent-hook-relay'

/** The managed hook script options, with Claude-only gates enabled for Claude targets. */
export function claudeManagedScriptOptions(
  agent: string,
  source: AgentHookSource | undefined,
  spoolTools: boolean
) {
  const isClaude = agent === 'claude'
  return {
    source,
    skipWhenDevinImportsClaude: isClaude,
    skipWhenGrokImportsClaude: isClaude,
    skipWhenCursorImportsClaude: isClaude,
    decidesPreToolUse: isClaude,
    admitClaudeJobHooks: isClaude,
    spoolToolEvents: isClaude && spoolTools
  }
}
