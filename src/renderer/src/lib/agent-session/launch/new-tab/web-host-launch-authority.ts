import { getRuntimeEnvironmentRevision } from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import { lastVerifiedRuntimeStatus } from '../../../../../../shared/remote-runtime/host-status/runtime-host-status'
import { readRuntimeHostStatusEntry } from '@/store/slices/runtime-status/views/runtime-status-owner'
import {
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../../../shared/execution-host/execution-host'
import {
  isRuntimeTargetCurrent,
  type RuntimeTargetGuard
} from '@/runtime/rpc/targets/runtime-target-guard'

/** Preparation and prompt delivery share the caller's captured authority with terminal creation. */
export function createWebHostLaunchAuthority(
  args: {
    isCancelled?: () => boolean
    targetGuard?: RuntimeTargetGuard
    workspaceExecutionHostId?: ExecutionHostId
  },
  environmentId: string | null
) {
  const isCancelled = () =>
    Boolean(args.isCancelled?.()) ||
    !isRuntimeTargetCurrent(
      args.targetGuard,
      environmentId ? toRuntimeExecutionHostId(environmentId) : args.workspaceExecutionHostId
    )
  const pairingRevision =
    args.targetGuard?.expectedEnvironmentPairingRevision ??
    (environmentId ? getRuntimeEnvironmentRevision(environmentId) : undefined)
  const runtimeId =
    args.targetGuard?.expectedEnvironmentRuntimeId ??
    (environmentId
      ? lastVerifiedRuntimeStatus(readRuntimeHostStatusEntry(environmentId))?.runtimeId
      : undefined)
  return { isCancelled, pairingRevision, runtimeId }
}
