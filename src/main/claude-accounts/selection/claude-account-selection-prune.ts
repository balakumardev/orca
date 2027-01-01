import type { ClaudeAccountSettings } from './claude-account-selection'
import {
  normalizeClaudeRuntimeSelection,
  pruneInvalidClaudeRuntimeSelection
} from './runtime-selection'

export function pruneClaudeAccountSelection(args: {
  getSettings: () => ClaudeAccountSettings
  saveSettings: (patch: Partial<ClaudeAccountSettings>) => void
}): void {
  const settings = args.getSettings()
  const current = normalizeClaudeRuntimeSelection(settings)
  const next = pruneInvalidClaudeRuntimeSelection(current, settings.claudeManagedAccounts)
  if (
    next.host !== settings.activeClaudeManagedAccountId ||
    JSON.stringify(next) !== JSON.stringify(current)
  ) {
    try {
      args.saveSettings({
        activeClaudeManagedAccountId: next.host,
        activeClaudeManagedAccountIdsByRuntime: next
      })
    } catch (error) {
      console.warn('[claude-accounts] Could not save pruned selection:', error)
    }
  }
}
