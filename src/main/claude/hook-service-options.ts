import type { AgentHookSource } from '../../shared/agent-hook-listener/transport/agent-hook-relay'
import type { AgentHookTarget } from '../../shared/agent-hook-listener/configuration/agent-hook-types'
import { CLAUDE_HOOK_SETTINGS } from './hooks/hook-settings'
import type { ClaudeCompatibleHookSettings } from './hooks/hook-settings'
import type { ClaudeManagedHookPlan } from './hooks/claude-managed-hook-events'

export type ClaudeHookServiceOptions = {
  agent: AgentHookTarget
  displayName: string
  settings: ClaudeCompatibleHookSettings
  source?: AgentHookSource
  hookPlan?: ClaudeManagedHookPlan
}

export type ClaudeHookInstallOptions = {
  claudeVersion?: string
  spoolClaudeToolEvents?: boolean
}

export type ClaudeHookTargetOptions = ClaudeHookInstallOptions & {
  configDir?: string
}

export const DEFAULT_CLAUDE_HOOK_SERVICE_OPTIONS: ClaudeHookServiceOptions = {
  agent: 'claude',
  displayName: 'Claude',
  settings: CLAUDE_HOOK_SETTINGS
}
