import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { RuntimeTargetGuard } from '../../../../../shared/execution-host/runtime-target-guard'

export type { RuntimeTargetGuard }

/** Terminal creation and delayed fallbacks need a refusal predicate rather than a thrown error. */
export function isRuntimeTargetCurrent(
  guard: RuntimeTargetGuard | undefined,
  executionHostId?: ExecutionHostId
): boolean {
  try {
    guard?.assertCurrent(executionHostId)
    return true
  } catch {
    return false
  }
}

/** The RPC options that fence a queued call to the connection the guard captured. */
export function runtimeTargetGuardRequestOptions(
  guard: RuntimeTargetGuard | undefined,
  executionHostId?: ExecutionHostId
): {
  expectedEnvironmentPairingRevision?: number
  expectedEnvironmentRuntimeId?: string
  beforeSend?: () => void
} {
  if (!guard) {
    return {}
  }
  return {
    expectedEnvironmentPairingRevision: guard.expectedEnvironmentPairingRevision,
    expectedEnvironmentRuntimeId: guard.expectedEnvironmentRuntimeId,
    beforeSend: () => guard.assertCurrent(executionHostId)
  }
}
