import type { ClaudeRateLimitAccountsState } from '../../../shared/agent-accounts/managed-account-types'
import {
  normalizeManagedAccountDisplayName,
  withManagedAccountDisplayName
} from '../../../shared/agent-accounts/managed-account-display-names'
import type { ClaudeAccountSettings } from './claude-account-selection'

export function renameClaudeAccount(
  deps: {
    getSettings: () => ClaudeAccountSettings
    saveSettings: (patch: Partial<ClaudeAccountSettings>) => void
    list: () => ClaudeRateLimitAccountsState
  },
  accountId: string,
  displayName: string | null
): ClaudeRateLimitAccountsState {
  const names = withManagedAccountDisplayName(
    deps.getSettings().managedAccountDisplayNames,
    'claude',
    accountId,
    normalizeManagedAccountDisplayName(displayName)
  )
  if (names) {
    deps.saveSettings({ managedAccountDisplayNames: names })
  }
  return deps.list()
}
