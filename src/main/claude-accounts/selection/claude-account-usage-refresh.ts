import { hostSystemDefaultUsageId } from '../../../shared/agent-accounts/host-system-default-usage'
import type { ClaudeAccountUsage } from './claude-account-selection'
import type { ClaudeAccountSelectionTarget } from './runtime-selection'

/** Failure of a usage refresh must never undo an account change. */
export function refreshClaudeAccountUsage(
  rateLimits: ClaudeAccountUsage,
  outgoingAccountId: string | null | undefined,
  target: ClaudeAccountSelectionTarget | undefined,
  options?: { skipFetch?: boolean }
): void {
  void rateLimits
    .refreshForClaudeAccountChange(outgoingAccountId ?? undefined, target, options)
    .catch((error: unknown) => console.warn('[claude-accounts] Usage unavailable:', error))
}

/** Keeps System default's last reading on its row when no saved account was outgoing. */
export function claudeUsageAccountId(
  outgoingAccountId: string | null | undefined,
  target: ClaudeAccountSelectionTarget | undefined
): string | null | undefined {
  return outgoingAccountId ?? hostSystemDefaultUsageId('claude', target)
}
