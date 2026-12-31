import type { ClaudeAccountSettings, ClaudeAccountStore } from './claude-account-selection-types'
import { invalidateClaudeLoginRenewalChecks } from '../runtime-auth/claude-login-renewal-due'
import {
  normalizeClaudeRuntimeSelection,
  pruneInvalidClaudeRuntimeSelection
} from './runtime-selection'

export function saveClaudeAccountSettings(
  store: Pick<ClaudeAccountStore, 'updateSettings'>,
  patch: Partial<ClaudeAccountSettings>
): void {
  if (
    patch.claudeManagedAccounts ||
    patch.activeClaudeManagedAccountId !== undefined ||
    patch.activeClaudeManagedAccountIdsByRuntime
  ) {
    invalidateClaudeLoginRenewalChecks()
  }
  store.updateSettings(patch, { notifyListeners: true })
}

export function pruneClaudeAccountSelection(
  store: Pick<ClaudeAccountStore, 'getSettings'>,
  saveSettings: (patch: Partial<ClaudeAccountSettings>) => void
): void {
  const settings = store.getSettings()
  const current = normalizeClaudeRuntimeSelection(settings)
  const next = pruneInvalidClaudeRuntimeSelection(current, settings.claudeManagedAccounts)
  if (
    next.host !== settings.activeClaudeManagedAccountId ||
    JSON.stringify(next) !== JSON.stringify(current)
  ) {
    try {
      saveSettings({
        activeClaudeManagedAccountId: next.host,
        activeClaudeManagedAccountIdsByRuntime: next
      })
    } catch (error) {
      console.warn('[claude-accounts] Could not save pruned selection:', error)
    }
  }
}
