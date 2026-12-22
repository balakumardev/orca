import type { ExecutionHostId } from './execution-host'

/** A captured action keeps its authority through preparation and queued RPC dispatch. */
export type RuntimeTargetGuard = {
  assertCurrent: (executionHostId?: ExecutionHostId) => void
  expectedEnvironmentPairingRevision?: number
  expectedEnvironmentRuntimeId?: string
}
