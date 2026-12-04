import { captureRuntimeEnvironmentCall } from '../../web-session-tabs-sync/identity/web-runtime-session-environment'
import type { CreateWebRuntimeSessionTerminalOnHostArgs } from './terminal-create-contracts'

/** The captured call that fences this create to the search owner that started it. */
export function webRuntimeCreateCall(
  environmentId: string,
  args: Pick<
    CreateWebRuntimeSessionTerminalOnHostArgs,
    'expectedEnvironmentPairingRevision' | 'isCurrent' | 'expectedEnvironmentRuntimeId'
  >,
  pairingRevision: number | undefined
) {
  return captureRuntimeEnvironmentCall(
    environmentId,
    args.expectedEnvironmentPairingRevision ?? pairingRevision,
    args.isCurrent,
    args.expectedEnvironmentRuntimeId
  )
}
